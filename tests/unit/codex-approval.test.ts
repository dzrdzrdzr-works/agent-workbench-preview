import { it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexApproval } from '../../packages/adapters/codex-approval.ts';

it('Codex 命令审批绑定当前回合和工作区，只提供本次接受，不接受扩权或持久授权', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'aw-codex-approval-'));
  const requests: any[] = [], receipts: any[] = [];
  const context = { native: 'synthetic-session', turn: 'synthetic-turn', cwd, writable: true, scoped: true, ask: true, paths: () => [], approve: async (p: any) => { requests.push(p); return { outcome: { outcome: 'selected' as const, optionId: 'accept' } }; }, notice: (p: any) => receipts.push(p) };
  const params = { threadId: context.native, turnId: context.turn, itemId: 'command', cwd, command: 'node verify.mjs' };
  const method = 'item/commandExecution/requestApproval';
  expect(await codexApproval(method, params, context)).toEqual({ decision: 'accept' });
  expect(requests[0].options.map((p: any) => p.kind)).toEqual(['allow_once', 'reject_once']);
  for (const change of [{ turnId: 'old-turn' }, { cwd: tmpdir() }, { additionalPermissions: { network: true } }, { networkApprovalContext: {} }, { availableDecisions: ['acceptForSession'] }])
    expect(await codexApproval(method, { ...params, ...change }, context)).toEqual({ decision: 'decline' });
  expect(requests).toHaveLength(1);
  expect(receipts.filter(r => r.decision === 'decline')).toHaveLength(5);
});

it('Codex 文件审批拒绝未知位置、父目录、目录链接逃逸和持久写入范围', async () => {
  const base = mkdtempSync(join(tmpdir(), 'aw-file-approval-')), cwd = join(base, 'workspace'), outside = join(base, 'outside');
  mkdirSync(cwd); mkdirSync(outside); symlinkSync(outside, join(cwd, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  let paths = ['output/new.json'], count = 0;
  const context = { native: 's', turn: 't', cwd, writable: true, scoped: true, ask: true, paths: () => paths, approve: async () => { count++; return { outcome: { outcome: 'selected' as const, optionId: 'accept' } }; } };
  const params = { threadId: 's', turnId: 't', itemId: 'files' }, method = 'item/fileChange/requestApproval';
  expect(await codexApproval(method, params, context)).toEqual({ decision: 'accept' });
  for (paths of [[], ['../outside/out.json'], ['linked/out.json']]) expect(await codexApproval(method, params, context)).toEqual({ decision: 'decline' });
  paths = ['output/new.json'];
  expect(await codexApproval(method, { ...params, grantRoot: cwd }, context)).toEqual({ decision: 'decline' });
  expect(await codexApproval(method, params, { ...context, writable: false })).toEqual({ decision: 'decline' });
  expect(count).toBe(1);
});
