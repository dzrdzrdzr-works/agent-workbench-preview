import { it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { processView } from '../../packages/orchestrator/process-view.ts';
import type { Execute, TurnSpec } from '../../packages/adapters/execute.ts';
const fresh = (execute: Execute) => { const s = new Store(mkdtempSync(join(tmpdir(), 'aw-process-'))); return { s, w: new Workbench(s, execute) }; };
async function until(check: () => boolean, w: Workbench) { for (let n = 0; n < 200; n++) { w.tick(); if (check()) return; await new Promise(r => setTimeout(r, 5)); } throw Error('Controlled process did not reach expected state'); }
const create = (w: Workbench, checkpoints: string[] = []) => w.store.tx(() => w.create({ title: '合成过程验收', checkpoints, members: [{ key: 'worker', name: '受控执行者', provider: 'codex', tools: ['workbench_submit_task'] }] })).id;
it('派发检查点确实阻止模型请求，放行后记录真实工具回执与因果关联，重放只读', async () => {
  let dispatched = 0;
  const { s, w } = fresh(async t => {
    t.session('controlled-session', 'controlled-model');
    await t.beforeDispatch?.(); t.dispatch(); dispatched++; t.accepted('controlled-turn');
    t.notice('process.native', { id: 'command-a', phase: 'started', title: 'node verify.mjs', category: 'commandExecution', source: 'controlled protocol' });
    t.notice('process.native', { id: 'command-a', phase: 'completed', title: 'node verify.mjs', exitCode: 0, source: 'controlled protocol' });
    await t.beforeTool?.('submit', 'workbench_submit_task', { value: { summary: 'verified synthetic result' } });
    expect(t.tool('submit', 'workbench_submit_task', { value: { summary: 'verified synthetic result' } }).ok).toBe(true);
    return { text: 'controlled response' };
  });
  try {
    const root = create(w, ['before_dispatch']); s.tx(() => w.launch(root));
    await until(() => !!s.one("SELECT id FROM process_gates WHERE state='waiting'"), w);
    expect(dispatched).toBe(0);
    const gate = s.need("SELECT * FROM process_gates WHERE state='waiting'");
    const view = processView(w, root); expect(view.pendingGates).toBe(1); expect(view.managedDispatches).toBe(0);
    s.tx(() => w.command('process_control', { root, action: 'gate', targets: [{ id: gate.run, generation: gate.generation }], gate: gate.id, decision: 'allowed' }));
    await until(() => s.need('SELECT status FROM runs WHERE id=?', root).status === 'succeeded', w);
    expect(dispatched).toBe(1);
    const completed = processView(w, root);
    expect(completed.steps.some(n => n.kind === 'native_tool' && n.state === 'completed')).toBe(true);
    expect(completed.links.some(l => l.kind === '实际输入消费')).toBe(true);
    const count = s.need('SELECT count(*) n FROM events').n;
    const replay = processView(w, root, gate.event ? s.need('SELECT seq FROM events WHERE id=?', gate.event).seq : 0);
    expect(replay.readOnly).toBe(true);
    expect(replay.steps.filter(n => n.kind === 'turn')[0].details.output).not.toBe('controlled response');
    expect(s.need('SELECT count(*) n FROM events').n).toBe(count);
    expect(dispatched).toBe(1);
  } finally { await w.close(); s.close(); }
});
it('工具入口无法绕过检查点，拒绝候选不产生合格产物', async () => {
  const { s, w } = fresh(async t => {
    t.session('controlled-session', 'controlled-model'); await t.beforeDispatch?.(); t.dispatch(); t.accepted('controlled-turn');
    const args = { value: { summary: 'must not be delivered' } };
    expect(t.tool('bypass', 'workbench_submit_task', args).ok).toBe(false);
    await t.beforeTool?.('submit', 'workbench_submit_task', args);
    expect(t.tool('submit', 'workbench_submit_task', args).ok).toBe(false);
    return { text: 'denied result retained' };
  });
  try {
    const root = create(w, ['before_delivery']); s.tx(() => w.launch(root));
    await until(() => !!s.one("SELECT id FROM process_gates WHERE state='waiting'"), w);
    const g = s.need("SELECT * FROM process_gates WHERE state='waiting'");
    s.tx(() => w.command('process_control', { root, action: 'gate', targets: [{ id: g.run, generation: g.generation }], gate: g.id, decision: 'denied' }));
    await until(() => w.running.size === 0, w);
    expect(s.all("SELECT * FROM artifacts WHERE status='accepted'")).toHaveLength(0);
    expect(s.all("SELECT * FROM operations WHERE state='rejected'")).toHaveLength(2);
  } finally { await w.close(); s.close(); }
});
it('批量逐成员拒绝过期世代，收紧后续设置新建干净会话且不重置预算', async () => {
  const { s, w } = fresh(async () => { throw Error('No model should start'); });
  try {
    const root = create(w); const member = s.need("SELECT * FROM runs WHERE root=? AND kind='agent'", root);
    const before = s.need('SELECT * FROM sessions WHERE run=?', member.id);
    const rejected = s.tx(() => w.command('process_control', { root, action: 'pause', targets: [{ id: member.id, generation: 999 }] }));
    expect(rejected.results[0].state).toBe('rejected');
    const changed = s.tx(() => w.command('process_control', { root, action: 'amend', targets: [{ id: member.id, generation: member.generation }], change: { goal: '新的后续目标', tools: [] } }));
    expect(changed.results[0].state).toBe('confirmed');
    const after = s.need('SELECT * FROM sessions WHERE run=? AND active=1', member.id);
    expect(after.id).not.toBe(before.id); expect(after.native).toBeNull();
    expect(s.need('SELECT generation FROM runs WHERE id=?', member.id).generation).toBe(2);
    expect(s.need('SELECT turns FROM budgets WHERE run=?', root).turns).toBe(0);
    expect(() => s.tx(() => w.command('process_checkpoints', { id: root, checkpoints: ['not-real'] }))).toThrow();
  } finally { await w.close(); s.close(); }
});

it('审批保存回滚不放行；嵌套事务成功后才恢复执行', async () => {
  let dispatched = 0;
  const { s, w } = fresh(async t => { t.session('synthetic-session'); await t.beforeDispatch?.(); t.dispatch(); dispatched++; return { text: 'done' }; });
  try {
    const root = create(w, ['before_dispatch']); s.tx(() => w.launch(root));
    await until(() => !!s.one("SELECT id FROM process_gates WHERE state='waiting'"), w);
    const gate = s.need("SELECT * FROM process_gates WHERE state='waiting'");
    expect(() => s.tx(() => { s.tx(() => w.process.respond(gate.id, 'allowed')); throw Error('simulated save failure'); })).toThrow('simulated save failure');
    await Promise.resolve(); expect(dispatched).toBe(0); expect(w.process.canRespond(gate.id)).toBe(true);
    s.tx(() => { expect(() => s.tx(() => { w.process.respond(gate.id, 'denied'); throw Error('rollback savepoint'); })).toThrow(); w.process.respond(gate.id, 'allowed'); });
    await until(() => w.running.size === 0, w); expect(dispatched).toBe(1);
    expect(s.need('SELECT state FROM process_gates WHERE id=?', gate.id).state).toBe('allowed');
  } finally { await w.close(); s.close(); }
});

it('停止逐目标先显示请求，实际执行结束才确认，旧回调不能推进替换后的世代', async () => {
  let active: TurnSpec | undefined, release: (() => void) | undefined;
  const { s, w } = fresh(async t => { active = t; t.session('synthetic-session'); await t.beforeDispatch?.(); t.dispatch(); t.accepted('synthetic-turn'); await new Promise<void>(r => { release = r; }); return { text: 'ended after cancellation' }; });
  try {
    const root = create(w); s.tx(() => w.launch(root)); await until(() => !!release, w);
    const member = s.need("SELECT * FROM runs WHERE root=? AND kind='agent'", root);
    const result = s.tx(() => w.command('process_control', { root, action: 'stop', targets: [{ id: member.id, generation: 1 }] }));
    expect(result.results[0].state).toBe('requested'); w.tick(); expect(active!.signal.aborted).toBe(true);
    expect(s.need('SELECT status FROM runs WHERE id=?', member.id).status).toBe('stopping');
    expect(s.need('SELECT state FROM process_controls WHERE id=?', result.results[0].id).state).toBe('requested');
    release!(); await until(() => w.running.size === 0, w); w.onTick();
    expect(s.need('SELECT state FROM process_controls WHERE id=?', result.results[0].id).state).toBe('confirmed');
    s.tx(() => w.command('replace', { id: member.id, provider: 'codex', artifacts: [] }));
    const state = s.need('SELECT generation,status FROM runs WHERE id=?', member.id);
    active!.notice('process.native', { id: 'late', phase: 'completed' });
    expect(active!.tool('late-submit', 'workbench_submit_task', { value: { summary: 'late' } }).ok).toBe(false);
    expect(s.need('SELECT generation,status FROM runs WHERE id=?', member.id)).toEqual(state);
    expect(s.all("SELECT * FROM events WHERE type='process.late.ignored'")).toHaveLength(1);
    expect(s.all("SELECT * FROM artifacts WHERE status='accepted'")).toHaveLength(0);
  } finally { release?.(); await w.close(); s.close(); }
});

it('批量控制保留部分失败，团队暂停有逐成员回执；范围只能收紧且分支保持草稿', async () => {
  let calls = 0;
  const { s, w } = fresh(async () => { calls++; throw Error('unexpected dispatch'); });
  try {
    const root = s.tx(() => w.create({ title: '合成批量控制', inputs: { permitted: 'v', private: 'must not transfer' }, members: [{ key: 'a', inputKeys: ['permitted'], tools: ['workbench_submit_task'], targets: ['b'] }, { key: 'b' }] })).id;
    const [a, b] = s.all("SELECT * FROM runs WHERE root=? AND kind='agent' ORDER BY rowid", root);
    const result = s.tx(() => w.command('process_control', { root, action: 'pause', targets: [{ id: a.id, generation: 1 }, { id: b.id, generation: 99 }] }));
    expect(result.results.map((r: any) => r.state)).toEqual(['confirmed', 'rejected']);
    const cmd = (action: string, more: any = {}) => s.tx(() => w.command('process_control', { root, action, targets: [{ id: a.id, generation: 1 }], ...more }));
    expect(cmd('amend', { change: { tools: ['workbench_request_work'] } }).results[0].state).toBe('rejected');
    expect(cmd('amend', { change: { targets: ['not-authorized'] } }).results[0].state).toBe('rejected');
    expect(cmd('amend', { change: { inputs: { private: 'leak' } } }).results[0].state).toBe('rejected');
    const paused = s.tx(() => w.command('process_control', { root, action: 'pause', scope: 'team', generation: 1, tree: w.process.tree(root) }));
    expect(paused.results).toHaveLength(3);
    expect(paused.results.every((r: any) => r.state === 'confirmed')).toBe(true);
    const event = s.need("SELECT id FROM events WHERE root=? AND type='task.created'", root).id;
    const branch = s.tx(() => w.command('branch', { id: root, event, start: false, checkpoints: ['before_delivery'] }));
    expect(s.need('SELECT status FROM runs WHERE id=?', branch.id).status).toBe('draft');
    expect(JSON.parse(s.need('SELECT spec FROM runs WHERE id=?', branch.id).spec).checkpoints).toEqual(['before_delivery']);
    w.tick(); expect(calls).toBe(0);
  } finally { await w.close(); s.close(); }
});

it('派发前的暂停竞争重新排队且不扣回合，恢复后才发出请求', async () => {
  let attempts = 0, calls = 0, root = '';
  const { s, w } = fresh(async t => {
    attempts++; t.session('synthetic-session'); await t.beforeDispatch?.();
    if (attempts === 1) s.tx(() => w.command('pause', { id: root }));
    t.dispatch(); calls++; return { text: 'done' };
  });
  try {
    root = create(w); s.tx(() => w.launch(root));
    await until(() => !!s.one("SELECT id FROM events WHERE type='dispatch.deferred'"), w);
    expect(calls).toBe(0); expect(s.need('SELECT turns FROM budgets WHERE run=?', root).turns).toBe(0);
    s.tx(() => w.command('resume', { id: root }));
    await until(() => calls === 1 && w.running.size === 0, w);
    expect(attempts).toBe(2); expect(s.need('SELECT turns FROM budgets WHERE run=?', root).turns).toBe(1);
  } finally { await w.close(); s.close(); }
});

it('直接结构化交付也经过候选检查点，拒绝时不自动转交下游', async () => {
  const { s, w } = fresh(async t => { t.session('synthetic-session'); await t.beforeDispatch?.(); t.dispatch(); t.accepted('synthetic-turn'); return { text: JSON.stringify({ summary: 'must wait for gate' }) }; });
  try {
    const root = s.tx(() => w.create({ title: '合成结构化交付', checkpoints: ['before_delivery'], members: [{ key: 'a', handoffMode: 'adapter_output' }, { key: 'b', needs: ['a'] }] })).id;
    s.tx(() => w.launch(root)); await until(() => !!s.one("SELECT id FROM process_gates WHERE state='waiting'"), w);
    const gate = s.need("SELECT * FROM process_gates WHERE state='waiting'");
    expect(gate.native_key).toBe('workflow-output');
    s.tx(() => w.process.respond(gate.id, 'denied'));
    await until(() => w.running.size === 0, w);
    expect(s.all('SELECT * FROM artifacts')).toHaveLength(0);
    expect(s.all("SELECT * FROM events WHERE type='workflow.forwarded'")).toHaveLength(0);
  } finally { await w.close(); s.close(); }
});
