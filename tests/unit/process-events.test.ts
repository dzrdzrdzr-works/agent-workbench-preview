import { it, expect } from 'vitest';
import { NativeProcessEvents } from '../../packages/adapters/process-events.ts';
import { redactProcessData } from '../../packages/contracts/process.ts';
it('原生命令生命周期按实际 ID 关联，凭据跨增量边界不泄露，隐藏推理不记录', () => {
  const events: any[] = [], secret = 'fixture-private-credential-12345';
  const trace = new NativeProcessEvents((type, body) => events.push({ type, body }), [secret]);
  trace.codex('item/started', { item: { id: 'command-1', type: 'commandExecution', command: 'node check.mjs', cwd: '/fixture' } });
  trace.codex('item/commandExecution/outputDelta', { itemId: 'command-1', delta: 'output ' + secret.slice(0, 12) });
  trace.codex('item/commandExecution/outputDelta', { itemId: 'command-1', delta: secret.slice(12) });
  trace.codex('item/completed', { item: { id: 'command-1', type: 'commandExecution', command: 'node check.mjs', aggregatedOutput: 'output ' + secret, exitCode: 0 } });
  trace.codex('item/completed', { item: { id: 'hidden', type: 'reasoning', text: 'must not record hidden reasoning' } });
  expect(events[0].body.phase).toBe('started');
  expect(events.at(-1).body.phase).toBe('completed');
  expect(events.at(-1).body.id).toBe('command-1');
  expect(events.at(-1).body.exitCode).toBe(0);
  expect(JSON.stringify(events)).not.toContain(secret);
  expect(JSON.stringify(events)).not.toContain(secret.slice(0, 12));
  expect(JSON.stringify(events)).not.toContain('hidden reasoning');
});
it('ACP 工具增量不丢失开始字段，执行器未上报的结果不补造', () => {
  const events: any[] = [];
  const trace = new NativeProcessEvents((_type, body) => events.push(body), []);
  trace.acp({ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'read selected file', kind: 'read', status: 'pending', rawInput: { path: 'input.json', api_key: 'fixture-sensitive' } });
  trace.acp({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' });
  expect(events.at(-1)).toMatchObject({ id: 'a', title: 'read selected file', phase: 'completed', input: { api_key: '[凭据字段已隐藏]' } });
  expect(events.at(-1).output).toBeUndefined();
  expect(redactProcessData({ env: { KEY: 'never copy environment' }, tokens: 23 })).toEqual({ env: '[凭据字段已隐藏]', tokens: 23 });
});
