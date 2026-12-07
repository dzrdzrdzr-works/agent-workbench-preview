import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, test } from 'vitest';
import { startService } from '../../apps/runtime/server.ts';
import { publishDesktopApi } from '../../apps/runtime/desktop-api.ts';
import type { Row } from '../../packages/storage/store.ts';

const plan = { title: '合成配置', strategy: 'coordinator', entry: 'A', members: [
  { key: 'B', name: '执行成员', provider: 'google' },
  { key: 'A', name: '协调成员', provider: 'codex', targets: ['B'], links: { B: { mode: 'required' } } },
] };

test('配置助手用真实编排入口形成草稿且普通成员不能获得配置工具', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-configuration-test-'));
  const svc = await startService({ dir, web: resolve('dist/web') });
  const previous = process.env.WORKBENCH_CODEX_PATH;
  const file = join(dir, process.platform === 'win32' ? 'codex.exe' : 'codex');
  writeFileSync(file, 'stub entry used with a controlled adapter');
  process.env.WORKBENCH_CODEX_PATH = file;
  const receipts: Row = {};
  const role = svc.store.tx(() => svc.engine.command('publish', { kind: 'responsibility', body: {
    name: '核对协调', goal: '先记录核对口径，再安排责任人。',
  } }));
  const rolePlan = { ...plan, members: [
    { ...plan.members[0], responsibilityPlan: { role: '计算核验', tasks: ['独立计算样例'], inputs: ['协调成员派单'],
      deliverables: ['计算结果和核对依据'], acceptance: ['给出逐项依据'] } },
    { ...plan.members[1], responsibilityId: role.id, responsibilityPlan: { role: '协调', tasks: ['整理口径并派单'],
      deliverables: ['核对任务单'], acceptance: ['任务单写明核对口径'] } },
  ] };
  svc.engine.adapter = async turn => {
    const manifest = JSON.parse(turn.prompt.split('\n').at(-1)!);
    turn.session(turn.native ?? 'controlled-config-' + manifest.message.id, 'controlled');
    turn.dispatch();
    turn.accepted('controlled-turn-' + manifest.message.id);
    if (manifest.member === 'assistant') {
      if (manifest.message.body === '启动已选草稿') {
        receipts.startTools = turn.toolDefinitions?.map(t => t.name);
        receipts.launched = turn.tool('start-selected', 'workbench_start_draft', { taskId: receipts.target });
        turn.tool('submit', 'workbench_submit_task', { value: { summary: '启动已确认' } });
        return { text: '启动回执' };
      }
      receipts.tools = turn.toolDefinitions?.map(t => t.name);
      receipts.other = turn.tool('read-foreign', 'workbench_task_status', { taskId: 'unselected' });
      receipts.role = turn.tool('read-role', 'workbench_read_responsibility', { id: role.id });
      receipts.incomplete = turn.tool('incomplete', 'workbench_preview_config', { plan });
      receipts.preview = turn.tool('preview', 'workbench_preview_config', { plan: rolePlan });
      svc.store.tx(() => svc.engine.command('publish', { kind: 'responsibility', id: role.id, version: role.version,
        body: { name: '新版核对协调', goal: '新版职责说明' } }));
      receipts.saved = turn.tool('save', 'workbench_create_draft', { plan: receipts.preview.plan });
      receipts.duplicate = turn.tool('save-again', 'workbench_create_draft', { plan: receipts.preview.plan });
      receipts.savedResponsibilities = svc.store.all('SELECT spec FROM runs WHERE parent=? ORDER BY rowid', receipts.saved.taskId)
        .map(row => JSON.parse(row.spec));
      receipts.patch = turn.tool('patch', 'workbench_update_draft', { taskId: receipts.saved.taskId,
        members: [{ key: 'A', goal: '新职责', defaults: { effort: 'low' } }], routes: [{key:'A',links:{B:{mode:'analyze'}}}] });
      receipts.denied = turn.tool('no-start', 'workbench_start_draft', { taskId: receipts.saved.taskId });
    } else {
      receipts.untrusted = turn.tool('create', 'workbench_create_draft', { plan });
    }
    turn.tool('submit', 'workbench_submit_task', { value: { summary: '受控配置完成' } });
    return { text: '配置回执' };
  };
  try {
    const fake = svc.store.tx(() => svc.engine.create({ title: '普通成员', configurationAssistant: { allowStart: true },
      members: [{ key: 'A', name: '普通成员', provider: 'codex' }] }));
    const assistant = svc.store.tx(() => svc.engine.command('configuration_assistant', { provider: 'codex', instruction: '按职责拆分并保存必答草稿', planResponsibilities: true }));
    await expect.poll(() => svc.store.need('SELECT status FROM runs WHERE id=?', assistant.id).status).toBe('succeeded');
    expect(receipts.tools).toContain('workbench_create_draft');
    expect(receipts.tools).not.toContain('workbench_start_draft');
    expect(receipts.other.code).toBe('TASK_NOT_SELECTED');
    expect(receipts.incomplete.code).toBe('INVALID_CONFIG');
    expect(receipts.role).toMatchObject({ name: '核对协调', version: 1, goal: '先记录核对口径，再安排责任人。' });
    expect(receipts.preview.nodes.map((node: Row) => [node.key, node.reason])).toEqual([['A','触发后立即派发'], ['B','等待定向派发']]);
    expect(receipts.preview.nodes[0]).toMatchObject({ responsibilityName: '核对协调', responsibilityVersion: 1 });
    expect(receipts.preview.nodes[0].goal).toContain('任务单写明核对口径');
    expect(receipts.savedResponsibilities.map((m: Row) => m.key)).toEqual(['A', 'B']);
    expect(receipts.savedResponsibilities[0]).toMatchObject({ responsibilityVersion: 1, responsibilityName: '核对协调' });
    expect(receipts.savedResponsibilities[0].goal).toContain('先记录核对口径，再安排责任人。');
    expect(receipts.savedResponsibilities[1].goal).toContain('计算结果和核对依据');
    expect(receipts.duplicate.taskId).toBe(receipts.saved.taskId);
    expect(receipts.patch.ok).toBe(true);
    expect(receipts.denied.code).toBe('TOOL_DENIED');
    const a = JSON.parse(svc.store.need("SELECT spec FROM runs WHERE parent=? AND json_extract(spec,'$.key')='A'", receipts.saved.taskId).spec);
    expect(a).toMatchObject({ goal: '新职责', links: { B: { mode: 'analyze' } }, callDefaults: { effort: 'low' } });
    expect(svc.store.need('SELECT status FROM runs WHERE id=?', receipts.saved.taskId).status).toBe('draft');
    expect(svc.engine.configuration.requests()[0].drafts).toHaveLength(1);
    svc.store.tx(() => svc.engine.command('start', { id: fake.id }));
    await expect.poll(() => svc.store.need('SELECT status FROM runs WHERE id=?', fake.id).status).toBe('succeeded');
    expect(receipts.untrusted.code).toBe('TOOL_DENIED');
    const chosen = svc.store.tx(() => svc.engine.create({ title: '本次选择的草稿',
      members: [{ key: 'A', name: '普通成员', provider: 'codex' }] }));
    receipts.target = chosen.id;
    const allowed = svc.store.tx(() => svc.engine.command('configuration_assistant', {
      provider: 'codex', instruction: '启动已选草稿', target: chosen.id, allowStart: true,
    }));
    await expect.poll(() => svc.store.need('SELECT status FROM runs WHERE id=?', allowed.id).status).toBe('succeeded');
    expect(receipts.startTools).toContain('workbench_start_draft');
    expect(receipts.launched).toMatchObject({ ok: true, taskId: chosen.id });
    await expect.poll(() => svc.store.need('SELECT status FROM runs WHERE id=?', chosen.id).status).toBe('succeeded');
  } finally {
    if (previous === undefined) delete process.env.WORKBENCH_CODEX_PATH;
    else process.env.WORKBENCH_CODEX_PATH = previous;
    await svc.close();
  }
}, 18000);

test('同一用户的 MCP 客户端可校验和保存草稿，默认没有启动工具', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-configuration-mcp-'));
  const token = randomBytes(32).toString('hex');
  const svc = await startService({ dir, web: resolve('dist/web'), desktopToken: token });
  let child;
  try {
    publishDesktopApi(join(dir, 'desktop-api.json'), { pid: process.pid, origin: svc.origin, token });
    const unlocked = await svc.app.inject({ method: 'POST', url: '/api/unlock', headers: { host: new URL(svc.origin).host }, payload: { key: svc.bootstrap } });
    const rejected = await svc.app.inject({ method: 'POST', url: '/api/configuration/mcp', headers: {
      host: new URL(svc.origin).host, cookie: String(unlocked.headers['set-cookie']).split(';')[0],
    }, payload: { key: 'browser', name: 'workbench_config_options' } });
    expect(rejected.statusCode).toBe(401);
    child = spawn(process.execPath, [resolve('scripts/configuration-mcp.ts')], {
      env: { ...process.env, WORKBENCH_SHELL_DATA: dir }, stdio: ['pipe','pipe','pipe'], windowsHide: true,
    });
    const stream = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let id = 0;
    async function rpc(method: string, params: Row = {}) {
      child!.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
      const response = await stream.next();
      if (response.done) throw Error('MCP 客户端提前退出');
      const json = JSON.parse(response.value);
      expect(json.id).toBe(id);
      return json.result;
    }
    expect((await rpc('initialize', { protocolVersion: '2025-03-26' })).protocolVersion).toBe('2025-03-26');
    expect((await rpc('tools/list')).tools.map((t: Row) => t.name)).not.toContain('workbench_start_draft');
    const preview = await rpc('tools/call', { name: 'workbench_preview_config', arguments: { plan } });
    expect(preview.isError).toBe(false);
    expect(svc.store.all('SELECT id FROM runs')).toHaveLength(0);
    const saved = await rpc('tools/call', { name: 'workbench_create_draft', arguments: { plan } });
    const draft = JSON.parse(saved.content[0].text);
    expect(draft.status).toBe('draft');
    expect(svc.store.all('SELECT id FROM model_turns')).toHaveLength(0);
    expect((await rpc('tools/call', { name: 'workbench_start_draft', arguments: { taskId: draft.taskId } })).isError).toBe(true);
    const status = await rpc('tools/call', { name: 'workbench_task_status', arguments: { taskId: draft.taskId } });
    expect(JSON.parse(status.content[0].text)).toMatchObject({ taskId: draft.taskId, status: 'draft' });
  } finally {
    if (child && child.exitCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
    await svc.close();
  }
}, 18000);
