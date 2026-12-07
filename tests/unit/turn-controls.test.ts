import { it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  codexTurnControls,
  acpTurnControls,
  codexTurnParams,
  verifyWorkspacePolicy,
} from '../../packages/adapters/turn-controls.ts';
import { googleModels } from '../../packages/adapters/call-options.ts';
import type { Rpc } from '../../packages/adapters/rpc.ts';
it('Codex 原生技能使用本目录已启用的官方引用，档位支持列表和一次覆盖恢复', async () => {
  const path = '/workspace/skills/verify/SKILL.md',
    id = createHash('sha256')
      .update(JSON.stringify(['verify', path]))
      .digest('hex');
  const rpc = {
    request: vi.fn(async (m: string) =>
      m === 'model/list'
        ? {
            data: [
              {
                id: 'gpt-A',
                defaultReasoningEffort: 'medium',
                supportedReasoningEfforts: [{ reasoningEffort: 'medium' }, { reasoningEffort: 'high' }],
              },
            ],
          }
        : { data: [{ skills: [{ name: 'verify', path, enabled: true }] }] },
    ),
  } as unknown as Rpc;
  const first = await codexTurnControls(
    rpc,
    '/workspace',
    { model: 'gpt-A', reasoningEffort: null },
    { call: { effort: 'high', skill: { kind: 'codex', name: 'verify', id } } },
  );
  expect(first.nativeSkill).toEqual({ type: 'skill', name: 'verify', path });
  expect(first.effort).toBe('high');
  expect(first.baseline.effort).toBe('medium');
  expect(
    await codexTurnControls(
      rpc,
      '/workspace',
      { model: 'gpt-A', reasoningEffort: 'high' },
      { baseline: first.baseline },
    ),
  ).toMatchObject({ effort: 'medium' });
  await expect(
    codexTurnControls(rpc, '/workspace', { model: 'gpt-A' }, { call: { effort: 'invalid' } }),
  ).rejects.toThrow();
  await expect(
    codexTurnControls(
      rpc,
      '/workspace',
      { model: 'gpt-A' },
      { call: { skill: { kind: 'codex', id: 'f'.repeat(64), name: 'verify' } } },
    ),
  ).rejects.toThrow();
});
it('Gemini 根据新模型回读档位，拒绝未确认参数，并恢复会话基线', async () => {
  let model = 'gemini-a',
    effort = 'high';
  const state = () => ({
    configOptions: [
      {
        id: 'model',
        type: 'select',
        category: 'model',
        currentValue: model,
        options: ['gemini-a', 'gemini-b'].map((value) => ({ value })),
      },
      {
        id: 'thought_level',
        category: 'thought_level',
        type: 'select',
        currentValue: effort,
        options: (model === 'gemini-a' ? ['low', 'high'] : ['low', 'medium']).map((value) => ({
          value,
        })),
      },
    ],
  });
  const log: any[] = [];
  const rpc = {
    request: async (m: string, p: any) => {
      log.push([m, p.configId, p.value]);
      if (p.configId === 'model') {
        model = p.value;
        effort = 'low';
      } else effort = p.value;
      return state();
    },
  } as unknown as Rpc;
  const result = await acpTurnControls(rpc, 'google', 'session', state(), {
    model: 'gemini-b',
    call: { effort: 'medium' },
  });
  expect(log).toEqual([
    ['session/set_config_option', 'model', 'gemini-b'],
    ['session/set_config_option', 'thought_level', 'medium'],
  ]);
  expect(result.effort).toBe('medium');
  const restored = await acpTurnControls(rpc, 'google', 'session', state(), {
    baseline: result.baseline,
  });
  expect(restored.model.qualified).toBe('gemini-a');
  expect(restored.effort).toBe('high');
  await expect(
    acpTurnControls(rpc, 'google', 'session', state(), { call: { effort: 'max' } }),
  ).rejects.toThrow();
  const bad = { request: async () => state() } as unknown as Rpc;
  await expect(
    acpTurnControls(bad, 'google', 'session', state(), { call: { effort: 'low' } }),
  ).rejects.toThrow('未确认');
  expect(
    googleModels(
      'Fetching...\ngemini-a-high\tGemini A (High)\ngemini-a-low\tGemini A (Low)\nclaude-other\tOther',
    ),
  ).toEqual([{ id: 'gemini-a', name: 'Gemini A', efforts: ['low', 'high'] }]);
});

import { mkdtempSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
it('Codex turn/start 携带真实档位、原生技能输入和单一工作目录；不接受沙箱降级', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-policy-')),
    cwd = join(dir, 'project');
  mkdirSync(cwd);
  const chosen = {
    model: 'gpt-a',
    effort: 'high',
    serviceTier: null,
    baseline: { model: 'gpt-a' },
    nativeSkill: { type: 'skill', name: 'verify', path: '/owned/skill/SKILL.md' },
  };
  const wire = codexTurnParams('thread', 'prompt', chosen, cwd, true);
  expect(wire).toMatchObject({
    model: 'gpt-a',
    effort: 'high',
    permissions: ':workspace',
    runtimeWorkspaceRoots: [cwd],
    input: [{ type: 'text', text: 'prompt' }, chosen.nativeSkill],
  });
  const policy = {
    cwd,
    runtimeWorkspaceRoots: [cwd],
    activePermissionProfile: { id: ':workspace' },
    sandbox: { type: 'workspaceWrite', networkAccess: false, writableRoots: [] },
  };
  expect(() => verifyWorkspacePolicy(cwd, policy)).not.toThrow();
  expect(() => verifyWorkspacePolicy(cwd, { ...policy, sandbox: { type: 'readOnly' } })).toThrow();
  expect(() => verifyWorkspacePolicy(cwd, { ...policy, runtimeWorkspaceRoots: [dir] })).toThrow();
});
