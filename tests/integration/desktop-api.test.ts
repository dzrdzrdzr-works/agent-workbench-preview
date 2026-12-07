import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { startService } from '../../apps/runtime/server.ts';
import type { Row } from '../../packages/storage/store.ts';

test('桌面 API 认证与浏览器独立，画布草稿可编辑并保留实际执行记录', async () => {
  const token = randomBytes(32).toString('hex');
  const srv = await startService({
    dir: mkdtempSync(join(tmpdir(), 'aw-desktop-api-')),
    web: resolve('dist/web'),
    desktopToken: token,
  });
  try {
    const authorization = 'Bearer ' + token;
    expect((await fetch(srv.origin + '/api/status')).status).toBe(401);
    expect((await fetch(srv.origin + '/api/status', { headers: { authorization: 'Bearer invalid' } })).status).toBe(401);
    expect((await fetch(srv.origin + '/api/status', { headers: { authorization, origin: 'https://foreign.example' } })).status).toBe(403);
    expect((await fetch(srv.origin + '/api/status', { headers: { authorization, origin: srv.origin } })).status).toBe(401);
    const wrongHost = await srv.app.inject({ url: '/api/status', headers: { authorization, host: 'localhost:' + new URL(srv.origin).port } });
    expect(wrongHost.statusCode).toBe(403);

    async function api(path: string, data?: Row, key?: string) {
      const headers: Record<string, string> = { authorization };
      if (data) headers['content-type'] = 'application/json';
      if (key) headers['idempotency-key'] = key;
      return fetch(srv.origin + '/api/' + path, { method: data ? 'POST' : 'GET', headers, body: data && JSON.stringify(data) });
    }
    const read = async (path: string) => {
      const response = await api(path);
      expect(response.status).toBe(200);
      return response.json();
    };
    const status = await read('status');
    expect(status).toEqual({ ready: true, apiVersion: 1, pid: process.pid, revision: 0 });

    const unlock = await fetch(srv.origin + '/api/unlock', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: srv.bootstrap }),
    });
    const browserCookie = unlock.headers.get('set-cookie')!.split(';')[0];
    expect((await fetch(srv.origin + '/api/status', { headers: { cookie: browserCookie, origin: srv.origin } })).status).toBe(200);
    expect((await fetch(srv.origin + '/api/status', { headers: { cookie: 'workbench=' + token } })).status).toBe(401);
    expect((await fetch(srv.origin + '/api/status', { headers: { authorization: 'Bearer ' + browserCookie.slice(10) } })).status).toBe(401);

    let revision = status.revision;
    async function command(action: string, data: Row, key: string) {
      const response = await api('command', { action, data, expected: revision }, key);
      const receipt = await response.json();
      expect(response.status, receipt.message).toBe(200);
      revision = receipt.revision;
      return receipt;
    }
    srv.engine.adapter = async turn => {
      const prompt = JSON.parse(turn.prompt.split('\n').at(-1)!);
      turn.session('fixture-' + prompt.member, 'controlled');
      turn.dispatch();
      turn.accepted('turn-' + prompt.member);
      turn.tool('submit', 'workbench_submit_task', { value: { summary: '完成 ' + prompt.member } });
      return { text: '独立输出 ' + prompt.member };
    };

    const task = {
      title: '分别检查数据与评估方法', strategy: 'parallel', trigger: 'manual',
      members: [
        { key: 'A', name: '数据检查', provider: 'codex', position: { x: 30, y: 40 } },
        { key: 'B', name: '方法检查', provider: 'google', position: { x: 500, y: 40 } },
      ],
    };
    const plan = await api('preview', task);
    expect(plan.status).toBe(200);
    expect((await plan.json()).nodes.map((item: Row) => item.key)).toEqual(['A', 'B']);
    const initial = await read('state');
    expect(initial.runs).toHaveLength(0);
    expect(initial.turns).toHaveLength(0);

    const created = await command('create', task, 'canvas-create');
    const repeated = await api('command', { action: 'create', data: task, expected: 0 }, 'canvas-create');
    expect(await repeated.json()).toEqual(created);
    const stale = await api('command', { action: 'create', data: task, expected: 0 }, 'canvas-stale-version');
    expect(stale.status).toBe(409);

    const snapshot = await read('state');
    const draft = snapshot.runs.find((r: Row) => r.id === created.id);
    const [a, b] = snapshot.runs.filter((r: Row) => r.parent === draft.id);
    expect(draft.status).toBe('draft');
    expect(a.spec.position).toEqual({ x: 30, y: 40 });
    const added = await command('membership', {
      id: draft.id, generation: draft.generation, contract: draft.spec.contractHash,
      name: '临时成员', provider: 'codex', joinDraft: true, position: { x: 30, y: 450 },
    }, 'canvas-add');
    const expanded = await read('state');
    const updatedDraft = expanded.runs.find((r: Row) => r.id === draft.id);
    const extra = expanded.runs.find((r: Row) => r.parent === draft.id && r.spec.key === 'guest_' + added.generation);
    expect(extra.spec.position).toEqual({ x: 30, y: 450 });
    await command('change_routes', {
      id: draft.id,
      changes: [{ id: a.id, generation: a.generation, contract: a.spec.contractHash, targets: ['B', extra.spec.key], broadcast: false,
        links: { B: { mode: 'copy' }, [extra.spec.key]: { mode: 'copy' } } }],
    }, 'canvas-route');
    await command('membership', {
      id: draft.id, generation: updatedDraft.generation, contract: updatedDraft.spec.contractHash, remove: extra.id,
    }, 'canvas-remove');
    await command('configure_draft', { id: draft.id, members: { [a.id]: { defaults: { model: 'fixture-model' } } } }, 'canvas-model');
    await command('canvas_position', { id: b.id, x: 600, y: 50 }, 'canvas-position');
    await command('message', { id: a.id, body: '请先列出数据证据' }, 'canvas-message');

    const before = await read('state');
    expect(before.runs.find((r: Row) => r.id === extra.id).status).toBe('skipped');
    const configured = before.runs.find((r: Row) => r.id === a.id).spec;
    expect(configured.model).toBe('fixture-model');
    expect(configured.targets).toEqual(['B']);
    expect(configured.links).toEqual({ B: { mode: 'copy' } });
    expect(before.deliveries).toEqual(expect.arrayContaining([expect.objectContaining({ recipient: a.id, body: '请先列出数据证据' })]));
    expect(before.turns).toHaveLength(0);

    await command('start', { id: draft.id }, 'canvas-start');
    await expect.poll(async () => (await read('process/' + draft.id)).root.status, { timeout: 5000 }).toBe('succeeded');
    const processView = await read('process/' + draft.id);
    expect(processView.steps.filter((step: Row) => step.kind === 'turn').map((step: Row) => [step.run, step.details.output]).sort())
      .toEqual([[a.id, '独立输出 A'], [b.id, '独立输出 B']].sort());
    expect(processView.managedDispatches).toBe(2);
    const events = await read('events?root=' + draft.id);
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ run: b.id, type: 'canvas.position', body: { x: 600, y: 50 } })]));
    expect(events.filter((e: Row) => e.type === 'tool.receipt')).toHaveLength(2);
  } finally {
    await srv.close();
  }
});
