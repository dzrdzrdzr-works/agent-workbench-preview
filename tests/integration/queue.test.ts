import { it, expect, afterEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { Queue } from '../../packages/orchestrator/queue.ts';
const cleanup: (() => Promise<void>)[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'aw-queue-'));
  const s = new Store(dir);
  const w = new Workbench(s);
  cleanup.push(async () => {
    await w.close();
    s.close();
  });
  return { s, w, dir };
}
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});
it('相同命令得到同一结果，不同载荷重用键遭拒', () => {
  const { s, w } = setup(),
    data = { title: 'one', members: [{ key: 'A' }] },
    act = () => w.create(data);
  expect(s.command('unique-command', 0, data, act)).toEqual(s.command('unique-command', 0, data, act));
  expect(() => s.command('unique-command', 0, { title: 'other' }, act)).toThrow();
  expect(s.revision()).toBe(1);
});
it('双连接不会双领同一会话；持久消息和过期租约可恢复', () => {
  const { s, w, dir } = setup();
  const root = s.tx(() => w.create({ title: 't', members: [{ key: 'A' }] })).id;
  s.tx(() => w.launch(root));
  const m = s.need("SELECT * FROM runs WHERE kind='agent'");
  s.tx(() => w.router.send(m.id, 'additional', 'human'));
  const first = w.queue.claim()!;
  const other = new Store(dir);
  try {
    const queue = new Queue(other);
    expect(queue.claim()).toBeUndefined();
    other.exec('UPDATE outbox SET until_ms=0 WHERE id=?', first.id);
    queue.recover();
    const next = queue.claim()!;
    expect(next.id).toBe(first.id);
    expect(next.fence).toBeGreaterThan(first.fence);
    expect(() => w.queue.check(first)).toThrow();
    expect(other.all('SELECT * FROM message_deliveries')).toHaveLength(2);
    other.exec("UPDATE outbox SET state='dispatching',until_ms=0 WHERE id=?", next.id);
    queue.recover();
    expect(queue.claim()).toBeUndefined();
    expect(other.need('SELECT state FROM outbox WHERE id=?', next.id).state).toBe('unknown');
  } finally {
    other.close();
  }
});
it('父级两个并发槽约束三个叶成员', () => {
  const { s, w } = setup();
  const r = s.tx(() =>
    w.create({ title: 't', limits: { slots: 2 }, members: ['A', 'B', 'C'].map((key) => ({ key })) }),
  ).id;
  s.tx(() => w.launch(r));
  expect(w.queue.claim()).toBeTruthy();
  expect(w.queue.claim()).toBeTruthy();
  expect(w.queue.claim()).toBeUndefined();
  expect(s.need('SELECT slots FROM budgets WHERE run=?', r).slots).toBe(2);
});
