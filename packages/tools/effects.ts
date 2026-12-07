import { writeFileSync, mkdirSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { Store, id, hash, requireThat, type Row } from '../storage/store.ts';
export function exportIntent(s: Store, aid: string) {
  const a = s.need(
    "SELECT a.*,r.root FROM artifacts a JOIN runs r ON r.id=a.run WHERE a.id=? AND a.status IN ('accepted','published')",
    aid,
  );
  const intent = id(),
    path = join(s.dir, 'exports', intent + '.json');
  const event = s.event(
    'effect.intent',
    { run: a.run, root: a.root },
    { operation: intent, artifact: aid, hash: a.hash },
    [a.event],
  );
  s.exec(
    'INSERT INTO external_effects VALUES(?,?,?,?,?,?,?,?,?,NULL)',
    intent,
    a.run,
    aid,
    'ready',
    null,
    null,
    path,
    a.hash,
    event,
  );
  return { id: intent, path };
}
export function queryExport(s: Store, op: Row) {
  const expected = resolve(s.dir, 'exports', op.id + '.json');
  requireThat(resolve(op.path) === expected, 'PATH_DENIED', '导出目标超出范围');
  if (!existsSync(expected)) return 'missing';
  requireThat(
    realpathSync(expected) ===
      realpathSync(dirname(expected)) + expected.slice(dirname(expected).length),
    'PATH_DENIED',
    '导出路径包含文件链接',
  );
  return hash(readFileSync(expected)) === op.hash ? 'matches' : 'conflict';
}
export function reconcileEffect(
  s: Store,
  key: string,
  decision?: 'confirmed' | 'failed',
  note?: string,
) {
  const op = s.need('SELECT * FROM external_effects WHERE id=?', key);
  requireThat(op.state === 'unknown', 'STATE', '只有未知操作可以核对');
  const observed = queryExport(s, op);
  const status = observed === 'matches' ? 'confirmed' : decision;
  requireThat(status && !!note, 'NEEDS_EVIDENCE', '请提供核对依据或检查目标文件');
  const root = s.need('SELECT root FROM runs WHERE id=?', op.run).root;
  const event = s.event(
    'effect.reconciled',
    { root, run: op.run },
    { operation: key, status, observed, note },
    [op.event],
  );
  s.exec(
    'UPDATE external_effects SET state=?,receipt=? WHERE id=?',
    status,
    JSON.stringify({ event, observed, note }),
    key,
  );
  return { id: key, status };
}
// Only ready intents are sent. A dispatched write with a lost receipt is never auto-replayed.
export function drainEffects(s: Store, owner: string, afterWrite?: () => void) {
  for (const op of s.all(
    "SELECT * FROM external_effects WHERE state='sent' AND until_ms<=?",
    Date.now(),
  ))
    s.tx(() => {
      const changed = s.exec(
        "UPDATE external_effects SET state='unknown' WHERE id=? AND state='sent' AND until_ms<=?",
        op.id,
        Date.now(),
      );
      if (changed.changes)
        s.event(
          'effect.unknown',
          { root: s.need('SELECT root FROM runs WHERE id=?', op.run).root, run: op.run },
          { operation: op.id },
          [op.event],
        );
    });
  const op = s.tx(() => {
    const row = s.one("SELECT * FROM external_effects WHERE state='ready' ORDER BY rowid LIMIT 1");
    if (!row) return;
    s.exec(
      "UPDATE external_effects SET state='sent',owner=?,until_ms=? WHERE id=?",
      owner,
      Date.now() + 25000,
      row.id,
    );
    return row;
  });
  if (!op) return;
  const root = s.need('SELECT root FROM runs WHERE id=?', op.run).root;
  let outcome = 'confirmed',
    observed = '';
  try {
    const dir = join(s.dir, 'exports');
    mkdirSync(dir, { recursive: true });
    requireThat(
      realpathSync(dir) === join(realpathSync(s.dir), 'exports'),
      'PATH_DENIED',
      '导出目录不允许链接',
    );
    const bytes = readFileSync(join(s.dir, 'objects', op.hash));
    requireThat(hash(bytes) === op.hash, 'HASH_MISMATCH', '产物内容改变');
    writeFileSync(op.path, bytes, { flag: 'wx' });
    observed = queryExport(s, op);
    requireThat(observed === 'matches', 'HASH_MISMATCH', '写入后校验失败');
  } catch {
    outcome = 'unknown';
  }
  afterWrite?.();
  s.tx(() => {
    const changed = s.exec(
      "UPDATE external_effects SET state=?,receipt=? WHERE id=? AND owner=? AND state='sent'",
      outcome,
      JSON.stringify({ observed }),
      op.id,
      owner,
    );
    if (changed.changes)
      s.event('effect.' + outcome, { root, run: op.run }, { operation: op.id, hash: op.hash }, [
        op.event,
      ]);
  });
}
