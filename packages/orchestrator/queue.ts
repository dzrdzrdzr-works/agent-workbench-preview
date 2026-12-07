import { Store, requireThat, id, now, type Row } from '../storage/store.ts';
export const liveStates = ['leased', 'dispatching', 'accepted'] as const;
export class Queue {
  store: Store;
  owner = id();
  constructor(store: Store) {
    this.store = store;
  }
  ancestors(run: string): Row[] {
    return this.store.all(
      'WITH RECURSIVE tree AS (SELECT * FROM runs WHERE id=? UNION ALL SELECT r.* FROM runs r JOIN tree t ON r.id=t.parent) SELECT * FROM tree',
      run,
    );
  }
  reserve(run: string, kind: 'slots' | 'turns' | 'messages' | 'tools' | 'rework', key: string) {
    const lineage = this.ancestors(run);
    const ancestors = [...lineage];
    const visited = new Set(ancestors.map((r) => r.id));
    for (let i = 0; i < ancestors.length; i++) {
      for (const linked of this.store.all(
        'SELECT r.* FROM budget_links l JOIN runs r ON r.id=l.ancestor WHERE l.run=?',
        ancestors[i].id,
      )) {
        if (!visited.has(linked.id)) {
          visited.add(linked.id);
          ancestors.push(linked);
        }
      }
    }
    for (const r of ancestors) {
      if (this.store.one('SELECT id FROM reservations WHERE id=? AND run=? AND kind=?', key, r.id, kind))
        continue;
      const budget = this.store.need('SELECT * FROM budgets WHERE run=?', r.id);
      const cap = JSON.parse(r.spec).limits[kind];
      requireThat(budget[kind] < cap, 'BUDGET_' + kind.toUpperCase(), '达到' + kind + '预算');
      this.store.exec('INSERT INTO reservations VALUES(?,?,?)', key, r.id, kind);
      this.store.exec('UPDATE budgets SET ' + kind + '=' + kind + '+1 WHERE run=?', r.id);
    }
  }
  release(key: string, kind: 'slots' | 'turns') {
    for (const r of this.store.all('SELECT run FROM reservations WHERE id=? AND kind=?', key, kind))
      this.store.exec('UPDATE budgets SET ' + kind + '=' + kind + '-1 WHERE run=?', r.run);
    this.store.exec('DELETE FROM reservations WHERE id=? AND kind=?', key, kind);
  }
  claim(): Row | undefined {
    const rows = this.store.all(
      "SELECT o.*,r.root,r.spec FROM outbox o JOIN runs r ON o.run=r.id JOIN sessions s ON s.id=o.session WHERE o.state='queued' AND s.active=1 AND o.generation=r.generation AND NOT EXISTS (SELECT 1 FROM outbox active WHERE active.session=o.session AND active.state IN ('leased','dispatching','accepted','unknown')) ORDER BY o.rowid",
    );
    for (const row of rows) {
      try {
        const chosen = this.store.tx(() => {
          const current = this.store.need('SELECT * FROM outbox WHERE id=?', row.id);
          if (current.state !== 'queued') return;
          if (
            this.store.one(
              "SELECT 1 FROM outbox WHERE session=? AND state IN ('leased','dispatching','accepted','unknown')",
              current.session,
            )
          )
            return;
          const tree = this.ancestors(row.run);
          if (this.store.one("SELECT 1 FROM mail WHERE sender=? AND mode='required' AND state IN ('open','blocked','answered')",row.run)) return;
          if (
            tree.some((r) =>
              [
                'paused',
                'stopping',
                'cancelled',
                'unknown',
                'failed',
                'draft',
                'waiting_dependency',
                'waiting_trigger',
                'approval',
                'succeeded',
              ].includes(r.status),
            )
          )
            return;
          const attempt = id();
          this.reserve(row.run, 'slots', attempt);
          this.reserve(row.run, 'turns', attempt);
          const fence = current.fence + 1;
          this.store.exec(
            "UPDATE outbox SET state='leased',owner=?,fence=?,until_ms=?,attempt=? WHERE id=?",
            this.owner,
            fence,
            Date.now() + 25000,
            attempt,
            row.id,
          );
          this.store.exec(
            'INSERT INTO run_attempts VALUES(?,?,?,?,?)',
            attempt,
            row.id,
            fence,
            now(),
            'leased',
          );
          this.store.exec("UPDATE message_deliveries SET state='preparing' WHERE id=?", row.delivery);
          this.store.exec("UPDATE runs SET status='running',reason='' WHERE id=?", row.run);
          return {
            ...row,
            fence,
            attempt,
            owner: this.owner,
            contract: JSON.parse(row.spec).contractHash,
          };
        });
        if (chosen) return chosen;
      } catch (e) {
        if (String((e as Row).code) === 'BUDGET_SLOTS') continue;
        if (String((e as Row).code) === 'BUDGET_TURNS') {
          this.store.tx(() => {
            this.store.exec(
              "UPDATE runs SET status='failed',reason='模型回合预算已用尽' WHERE id=?",
              row.run,
            );
            this.store.event('budget.exhausted', row, { budget: 'turns' }, [row.event]);
          });
          continue;
        }
        throw e;
      }
    }
  }
  check(job: Row, stopping = false) {
    const row = this.store.need(
      'SELECT o.*,r.generation AS current_generation,r.status FROM outbox o JOIN runs r ON r.id=o.run WHERE o.id=?',
      job.id,
    );
    requireThat(
      row.owner === this.owner &&
        row.fence === job.fence &&
        row.until_ms > Date.now() &&
        row.generation === row.current_generation &&
        liveStates.includes(row.state) &&
        (stopping || row.status !== 'stopping'),
      'STALE_LEASE',
      '执行租约或世代已失效',
    );
    return row;
  }
  recover() {
    for (const row of this.store.all(
      "SELECT o.*,r.root FROM outbox o JOIN runs r ON r.id=o.run WHERE o.state IN ('leased','dispatching','accepted') AND o.until_ms<=?",
      Date.now(),
    ))
      this.store.tx(() => {
        const c = this.store.need('SELECT * FROM outbox WHERE id=?', row.id);
        if (!liveStates.includes(c.state) || c.until_ms > Date.now()) return;
        const queued = c.state === 'leased';
        const next = queued ? 'queued' : 'unknown';
        if (queued) {
          this.release(row.attempt, 'slots');
          this.release(row.attempt, 'turns');
        }
        this.store.exec(
          'UPDATE outbox SET state=?,owner=NULL,until_ms=NULL,fence=fence+1 WHERE id=?',
          next,
          row.id,
        );
        this.store.exec(
          'UPDATE run_attempts SET state=? WHERE id=?',
          queued ? 'expired' : 'unknown',
          row.attempt,
        );
        this.store.exec('UPDATE message_deliveries SET state=? WHERE id=?', next, row.delivery);
        this.store.exec(
          'UPDATE runs SET status=?,reason=? WHERE id=?',
          next,
          queued ? '派发前租约过期' : '请求可能已送达，需核对',
          row.run,
        );
        this.store.exec(
          "UPDATE operations SET state='unknown' WHERE state='intent' AND turn IN (SELECT id FROM model_turns WHERE attempt=?)",
          row.attempt,
        );
        this.store.exec(
          'UPDATE model_turns SET state=? WHERE attempt=?',
          queued ? 'expired' : 'unknown',
          row.attempt,
        );
        this.store.event(queued ? 'lease.requeued' : 'dispatch.unknown', row, { attempt: row.attempt }, [
          row.event,
        ]);
      });
  }
}
