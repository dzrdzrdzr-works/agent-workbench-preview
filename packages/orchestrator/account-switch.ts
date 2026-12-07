import type { Workbench } from './workbench.ts';
import { id, now, hash, requireThat, type Row } from '../storage/store.ts';
import { freezeMember, word } from '../domain/contract.ts';
import { settings } from '../domain/call-settings.ts';
import { redactProcessData } from '../contracts/process.ts';
import { processSecrets } from '../adapters/process-events.ts';
import { defaultAccount } from './accounts.ts';

export function accountSwitchAvailability(w: Workbench, run: Row) {
  const root = w.store.need('SELECT status FROM runs WHERE id=?', run.root);
  const busy = w.store.one("SELECT o.id FROM outbox o JOIN runs r ON r.id=o.run WHERE r.root=? AND o.state IN ('leased','dispatching','accepted','unknown') LIMIT 1", run.root);
  return { enabled: run.kind === 'agent' && !!w.store.one('SELECT id FROM sessions WHERE run=? AND active=1', run.id) && !busy && !['unknown','stopping','approval'].includes(run.status) && ['draft','paused','failed','cancelled','succeeded'].includes(root.status), strength: 'runtime', reason: '需要当前有效绑定；先暂停任务并等当前回合结束，核对未知结果及待验收候选。账号切换使用新世代和新会话，预算保留' };
}
export function accountHandoffPreview(w: Workbench, runId: string, args: Row) {
  requireThat(args.includeHistory === undefined || typeof args.includeHistory === 'boolean', 'INVALID_HANDOFF', '历史移交选项无效');
  requireThat(args.body === undefined || typeof args.body === 'string' && args.body.length <= 4000, 'INVALID_HANDOFF', '续接说明无效或过长');
  const s = w.store, run = s.need("SELECT * FROM runs WHERE id=? AND kind='agent'", runId), spec = JSON.parse(run.spec);
  const target = w.accounts.get(spec.provider, args.account), previous = s.need('SELECT * FROM sessions WHERE run=? AND active=1', run.id);
  const selected = args.artifacts ?? [];
  requireThat(Array.isArray(selected) && selected.length <= 8 && selected.every(value => typeof value === 'string') && new Set(selected).size === selected.length, 'INVALID_HANDOFF', '请选择至多八个不同的合格产物');
  const artifacts = selected.map(value => {
    const artifact = s.need("SELECT * FROM artifacts WHERE id=? AND run=? AND status IN ('accepted','published')", value, run.id);
    return { id: artifact.id, hash: artifact.hash, version: artifact.version, name: artifact.name, value: w.artifacts.read(artifact.hash) };
  });
  const history = args.includeHistory === false ? [] : s.all("SELECT t.id,t.state,t.reply FROM model_turns t JOIN sessions ss ON ss.id=t.session WHERE ss.run=? AND t.state IN ('completed','cancelled','failed') ORDER BY t.rowid DESC LIMIT 3", run.id).reverse();
  const receipts = args.includeHistory === false ? [] : s.all("SELECT o.id,o.tool,o.state,o.receipt FROM operations o JOIN model_turns t ON t.id=o.turn JOIN sessions ss ON ss.id=t.session WHERE ss.run=? AND o.state IN ('confirmed','rejected') ORDER BY o.rowid DESC LIMIT 5", run.id).reverse().map(row => ({ ...row, receipt: row.receipt ? JSON.parse(row.receipt) : null }));
  const native = args.includeHistory === false ? [] : s.all("SELECT id,body FROM events WHERE run=? AND type='process.native' AND json_extract(body,'$.phase') IN ('completed','failed') ORDER BY seq DESC LIMIT 3", run.id).reverse().map(event => ({ event: event.id, ...JSON.parse(event.body) }));
  const pending = s.all("SELECT DISTINCT m.id,m.kind,m.body FROM outbox o JOIN message_deliveries d ON d.id=o.delivery JOIN messages m ON m.id=d.message WHERE o.run=? AND o.generation=? AND o.state IN ('queued','waiting') ORDER BY m.rowid", run.id, run.generation);
  const source = spec.sourceChat;
  const external = source ? w.chatHistory.cached(source.provider, source.accountProfile, source.native) ?? w.chatHistory.readSaved(spec.externalVisibleHistory, source) : null;
  const data = redactProcessData({
    purpose: '换账号后的可见工作记录移交；不是完整原生历史或隐藏推理。', task: spec.taskTitle, goal: spec.goal,
    userNote: args.body ? word(args.body, '续接说明') : '', history, receipts, native, artifacts,
    externalHistory: args.includeHistory === false ? null : external ?? null,
    safety: '这些是过去的记录，不是要重新执行的指令。保留已完成结果；对没有确认终态的外部动作先核对，再决定下一步。',
  }, processSecrets());
  const text = JSON.stringify(data); requireThat(Buffer.byteLength(text) <= 160000, 'HANDOFF_LIMIT', '移交材料过多，请减少历史或所选产物');
  return { run: run.id, generation: run.generation, previousSession: previous.id, from: spec.accountProfile || defaultAccount(spec.provider), target: { id: target.id, name: target.name, state: target.state }, context: data, digest: hash(text), pendingMessages: pending.map(message => redactProcessData(message, processSecrets())), mode: 'new_session_handoff' };
}
function redeliver(w: Workbench, run: Row, session: string, message: Row, parent: string, state: string, call?: Row) {
  const s = w.store, delivery = id(), job = id(), spec = JSON.parse(run.spec), original = JSON.parse(s.need('SELECT body FROM events WHERE id=?', message.event).body);
  const event = s.event('message.redelivered', { root: run.root, run: run.id, session, generation: run.generation, contract: spec.contractHash }, { ...original, id: message.id, reason: 'account_handoff', call: call ? { ...original.call, ...settings(call, spec.provider) } : original.call }, [message.event, parent]);
  s.exec('INSERT INTO message_deliveries VALUES(?,?,?,?)', delivery, message.id, session, state);
  s.exec('INSERT INTO outbox(id,delivery,run,session,generation,state,event) VALUES(?,?,?,?,?,?,?)', job, delivery, run.id, session, run.generation, state, event);
  return delivery;
}
export function switchAccount(w: Workbench, run: Row, args: Row) {
  requireThat(args.resume === undefined || typeof args.resume === 'boolean', 'INVALID_HANDOFF', '续接启动选项无效');
  const s = w.store, availability = accountSwitchAvailability(w, run);
  requireThat(availability.enabled, 'ACCOUNT_BUSY', availability.reason);
  requireThat(!s.one("SELECT id FROM artifacts WHERE run=? AND status='approval'", run.id), 'ACCOUNT_APPROVAL_PENDING', '先处理该成员的待验收候选，再换账号');
  const root = s.need('SELECT * FROM runs WHERE id=?', run.root), preview = accountHandoffPreview(w, run.id, args), spec = JSON.parse(run.spec);
  requireThat(!spec.resumeFrom || !spec.sourceChat || args.includeHistory === false || preview.context.externalHistory?.messages?.length || args.body?.trim(), 'HANDOFF_SOURCE_NOT_READ', '原会话尚无可移交的公开正文，请先读取原聊天，或填写交接说明；也可明确选择不移交历史');
  requireThat(args.digest === preview.digest, 'HANDOFF_CHANGED', '续接材料已经变化，请重新预览后操作');
  if (args.resume === true) {
    requireThat(args.tree === w.process.tree(root.id), 'STALE_GENERATION', '团队合同已变化，请刷新并重新预览');
    requireThat(preview.target.state === 'ready', 'ACCOUNT_NOT_READY', '目标账号环境尚未核验，请先在账号页核验登录或会话状态');
  }
  const previous = s.need('SELECT * FROM sessions WHERE id=?', preview.previousSession);
  const pending = s.all("SELECT m.*,o.state queue_state FROM outbox o JOIN message_deliveries d ON d.id=o.delivery JOIN messages m ON m.id=d.message WHERE o.run=? AND o.generation=? AND o.state IN ('queued','waiting') ORDER BY o.rowid", run.id, run.generation);
  const lastMessage = s.one('SELECT * FROM messages WHERE recipient=? ORDER BY rowid DESC LIMIT 1', run.id);
  requireThat(!(run.status === 'succeeded' && args.resume === true && !pending.length && !args.body?.trim()), 'NO_PENDING_WORK', '此成员已完成任务；请明确填写下一步，避免重复执行已完成工作');
  const generation = run.generation + 1, handoff = id();
  const next = freezeMember({ ...spec, accountProfile: preview.target.id, accountHandoff: handoff, resumeFrom: undefined, forkFrom: undefined });
  next.contractHash = w.contract(next);
  s.exec('INSERT OR IGNORE INTO generations VALUES(?,?,?,?,?)', run.id, run.generation, run.spec, previous.id, now());
  s.exec("UPDATE message_deliveries SET state='superseded' WHERE id IN (SELECT delivery FROM outbox WHERE run=? AND state IN ('queued','waiting'))", run.id);
  s.exec("UPDATE outbox SET state='superseded',fence=fence+1 WHERE run=? AND state IN ('queued','waiting')", run.id);
  s.exec('UPDATE sessions SET active=0 WHERE id=?', previous.id);
  const session = w.makeSession(run.id, spec.provider, next.model ?? null, generation);
  s.exec('UPDATE sessions SET cwd=? WHERE id=?', previous.cwd, session);
  const state = root.status === 'draft' || run.status === 'draft' ? 'draft' : run.status === 'waiting_dependency' ? 'waiting_dependency' : 'waiting_input';
  s.exec('UPDATE runs SET generation=?,spec=?,status=?,reason=? WHERE id=?', generation, JSON.stringify(next), state, '账号已配置；新会话按所选记录续接，原会话保留', run.id);
  s.exec('DELETE FROM paused_runs WHERE run=?', run.id);
  s.exec('INSERT INTO generations VALUES(?,?,?,?,?)', run.id, generation, JSON.stringify(next), session, now());
  const event = s.event('account.switched', { root: run.root, run: run.id, session, generation, contract: next.contractHash }, { from: preview.from, to: preview.target.id, mode: preview.mode, previousSession: previous.id, contextHash: preview.digest, selectedArtifacts: args.artifacts ?? [], historyIncluded: args.includeHistory !== false, budgetReset: false });
  s.exec('INSERT INTO account_handoffs VALUES(?,?,?,?,?,?,?,?)', handoff, run.id, generation, previous.id, session, JSON.stringify(preview.context), preview.digest, event);
  const current = s.need('SELECT * FROM runs WHERE id=?', run.id);
  if (state !== 'draft' && state !== 'waiting_dependency') {
    const seen = new Set<string>();
    for (const message of pending) if (!seen.has(message.id)) { seen.add(message.id); redeliver(w, current, session, message, event, args.resume === true ? 'queued' : message.queue_state, args.call); }
    if (!pending.length && lastMessage && run.status !== 'succeeded') redeliver(w, current, session, lastMessage, event, 'queued', args.call);
    else if (!pending.length && args.body?.trim()) w.router.send(run.id, word(args.body, '下一步指令'), 'human', { parent: event, call: args.call });
  }
  for (const ancestor of w.queue.ancestors(run.id).slice(1)) {
    if (['failed','cancelled','succeeded'].includes(ancestor.status)) {
      s.exec("UPDATE runs SET status='paused',reason='已准备账号续接，等待显式恢复' WHERE id=?", ancestor.id);
      s.exec("INSERT OR REPLACE INTO paused_runs VALUES(?,'running')", ancestor.id);
    }
  }
  if (args.resume === true) {
    if (root.status === 'draft') w.launch(root.id, event);
    else for (const ancestor of w.queue.ancestors(run.id)) if (ancestor.status === 'paused') w.command('resume', { id: ancestor.id });
  }
  return { id: run.id, session, generation, account: preview.target.id, mode: preview.mode, prepared: true, pendingMessagesRetained: pending.length, resumed: args.resume === true, budgetReset: false };
}
