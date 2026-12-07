import { it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
it('嵌套预算、重复计数、限跳与返工限额', async () => {
  const s = new Store(mkdtempSync(join(tmpdir(), 'aw-budgets-'))),
    w = new Workbench(s);
  try {
    const sub = w.command('publish', {
      kind: 'team',
      body: { name: 'sub', strategy: 'parallel', members: ['A', 'B', 'C'].map((key) => ({ key })) },
    });
    const team = s.tx(() =>
      w.create({
        title: '父级上限',
        members: [{ key: 'sub', teamId: sub.id }],
        limits: { slots: 2, turns: 2, rework: 1, hops: 1 },
      }),
    ).id;
    s.tx(() => w.launch(team));
    const first = w.queue.claim()!,
      second = w.queue.claim()!;
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(w.queue.claim()).toBeUndefined();
    w.queue.reserve(first.run, 'turns', first.attempt);
    expect(s.need('SELECT turns FROM budgets WHERE run=?', team).turns).toBe(2);
    expect(() => s.tx(() => w.router.send(first.run, 'again', 'message', { hop: 2 }))).toThrow();
    s.tx(() => w.queue.reserve(first.run, 'rework', 'first-rework'));
    expect(() => s.tx(() => w.queue.reserve(first.run, 'rework', 'next-rework'))).toThrow();
    w.queue.release(first.attempt, 'slots');
    expect(w.queue.claim()).toBeUndefined();
    expect(s.need('SELECT turns FROM budgets WHERE run=?', team).turns).toBe(2);
  } finally {
    await w.close();
    s.close();
  }
});
