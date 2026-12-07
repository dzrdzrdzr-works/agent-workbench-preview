import { now, hash, requireThat, type Row } from '../storage/store.ts';
import type { Workbench } from './workbench.ts';
import { freezeMember, word } from '../domain/contract.ts';
export function descendants(w: Workbench, run: string) {
  return w.store.all(
    'WITH RECURSIVE tree AS (SELECT * FROM runs WHERE id=? UNION ALL SELECT r.* FROM runs r JOIN tree p ON r.parent=p.id) SELECT * FROM tree',
    run,
  );
}
export function control(w: Workbench, action: string, args: Row) {
  const s = w.store,
    r = s.need('SELECT * FROM runs WHERE id=?', args.id),
    spec = JSON.parse(r.spec);
  const refs = { run: r.id, root: r.root, generation: r.generation, contract: spec.contractHash };
  const last = s.one('SELECT id FROM events WHERE run=? ORDER BY seq DESC LIMIT 1', r.id);
  const causes = last ? [last.id] : [];
  if (action === 'pause') {
    requireThat(
      !['cancelled', 'succeeded', 'failed', 'unknown', 'stopping'].includes(r.status),
      'STATE',
      '当前运行无法暂停',
    );
    s.exec('INSERT OR IGNORE INTO paused_runs VALUES(?,?)', r.id, r.status);
    s.exec("UPDATE runs SET status='paused',reason='已暂停新派发' WHERE id=?", r.id);
    s.event('run.paused', refs, {}, causes);
    return { id: r.id };
  }
  if (action === 'resume') {
    const paused = s.need('SELECT * FROM paused_runs WHERE run=?', r.id);
    s.exec('DELETE FROM paused_runs WHERE run=?', r.id);
    s.exec("UPDATE runs SET status=?,reason='' WHERE id=?", paused.previous, r.id);
    s.event('run.resumed', refs, {}, causes);
    return { id: r.id };
  }
  if (action === 'stop') {
    for (const child of descendants(w, r.id).reverse()) {
      const live = s.one("WITH RECURSIVE tree(id) AS (SELECT id FROM runs WHERE id=? UNION ALL SELECT r.id FROM runs r JOIN tree t ON r.parent=t.id) SELECT o.id FROM outbox o JOIN tree t ON t.id=o.run WHERE o.state IN ('leased','dispatching','accepted') LIMIT 1", child.id);
      if (['cancelled', 'unknown'].includes(child.status) || (['succeeded', 'failed'].includes(child.status) && !live)) continue;
      s.exec('DELETE FROM paused_runs WHERE run=?', child.id);
      s.exec('UPDATE schedules SET active=0 WHERE run=?', child.id);
      s.exec(
        "UPDATE message_deliveries SET state='cancelled' WHERE id IN (SELECT delivery FROM outbox WHERE run=? AND state IN ('queued','waiting'))",
        child.id,
      );
      s.exec(
        "UPDATE outbox SET state='cancelled',fence=fence+1 WHERE run=? AND state IN ('queued','waiting')",
        child.id,
      );
      const handle = s.one(
        "SELECT id FROM outbox WHERE run=? AND state IN ('leased','dispatching','accepted')",
        child.id,
      );
      const state = handle || child.kind === 'team' ? 'stopping' : 'cancelled';
      s.exec(
        'UPDATE runs SET status=?,reason=? WHERE id=?',
        state,
        state === 'stopping' ? '正在等待执行器停止' : '尚未派发的工作已取消',
        child.id,
      );
      // The next scheduler tick aborts only handles owned by this runtime, after this transaction commits.
    }
    s.event('stop.requested', refs, {}, causes);
    return { id: r.id, state: s.need('SELECT status FROM runs WHERE id=?', r.id).status };
  }
  if (action === 'reconcile') {
    requireThat(
      r.status === 'unknown' && ['finished', 'failed'].includes(args.decision),
      'STATE',
      '需要待核对运行及明确处置',
    );
    const note = word(args.reason, '核对依据');
    for (const j of s.all("SELECT * FROM outbox WHERE run=? AND state='unknown'", r.id)) {
      s.exec("UPDATE outbox SET state='reconciled',fence=fence+1 WHERE id=?", j.id);
      s.exec("UPDATE message_deliveries SET state='reconciled' WHERE id=?", j.delivery);
      w.queue.release(j.attempt, 'slots');
    }
    s.exec(
      "UPDATE runs SET status='failed',reason=? WHERE id=?",
      '人工核对完成，重新交付须显式重试',
      r.id,
    );
    s.event('dispatch.reconciled', refs, { decision: args.decision, note }, causes);
    return { id: r.id };
  }
  const active = s.one(
    "SELECT id FROM outbox WHERE run=? AND state IN ('leased','dispatching','accepted','unknown')",
    r.id,
  );
  requireThat(action === 'branch' || !active, 'ACTIVE_TURN', '先停止活动回合或核对未知结果，再继续');
  if (action === 'replace' || action === 'continue_session') {
    requireThat(r.kind === 'agent', 'STATE', '请选择具体成员');
    const previous = s.need('SELECT * FROM sessions WHERE run=? AND active=1', r.id);
    for (const parent of w.queue.ancestors(r.id).slice(1))
      requireThat(!['unknown', 'stopping'].includes(parent.status), 'STATE', '先处理上层运行状态');
    const generation = r.generation + 1;
    s.exec(
      'INSERT OR IGNORE INTO generations VALUES(?,?,?,?,?)',
      r.id,
      r.generation,
      r.spec,
      previous.id,
      now(),
    );
    let session = previous.id,
      next = spec;
    if (action === 'replace') {
      const handoff = (args.artifacts ?? []).map((k: string) => {
        const a = s.need(
          "SELECT * FROM artifacts WHERE id=? AND run=? AND status IN ('accepted','published')",
          k,
          r.id,
        );
        return { id: a.id, hash: a.hash, value: w.artifacts.read(a.hash) };
      });
      next = freezeMember({
        ...spec,
        provider: args.provider,
        ...(args.provider !== spec.provider
          ? {
              callDefaults: {},
              callRules: {},
              workspaceAccess: undefined,
              workspace: undefined,
              workspaceChoice: undefined,
              initialCall: undefined,
              accountProfile: undefined,
            }
          : { callDefaults: { ...spec.callDefaults, model: args.model || null } }),
        resumeFrom: undefined,
        forkFrom: undefined,
        accountHandoff: undefined,
        model: args.model || undefined,
        goal: args.goal || spec.goal,
        inputs: handoff.length ? { handoff } : {},
        inputKeys: handoff.length ? ['handoff'] : [],
      });
      s.exec('UPDATE sessions SET active=0 WHERE id=?', previous.id);
      const parent = JSON.parse(s.need('SELECT spec FROM runs WHERE id=?', r.root).spec);
      const choice = Object.hasOwn(args, 'workspace') ? args.workspace : next.workspaceChoice;
      const directory = w.projects.workspace(
        next.provider,
        choice,
        parent.project,
        next.workspaceAccess === 'task-write',
      );
      next = {
        ...next,
        workspaceChoice: choice,
        workspace: directory,
        workspaceAccess:
          directory.mode === 'write' ||
          (!choice && next.workspaceAccess === 'task-write' && !directory.binding)
            ? 'task-write'
            : 'read-only',
      };
      next.contractHash = w.contract(next);
      session = w.makeSession(r.id, next.provider, next.model ?? null, generation);
      if (directory.binding)
        s.exec('UPDATE sessions SET cwd=? WHERE id=?', directory.binding.directory, session);
    } else requireThat(!!previous.native, 'NO_NATIVE_SESSION', '尚无可恢复的原生会话');
    s.exec(
      "UPDATE message_deliveries SET state='superseded' WHERE id IN (SELECT delivery FROM outbox WHERE run=? AND state IN ('waiting','queued'))",
      r.id,
    );
    s.exec(
      "UPDATE outbox SET state='superseded',fence=fence+1 WHERE run=? AND state IN ('waiting','queued')",
      r.id,
    );
    s.exec(
      "UPDATE runs SET status='waiting_input',reason='',generation=?,spec=? WHERE id=?",
      generation,
      JSON.stringify(next),
      r.id,
    );
    s.exec('UPDATE sessions SET generation=? WHERE id=?', generation, session);
    s.exec(
      'INSERT INTO generations VALUES(?,?,?,?,?)',
      r.id,
      generation,
      JSON.stringify(next),
      session,
      now(),
    );
    s.exec('DELETE FROM paused_runs WHERE run=?', r.id);
    for (const parent of w.queue.ancestors(r.id).slice(1))
      if (['succeeded', 'cancelled', 'failed'].includes(parent.status))
        s.exec("UPDATE runs SET status='running' WHERE id=?", parent.id);
    const ev = s.event(
      action === 'replace' ? 'member.replaced' : 'session.continued',
      { ...refs, generation, session, contract: next.contractHash },
      { previousSession: previous.id, handoff: args.artifacts ?? [] },
      causes,
    );
    const body =
      action === 'continue_session'
        ? word(args.body, '续会话消息')
        : args.goal || next.goal || next.taskTitle;
    const sent = w.router.send(r.id, body, action === 'continue_session' ? 'human' : 'assignment', {
      parent: args.cause ?? ev,
      call: action === 'continue_session' ? args.call : undefined,
      broadcastTargets: action === 'continue_session' ? args.broadcastTargets : undefined,
      mode: action === 'continue_session' ? args.mode : undefined,
      channel: action === 'continue_session' ? args.channel : undefined,
      materials: action === 'continue_session' ? args.materials : undefined,
      attachments: action === 'continue_session' ? args.attachments : undefined,
    });
    if (args.cause) s.exec('INSERT OR IGNORE INTO causes(child,parent) VALUES(?,?)', sent.event, ev);
    return { id: r.id, session, generation, ...sent };
  }
  if (action === 'branch' || action === 'retry') {
    requireThat(
      action !== 'retry' || ['failed', 'cancelled', 'rework'].includes(r.status),
      'STATE',
      '重试用于失败、返工或已停止的运行',
    );
    const selected = args.event
      ? s.need('SELECT * FROM events WHERE id=? AND root=?', args.event, r.root)
      : null;
    const prior = selected?.turn ? s.need('SELECT * FROM model_turns WHERE id=?', selected.turn) : null;
    const manifest = prior ? JSON.parse(prior.manifest) : null;
    const at = selected?.run ? s.need('SELECT * FROM runs WHERE id=?', selected.run) : r;
    const readGeneration = (run: Row, generation: number) =>
      generation === run.generation
        ? JSON.parse(run.spec)
        : JSON.parse(
            s.need('SELECT spec FROM generations WHERE run=? AND generation=?', run.id, generation).spec,
          );
    const frozen = readGeneration(at, selected?.generation ?? at.generation);
    const needsPeers =
      at.kind === 'agent' &&
      (frozen.reviewer ||
        frozen.targets?.length ||
        s.one('SELECT run FROM dependencies WHERE run=?', at.id));
    const group =
      at.kind === 'team' ? at : needsPeers ? s.need('SELECT * FROM runs WHERE id=?', at.parent) : null;
    const originalMember = {
      ...frozen,
      resumeFrom: undefined,
      forkFrom: undefined,
      definitionId: undefined,
      responsibilityId: undefined,
      initialMessage: manifest?.message.body ?? frozen.initialMessage,
      initialCall: manifest?.call
        ? Object.fromEntries(
            Object.entries(manifest.call).filter(([k]) =>
              [
                'model',
                'effort',
                'skill',
                'goal',
                'serviceTier',
                'native',
                'toolTransport',
                'permissionMode',
              ].includes(k),
            ),
          )
        : frozen.initialCall,
      branchInputs: manifest?.inputs ?? frozen.inputs,
    };
    const source = group
      ? {
          ...JSON.parse(group.spec),
          teamId: undefined,
          members: snapshotMembers(
            w,
            group.id,
            selected?.seq,
            at.kind === 'agent' ? { id: at.id, spec: originalMember } : undefined,
          ),
        }
      : {
          members: [{ ...originalMember, key: 'A', needs: [], when: undefined }],
          inputs: originalMember.branchInputs,
          strategy: 'sequence',
        };
    const next = w.create({
      ...source,
      project: Object.hasOwn(args, 'project')
        ? args.project
        : (JSON.parse(s.need('SELECT spec FROM runs WHERE id=?', r.root).spec).projectChoice ?? null),
      workdir: undefined,
      title: (action === 'retry' ? '重试 · ' : '分支 · ') + r.name,
      trigger: 'manual',
      checkpoints: args.checkpoints ?? source.checkpoints ?? [],
    });
    if (action === 'retry') s.exec('INSERT INTO budget_links VALUES(?,?)', next.id, r.root);
    const ev = s.event(
      'run.' + action,
      { root: next.id, run: next.id },
      {
        sourceRun: at.id,
        sourceRoot: r.root,
        sourceEvent: selected?.id ?? last?.id,
        selectedInput: manifest ? hash(JSON.stringify(manifest)) : null,
      },
      selected ? [selected.id] : causes,
    );
    if (args.start !== false) w.launch(next.id, ev);
    return next;
  }
  throw Error('unknown lifecycle action');
}
function snapshotMembers(
  w: Workbench,
  parent: string,
  cursor?: number,
  override?: { id: string; spec: Row },
): Row[] {
  return w.store.all('SELECT * FROM runs WHERE parent=? ORDER BY rowid', parent).filter(r=>{
    // Initial members belong to the creation snapshot even before their individual binding events.
    const at=cursor ?? Number.MAX_SAFE_INTEGER;
    return !w.store.one("SELECT 1 FROM events WHERE run=? AND type='member.added' AND json_extract(body,'$.key')=? AND seq>?",
      parent,JSON.parse(r.spec).key,at) &&
      !w.store.one("SELECT 1 FROM events WHERE run=? AND type='member.retired' AND json_extract(body,'$.member')=? AND seq<=?",parent,r.id,at);
  }).map((r) => {
    if (override && override.id === r.id) return override.spec;
    const gen = cursor
      ? (w.store.one(
          'SELECT generation FROM events WHERE run=? AND seq<=? AND generation IS NOT NULL ORDER BY seq DESC LIMIT 1',
          r.id,
          cursor,
        )?.generation ?? 1)
      : r.generation;
    const p =
      gen === r.generation
        ? JSON.parse(r.spec)
        : JSON.parse(
            w.store.need('SELECT spec FROM generations WHERE run=? AND generation=?', r.id, gen).spec,
          );
    return {
      ...p,
      definitionId: undefined,
      responsibilityId: undefined,
      teamId: undefined,
      ...(r.kind === 'team'
        ? { embedded: { ...p, members: snapshotMembers(w, r.id, cursor, override) } }
        : {}),
    };
  });
}
