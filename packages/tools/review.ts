import { Store, id, requireThat, type Row } from '../storage/store.ts';
export function review(
  s: Store,
  artifactId: string,
  digest: string,
  decision: boolean,
  actor: Row | null,
  reason: string,
  parent?: string,
) {
  const artifact = s.need('SELECT * FROM artifacts WHERE id=?', artifactId),
    run = s.need('SELECT * FROM runs WHERE id=?', artifact.run),
    spec = JSON.parse(run.spec);
  requireThat(
    artifact.status === 'approval' &&
      artifact.hash === digest &&
      artifact.contract === spec.contractHash,
    'STALE_APPROVAL',
    '候选版本或合同已经改变',
  );
  requireThat(
    s.need('SELECT generation FROM events WHERE id=?', artifact.event).generation === run.generation,
    'STALE_APPROVAL',
    '审批不属于当前执行世代',
  );
  requireThat(
    !['cancelled', 'stopping', 'unknown'].includes(run.status) &&
      !s.one("SELECT 1 FROM runs WHERE id=? AND status IN ('cancelled','stopping','unknown')", run.root),
    'STALE_APPROVAL',
    '运行已停止或需要核对',
  );
  const latest = s.need(
    'SELECT id FROM artifacts WHERE run=? AND name=? ORDER BY version DESC LIMIT 1',
    run.id,
    artifact.name,
  );
  requireThat(latest.id === artifact.id, 'STALE_APPROVAL', '只能批准最新产物版本');
  const humanRequired=spec.approval || JSON.parse(s.need('SELECT body FROM events WHERE id=?',artifact.event).body).holds?.length;
  if (actor)
    requireThat(
      actor.id !== run.id && actor.parent === run.parent && JSON.parse(actor.spec).key === spec.reviewer,
      'REVIEW_DENIED',
      '需要合同指定的独立成员复核',
    );
  else requireThat(humanRequired, 'REVIEW_DENIED', '此合同未配置人工批准');
  const kind = actor ? 'model' : 'human';
  const event = s.event(
    'approval.recorded',
    {
      root: run.root,
      run: run.id,
      turn: actor?.turn,
      generation: run.generation,
      contract: spec.contractHash,
    },
    { artifact: artifact.id, hash: digest, kind, decision, actor: actor?.id ?? 'human', reason },
    [artifact.event, ...(parent ? [parent] : [])],
  );
  s.exec(
    'INSERT INTO reviews VALUES(?,?,?,?,?,?,?,?)',
    id(),
    artifact.id,
    kind,
    actor?.id ?? 'human',
    decision ? 1 : 0,
    spec.contractHash,
    event,
    reason,
  );
  const approvals = s
    .all(
      'SELECT kind FROM reviews WHERE artifact=? AND approved=1 AND contract=?',
      artifact.id,
      spec.contractHash,
    )
    .map((x) => x.kind);
  const accepted =
    decision &&
    (!spec.reviewer || approvals.includes('model')) &&
    (!humanRequired || approvals.includes('human'));
  const status = !decision ? 'rejected' : accepted ? 'accepted' : 'approval';
  s.exec('UPDATE artifacts SET status=? WHERE id=?', status, artifact.id);
  if (status !== 'approval')
    s.exec(
      'UPDATE runs SET status=?,reason=? WHERE id=?',
      accepted ? 'succeeded' : 'rework',
      accepted ? '' : '复核要求返工',
      run.id,
    );
  return { ok: true, status, event, artifactId: artifact.id };
}
