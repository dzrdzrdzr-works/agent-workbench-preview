import { checkpointLabels, redactProcessData, type CheckpointKind, type ProcessStep, type ProcessLink } from '../contracts/process.ts';
import { processSecrets } from '../adapters/process-events.ts';
import type { Workbench } from './workbench.ts';
import type { Row } from '../storage/store.ts';
import { processHierarchy } from '../domain/process-hierarchy.ts';
const labels: Record<string, string> = {
  'session.unused.restarted': '未派发的空连接重新建立',
  'dispatch.pending': '仍有已保存的后续消息', 'native.team.created': '已有聊天组成协作草稿', 'native.binding.released': '原生绑定解除，历史保留', 'provider.collaboration.bound': '原会话消息通道已确认',
  'account.switched': '账号已切换并准备续接', 'message.redelivered': '未完成消息移交到新会话', 'turn.account.configured': '配置本回合账号', 'provider.account.bound': '收到原生账号环境回执',
  'provider.permission': '原生审批决定',
  'task.created': '创建任务', 'task.bound': '配置成员', 'task.started': '启动任务',
  'turn.prepared': '准备输入', 'turn.dispatched': '模型请求已派发', 'provider.accepted': '执行器开始回应',
  'turn.completed': '回合结束', 'turn.failed': '回合失败', 'turn.cancelled': '受管执行已停止', 'turn.unknown': '结果待核对',
  'process.dispatch.waiting': '派发前等待恢复', 'dispatch.deferred': '派发前已暂停，重新排队',
  'member.replaced': '成员已替换', 'session.continued': '继续会话', 'process.member.amended': '后续设置进入新世代',
  'progress.reported': '成员自报进度', 'approval.recorded': '记录复核决定', 'validation.checked': '程序验收',
  'validator.executed': '运行验证器', 'team.collected': '团队归集', 'run.paused': '暂停后续派发', 'run.resumed': '恢复派发', 'stop.requested': '请求停止', 'dispatch.reconciled': '人工核对结果', 'process.policy.changed': '设置执行检查点', 'run.branch': '创建历史分支', 'run.retry': '创建重试运行', 'process.late.ignored': '忽略旧租约通知',
};
const turnStates: Record<string, string> = { 'turn.prepared': 'prepared', 'turn.dispatched': 'dispatching', 'provider.accepted': 'processing', 'turn.completed': 'completed', 'turn.failed': 'failed', 'turn.cancelled': 'cancelled', 'turn.unknown': 'unknown', 'dispatch.deferred': 'deferred' };
const toolNames: Record<string, string> = { workbench_send_message: '发送消息', workbench_request_work: '请求子任务', workbench_reply: '回复请求', workbench_publish_artifact: '登记产物', workbench_submit_task: '提交候选', workbench_report_progress: '报告进度' };
const controlNames: Record<string, string> = { pause: '暂停后续派发', resume: '恢复派发', stop: '请求停止', steer: '向活动回合追加', message: '后续指令', amend: '后续设置变更', replace: '选材替换成员', gate: '检查点决定', native_permission: '原生工具审批', retry: '创建重试草稿', reconcile: '人工核对', approve: '批准产物版本' };
export function processView(w: Workbench, rootId: string, at?: number) {
  const s = w.store;
  const root = s.need('SELECT * FROM runs WHERE id=? AND parent IS NULL', rootId);
  const first = s.one('SELECT seq FROM events WHERE root=? ORDER BY seq LIMIT 1', root.id)?.seq ?? 0;
  const last = s.one('SELECT seq,observed FROM events WHERE root=? ORDER BY seq DESC LIMIT 1', root.id) ?? { seq: 0, observed: null };
  const history = at !== undefined;
  const cursor = at ?? last.seq;
  const raw = s.all("SELECT e.*,(SELECT json_group_array(parent) FROM causes WHERE child=e.id) parents FROM events e WHERE root=? AND seq<=? ORDER BY seq DESC LIMIT 2000", root.id, cursor).reverse();
  const secrets = processSecrets();
  const safe = (v: any) => redactProcessData(v, secrets);
  const events: Row[] = raw.map(e => ({ ...e, body: safe(JSON.parse(e.body)), parents: JSON.parse(e.parents) }));
  if (!history) {
    const pending = s.all("SELECT e.*,(SELECT json_group_array(parent) FROM causes WHERE child=e.id) parents FROM events e JOIN process_gates g ON g.event=e.id WHERE g.root=? AND g.state='waiting'", root.id);
    for (const permission of s.all("SELECT id,turn FROM native_permissions WHERE root=? AND state='waiting'", root.id)) {
      const event = s.one("SELECT e.*,(SELECT json_group_array(parent) FROM causes WHERE child=e.id) parents FROM events e WHERE root=? AND turn=? AND type='native.permission.requested' AND json_extract(body,'$.request')=?", root.id, permission.turn, permission.id);
      if (event) pending.push(event);
    }
    for (const e of pending) if (!events.some(x => x.id === e.id)) events.push({ ...e, body: safe(JSON.parse(e.body)), parents: JSON.parse(e.parents), contextOnly: true });
  }
  const visibleTurns = [...new Set(events.map(e => e.turn).filter(Boolean))];
  if (visibleTurns.length) {
    const contexts = s.all("SELECT e.*,(SELECT json_group_array(parent) FROM causes WHERE child=e.id) parents FROM events e WHERE e.root=? AND e.type='turn.prepared' AND e.seq<=? AND e.turn IN (" + visibleTurns.map(() => '?').join(',') + ')', root.id, cursor, ...visibleTurns);
    for (const e of contexts) if (!events.some(x => x.id === e.id)) events.push({ ...e, body: safe(JSON.parse(e.body)), parents: JSON.parse(e.parents), contextOnly: true });
    events.sort((a, b) => a.seq - b.seq);
  }
  const byEvent = new Map(events.map(e => [e.id, e]));
  const nodes: ProcessStep[] = [], links: ProcessLink[] = [];
  const turns = s.all('SELECT t.* FROM model_turns t JOIN sessions ss ON ss.id=t.session JOIN runs r ON r.id=ss.run WHERE r.root=? ORDER BY t.rowid', root.id);
  const runs = s.all('SELECT * FROM runs WHERE root=? ORDER BY rowid', root.id);
  const accounts = w.accounts.list();
  const visibleRuns = history ? runs.filter(r => events.some(e => e.run === r.id && ['task.created', 'task.bound'].includes(e.type))) : runs;
  const runData = visibleRuns.map(r => {
    let spec = JSON.parse(r.spec);
    const generation = history ? events.filter(e => e.run === r.id && e.generation).at(-1)?.generation ?? 1 : r.generation;
    if (history) {
      // Old configurations without an immutable snapshot stay unknown rather than borrowing future settings.
      const snapshot = s.one('SELECT spec FROM generations WHERE run=? AND generation=?', r.id, generation);
      const bound = events.find(e => e.run === r.id && e.type === 'task.bound');
      spec = snapshot ? JSON.parse(snapshot.spec) : { ...bound?.body.control, goal: bound?.body.goal, ...(!r.parent ? { strategy: events.find(e => e.run === r.id && e.type === 'task.created')?.body.strategy } : {}), historical: '仅展示当时事件；没有冻结快照的设置保持未知' };
    }
    const lastProvider = events.filter(e => e.run === r.id && ['process.native', 'turn.output.updated', 'provider.accepted', 'turn.completed'].includes(e.type)).at(-1);
    const job = history ? null : s.one("SELECT o.* FROM outbox o WHERE run=? AND state IN ('leased','dispatching','accepted','unknown') ORDER BY rowid DESC LIMIT 1", r.id);
    const handle = job ? w.running.has(job.id) : false;
    return {
      id: r.id, parent: r.parent, name: safe(r.name), kind: r.kind, status: history ? 'history' : r.status,
      reason: history ? '历史视图：以所选步骤的事件状态为准' : r.reason, generation,
      spec: safe(spec), actions: history ? {} : w.process.available(r),
      account: history ? events.filter(e => e.run === r.id && e.type === 'turn.account.configured').at(-1)?.body ?? null : accounts.find(account => account.id === (spec.accountProfile || 'default:' + spec.provider)) ?? null,
      observation: { runtimeOwnsHandle: handle, leaseHeartbeat: job?.until_ms ? new Date(Number(job.until_ms) - 25000).toISOString() : null, providerActivity: lastProvider?.observed ?? null, quiet: !!job && ['dispatching','accepted','unknown'].includes(job.state) && (!lastProvider || Date.now() - Date.parse(lastProvider.observed) > 30000) && !s.one("SELECT id FROM process_gates WHERE run=? AND state='waiting'", r.id) && !s.one("SELECT id FROM native_permissions WHERE run=? AND state='waiting'", r.id), note: '调度器心跳、公开事件和业务进展分别记录；沉默不等于失败' },
    };
  });
  const manifests = new Map<string, any>();
  for (const t of turns) {
    const own = events.filter(e => e.turn === t.id);
    const prepared = own.find(e => e.type === 'turn.prepared');
    if (!prepared) continue;
    const final = own.filter(e => turnStates[e.type]).at(-1);
    const member = runs.find(r => r.id === prepared.run);
    const manifest = safe(JSON.parse(t.manifest));
    manifests.set(t.id, manifest);
    const ended = own.find(e => ['turn.completed', 'turn.failed', 'turn.cancelled', 'turn.unknown'].includes(e.type));
    nodes.push({ id: 'turn:' + t.id, kind: 'turn', title: (member?.name ?? '成员') + ' · 模型回合', state: history ? turnStates[final?.type ?? ''] ?? 'prepared' : t.state, source: '工作台派发与执行器回执', run: prepared.run, turn: t.id, event: prepared.id, generation: prepared.generation, seq: prepared.seq, started: prepared.observed, ended: ended?.observed, summary: history && !ended ? '此游标没有保存逐字回复快照；只显示当时事件' : safe(t.reply ?? '').slice(0, 200), details: { input: manifest, output: history && !ended ? '此处未保存逐字回复，不展示后来的输出' : safe(t.reply), applied: own.filter(e => e.type === 'provider.call.applied').at(-1)?.body ?? null, usage: history && !ended ? null : t.usage ? safe(JSON.parse(t.usage)) : null } });
    nodes.at(-1)!.details.account = { configured: own.find(e => e.type === 'turn.account.configured')?.body, observed: own.filter(e => e.type === 'provider.account.bound').at(-1)?.body };
  }
  const native = new Map<string, ProcessStep>();
  for (const e of events.filter(e => e.type === 'process.native')) {
    const key = 'native:' + e.turn + ':' + e.body.id, previous = native.get(key);
    const turn = nodes.find(n => n.id === 'turn:' + e.turn);
    const terminal = ['completed', 'failed'].includes(e.body.phase);
    const node: ProcessStep = { id: key, kind: 'native_tool', title: String(e.body.title ?? e.body.category ?? '原生工具通知'), state: terminal ? e.body.phase : turn && ['completed', 'failed', 'cancelled', 'unknown'].includes(turn.state) ? 'unknown' : e.body.phase === 'requested' ? 'requested' : 'processing', source: '执行器公开通知', run: e.run, turn: e.turn, event: e.id, generation: e.generation, seq: previous?.seq ?? e.seq, started: previous?.started ?? e.observed, ended: terminal ? e.observed : undefined, summary: String(e.body.category ?? '原生工具'), details: { ...e.body, observation: '这是一条原生通知；未上报的字段保持未知，未与工作台 MCP 回执猜测合并' } };
    native.set(key, node);
  }
  nodes.push(...native.values());
  const messages = s.all('SELECT * FROM messages WHERE root=?', root.id);
  for (const message of messages) {
    const e = byEvent.get(message.event); if (!e) continue;
    const states = history ? [] : s.all('SELECT state FROM message_deliveries WHERE message=?', message.id).map(r => r.state);
    const sender = runs.find(r => r.id === message.sender)?.name ?? '用户', recipient = runs.find(r => r.id === message.recipient)?.name ?? '团队';
    nodes.push({ id: 'message:' + message.id, kind: 'message', title: sender + ' → ' + recipient, state: history ? 'recorded' : states.includes('replied') ? 'replied' : states[0] ?? 'persisted', source: '消息路由器', run: message.recipient, turn: e.turn, event: e.id, generation: e.generation ?? runs.find(r => r.id === message.recipient)?.generation ?? 1, seq: e.seq, started: e.observed, summary: safe(message.body).slice(0, 180), details: { body: safe(message.body), kind: message.kind, sender, recipient, replyTo: message.reply_to, delivery: history ? '以此处已记录事件为准，不假定已读' : states } });
    if (e.turn) links.push({ source: 'turn:' + e.turn, target: 'message:' + message.id, kind: '实际发送' });
    for (const [turnId, manifest] of manifests) if (manifest.message?.id === message.id) links.push({ source: 'message:' + message.id, target: 'turn:' + turnId, kind: '实际输入消费' });
    if (message.reply_to) links.push({ source: 'message:' + message.reply_to, target: 'message:' + message.id, kind: '回复关联' });
  }
  for (const op of s.all('SELECT o.* FROM operations o JOIN model_turns t ON t.id=o.turn JOIN sessions ss ON ss.id=t.session JOIN runs r ON r.id=ss.run WHERE r.root=?', root.id)) {
    const e = byEvent.get(op.event); if (!e) continue;
    const receipt = events.filter(x => ['tool.receipt', 'tool.denied'].includes(x.type) && x.body.operation === op.id).at(-1);
    nodes.push({ id: 'tool:' + op.id, kind: 'workbench_tool', title: toolNames[op.tool] ?? op.tool, state: history ? receipt ? receipt.body.ok ? 'confirmed' : 'rejected' : 'requested' : op.state, source: '工作台工具代理', run: e.run, turn: op.turn, event: e.id, generation: e.generation, seq: e.seq, started: e.observed, ended: receipt?.observed, summary: '协作工具回执；不代表全部原生工具', details: { tool: op.tool, input: e.body.input, inputHash: op.args_hash, receipt: history && !receipt ? null : op.receipt ? safe(JSON.parse(op.receipt)) : null } });
    links.push({ source: 'turn:' + op.turn, target: 'tool:' + op.id, kind: '工作台工具调用' });
  }
  const artifacts = s.all('SELECT a.* FROM artifacts a JOIN runs r ON r.id=a.run WHERE r.root=?', root.id);
  for (const a of artifacts) {
    const e = byEvent.get(a.event); if (!e) continue;
    nodes.push({ id: 'artifact:' + a.id, kind: 'artifact', title: a.name + ' · v' + a.version, state: history ? 'recorded' : a.status, source: '版本化产物与验收', run: a.run, turn: a.turn, event: e.id, generation: e.generation ?? 1, seq: e.seq, started: e.observed, details: { artifact: a.id, hash: a.hash, version: a.version, contract: a.contract, historicalStatus: history ? '只展示当前游标已有的检查记录' : undefined, validations: events.filter(x => x.body.artifact === a.id && ['validation.checked', 'approval.recorded', 'validator.executed'].includes(x.type)).map(x => ({ type: x.type, ...x.body })) } });
    if (a.turn) links.push({ source: 'turn:' + a.turn, target: 'artifact:' + a.id, kind: '产物创建' });
    for (const [turnId, manifest] of manifests) if (manifest.dependencies?.some((d: Row) => d.id === a.id && d.hash === a.hash)) links.push({ source: 'artifact:' + a.id, target: 'turn:' + turnId, kind: '产物版本消费' });
  }
  const gates = s.all('SELECT * FROM process_gates WHERE root=? ORDER BY rowid', root.id).filter(g => byEvent.has(g.event));
  for (const g of gates) {
    const e = byEvent.get(g.event)!;
    const closed = events.find(x => x.type === 'process.gate.closed' && x.body.gate === g.id);
    nodes.push({ id: 'gate:' + g.id, kind: 'gate', title: '检查点 · ' + (checkpointLabels[g.kind as CheckpointKind] ?? g.kind), state: history ? closed?.body.decision ?? 'waiting' : g.state, source: '工作台强制检查点', run: g.run, turn: g.turn, event: e.id, generation: g.generation, seq: e.seq, started: e.observed, ended: closed?.observed, details: { gate: g.id, kind: g.kind, ...safe(JSON.parse(g.details)), canRespond: !history && g.state === 'waiting' && w.process.canRespond(g.id), nativeKey: g.native_key } });
    links.push({ source: 'turn:' + g.turn, target: 'gate:' + g.id, kind: '执行检查点' });
    const operation = s.one('SELECT id FROM operations WHERE turn=? AND native=?', g.turn, g.native_key);
    if (operation) links.push({ source: 'gate:' + g.id, target: 'tool:' + operation.id, kind: '检查点对应的调用' });
  }
  for (const permission of s.all('SELECT * FROM native_permissions WHERE root=? ORDER BY rowid', root.id)) {
    const e = events.find(x => x.type === 'native.permission.requested' && x.body.request === permission.id); if (!e) continue;
    const closed = events.find(x => x.type === 'native.permission.completed' && x.body.request === permission.id);
    nodes.push({ id: 'permission:' + permission.id, kind: 'permission', title: safe(permission.title), state: history ? closed?.body.decision ?? 'waiting' : permission.state, source: '原生执行器审批请求', run: permission.run, turn: permission.turn, event: e.id, generation: e.generation, seq: e.seq, started: e.observed, ended: closed?.observed, details: { request: permission.id, options: safe(JSON.parse(permission.options)), locations: safe(JSON.parse(permission.details)), expires: permission.expires, canRespond: !history && w.permissions.list().some(p => p.id === permission.id), effect: '审批决定不代表工具已经执行成功' } });
    links.push({ source: 'turn:' + permission.turn, target: 'permission:' + permission.id, kind: '执行器请求审批' });
  }
  const controls = s.all('SELECT * FROM process_controls WHERE root=? ORDER BY rowid', root.id).filter(c => byEvent.has(c.event));
  for (const c of controls) {
    const e = byEvent.get(c.event)!;
    const terminal = events.filter(x => x.type.startsWith('process.control.') && x.body.operation === c.id).at(-1);
    nodes.push({ id: 'control:' + c.id, kind: 'control', title: '控制 · ' + (controlNames[c.action] ?? c.action), state: history ? terminal?.type.split('.').at(-1) ?? 'requested' : c.state, source: '操作请求与逐目标回执', run: c.run, event: e.id, generation: e.generation, seq: e.seq, started: c.requested, ended: terminal && terminal.type !== 'process.control.requested' ? terminal.observed : undefined, details: { operation: c.id, batch: c.batch, action: c.action, result: history ? terminal?.body.result : safe(JSON.parse(c.result)) } });
  }
  const grouped = new Set(nodes.map(n => n.event));
  for (const e of events) if (labels[e.type] && !grouped.has(e.id) && !turnStates[e.type]) nodes.push({ id: 'event:' + e.id, kind: e.type === 'progress.reported' ? 'reported' : 'event', title: labels[e.type], state: 'recorded', source: e.type === 'progress.reported' ? '成员自报，未等同程序验收' : '工作台事实记录', run: e.run ?? root.id, turn: e.turn, event: e.id, generation: e.generation ?? 1, seq: e.seq, started: e.observed, details: e.body });
  for (const r of runData.filter(r => r.kind === 'agent')) if (!nodes.some(n => n.kind === 'turn' && n.run === r.id)) nodes.push({ id: 'plan:' + r.id, kind: 'plan', title: r.name + ' · 待执行', state: 'planned', source: '配置计划，尚无回合记录', run: r.id, generation: r.generation, seq: 0, details: { goal: r.spec.goal, inputKeys: r.spec.inputKeys, tools: r.spec.tools, targets: r.spec.targets, mode: '计划，不代表已经执行' } });
  for (const n of native.values()) links.push({ source: 'turn:' + n.turn, target: n.id, kind: '原生通知归属' });
  const ids = new Set(nodes.map(n => n.id));
  const hierarchy = processHierarchy(runData, root.id, s.all("SELECT m.sender,m.recipient,m.event FROM messages m JOIN events e ON e.id=m.event WHERE m.root=? AND m.kind='request' AND e.seq<=? ORDER BY e.seq", root.id, cursor) as { sender: string | null; recipient: string; event: string }[]);
  const rootSpec = JSON.parse(root.spec);
  const points = history ? events.filter(e => e.type === 'process.policy.changed').at(-1)?.body.checkpoints ?? events.find(e => e.type === 'task.created')?.body.checkpoints ?? [] : rootSpec.checkpoints ?? [];
  return {
    root: { id: root.id, name: safe(root.name), tree: w.process.tree(root.id), canConfigure: !history && root.status === 'draft' && !turns.length, status: history ? 'history' : root.status, generation: root.generation, checkpoints: points },
    runs: runData, hierarchy, accounts: history ? [] : accounts, steps: nodes.sort((a, b) => a.seq - b.seq), links: links.filter(e => ids.has(e.source) && ids.has(e.target)),
    coverage: events.filter(e => e.type === 'process.coverage').map(e => ({ run: e.run, ...e.body })),
    controls: history ? [] : controls.map(c => ({ ...c, result: safe(JSON.parse(c.result)) })),
    readOnly: history, cursor, firstSeq: first, lastSeq: last.seq, windowStart: raw[0]?.seq ?? cursor, windowLimited: raw[0]?.seq > first, observed: new Date().toISOString(),
    pendingGates: history ? 0 : gates.filter(g => g.state === 'waiting').length,
    managedDispatches: s.need("SELECT count(*) n FROM events WHERE root=? AND type='turn.dispatched' AND seq<=?", root.id, cursor).n,
    notice: '工具通知来自执行器，协作工具回执来自工作台；未观测的内部过程不补画为事实。',
  };
}
