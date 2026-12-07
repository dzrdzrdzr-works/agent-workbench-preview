import { expect, it, vi } from 'vitest';
import type { Rpc } from '../../packages/adapters/rpc.ts';
import { selectAcpModel, permittedModel } from '../../packages/adapters/acp.ts';
import { cliEnv } from '../../packages/adapters/process.ts';
it('不把自动模型或被排除的模型当做实际选择', async () => {
  const call = vi.fn();
  for (const model of ['auto', 'copilot/auto', 'anthropic/claude-sonnet', 'default'])
    expect(permittedModel(model)).toBe(false);
  await expect(
    selectAcpModel({ request: call } as unknown as Rpc, 'copilot', 's', {
      models: { currentModelId: 'auto' },
    }),
  ).rejects.toThrow();
  await expect(
    selectAcpModel({ request: call } as unknown as Rpc, 'kimi', 's', {
      configOptions: [
        {
          id: 'model',
          type: 'select',
          currentValue: 'opaque',
          options: [{ value: 'opaque', name: 'Claude' }],
        },
      ],
    }),
  ).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
});
it('新执行器只继承自身允许使用的认证环境变量', () => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'synthetic-dsh');
  vi.stubEnv('COPILOT_GITHUB_TOKEN', 'synthetic-copilot');
  vi.stubEnv('DASHSCOPE_API_KEY', 'synthetic-qwen');
  try {
    expect(cliEnv('dsh').DEEPSEEK_API_KEY).toBe('synthetic-dsh');
    expect(cliEnv('kimi').DEEPSEEK_API_KEY).toBeUndefined();
    expect(cliEnv('opencode').COPILOT_GITHUB_TOKEN).toBeUndefined();
    expect(cliEnv('qwen').DASHSCOPE_API_KEY).toBe('synthetic-qwen');
    expect(cliEnv('copilot').DASHSCOPE_API_KEY).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('旧协议切换模型后保留目录并读回当前模型', async () => {
  const models = {
    currentModelId: 'model-a',
    availableModels: ['model-a', 'model-b'].map((modelId) => ({ modelId })),
  };
  const request = vi.fn(async () => ({}));
  const rpc = { request } as unknown as Rpc;
  const updated = vi.fn();
  await selectAcpModel(rpc, 'copilot', 'session', { models }, 'model-b', updated);
  expect(request).toHaveBeenCalledWith('session/set_model', {
    sessionId: 'session',
    modelId: 'model-b',
  });
  expect(updated).toHaveBeenCalledWith({ models: { ...models, currentModelId: 'model-b' } });
  request.mockResolvedValueOnce({ models });
  await expect(selectAcpModel(rpc, 'copilot', 'session', { models }, 'model-b')).rejects.toThrow(
    '执行器返回的模型与所选模型不一致',
  );
});
