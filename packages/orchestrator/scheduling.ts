import { Store, requireThat, id, type Row } from '../storage/store.ts';
import type { Workbench } from './workbench.ts';
export function schedule(s: Store, root: string, args: Row) {
  const due = Number(args.due),
    period = Number(args.periodMs ?? 0),
    zone = args.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  requireThat(
    Number.isSafeInteger(due) &&
      due > 0 &&
      Number.isSafeInteger(period) &&
      (period === 0 || period >= 60000),
    'INVALID_SCHEDULE',
    '请输入有效时间，周期至少一分钟',
  );
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
  } catch {
    throw Error('时区无效');
  }
  s.exec('INSERT INTO schedules VALUES(?,?,?,?,?,1)', id(), root, due, period, zone);
}
export function tickSchedules(w: Workbench) {
  const s = w.store;
  for (const timer of s.all('SELECT * FROM schedules WHERE active=1 AND due<=?', Date.now()))
    s.tx(() => {
      const due = s.one(
        'SELECT * FROM schedules WHERE id=? AND active=1 AND due<=?',
        timer.id,
        Date.now(),
      );
      if (!due) return;
      const previous = s.need('SELECT * FROM runs WHERE id=?', due.run),
        spec = JSON.parse(previous.spec);
      if (['paused', 'stopping', 'cancelled', 'unknown'].includes(previous.status)) return;
      let run = previous.id;
      if (previous.status !== 'draft' && previous.status !== 'waiting_trigger') {
        if (!['succeeded', 'failed'].includes(previous.status)) return; // Never overlap occurrences.
        run = w.create({ ...spec, title: previous.name, trigger: 'manual', teamId: undefined }).id;
      }
      const tick = s.event(
        'schedule.fired',
        { root: run, run },
        { schedule: due.id, due: new Date(due.due).toISOString(), zone: due.zone },
      );
      w.launch(run, tick);
      const next = due.period_ms
        ? due.due + (Math.floor((Date.now() - due.due) / due.period_ms) + 1) * due.period_ms
        : due.due;
      s.exec(
        'UPDATE schedules SET run=?,due=?,active=? WHERE id=?',
        run,
        next,
        due.period_ms ? 1 : 0,
        due.id,
      );
    });
}
export function branchAllowed(w: Workbench, run: Row) {
  const condition = JSON.parse(run.spec).when;
  if (!condition) return true;
  const predecessor = w.store.need(
    "SELECT id FROM runs WHERE parent=? AND json_extract(spec,'$.key')=?",
    run.parent,
    condition.member,
  );
  const artifact = w.store.one(
    "SELECT hash FROM artifacts WHERE run=? AND name='交付结果' AND status='accepted' ORDER BY version DESC LIMIT 1",
    predecessor.id,
  );
  requireThat(artifact, 'DEPENDENCY', '规则分支需要已验收的输入');
  return w.artifacts.read(artifact.hash)[condition.field] === condition.equals;
}
