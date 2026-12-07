import { it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { Rpc } from '../../packages/adapters/rpc.ts';

it('等待人工审批暂停模型请求计时，嵌套等待不提前恢复，取消协议仍可超时', async () => {
  vi.useFakeTimers();
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  const rpc = new Rpc(child as unknown as ChildProcessWithoutNullStreams);
  try {
    const resumeFirst = rpc.holdRequests(['session/prompt']);
    const pending = rpc.request('session/prompt', {}, 100), id = rpc.serial;
    const settled = vi.fn(); void pending.then(settled);
    const resumeSecond = rpc.holdRequests(['session/prompt']);
    await vi.advanceTimersByTimeAsync(1000); expect(settled).not.toHaveBeenCalled();
    resumeFirst(); await vi.advanceTimersByTimeAsync(1000); expect(settled).not.toHaveBeenCalled();
    const interrupt = rpc.request('turn/interrupt', {}, 50).catch(e => e.message);
    await vi.advanceTimersByTimeAsync(60); expect(await interrupt).toContain('turn/interrupt');
    resumeSecond(); resumeSecond();
    await vi.advanceTimersByTimeAsync(90); expect(settled).not.toHaveBeenCalled();
    child.stdout.write(JSON.stringify({ id, result: 'completed' }) + '\n');
    expect(await pending).toBe('completed');
    await vi.advanceTimersByTimeAsync(100); expect(settled).toHaveBeenCalledOnce();
  } finally { rpc.fail('fixture finished'); vi.useRealTimers(); }
});
