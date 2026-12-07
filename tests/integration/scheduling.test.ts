import { it, expect } from 'vitest';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
it('五类启动和协作策略的队列由后端决定', async () => {
  const s = new Store(mkdtempSync(join(tmpdir(), 'aw-start-'))),
    w = new Workbench(s);
  try {
    const create = (trigger: string, extra = {}) =>
      s.tx(() => w.create({ title: trigger, trigger, members: [{ key: 'A' }, { key: 'B' }], ...extra }))
        .id;
    const manual = create('manual');
    w.onTick();
    expect(s.all('SELECT * FROM outbox')).toHaveLength(0);
    const msg = create('message', { strategy: 'sequence' });
    s.tx(() => w.command('message', { id: msg, body: '工作到达' }));
    expect(s.all('SELECT * FROM outbox')).toHaveLength(1);
    const timed = create('time', { due: Date.now() + 100000, zone: 'Asia/Singapore' });
    w.onTick();
    expect(s.need('SELECT status FROM runs WHERE id=?', timed).status).toBe('waiting_trigger');
    s.exec('UPDATE schedules SET due=0 WHERE run=?', timed);
    w.onTick();
    w.onTick();
    expect(s.all('SELECT * FROM messages WHERE root=?', timed)).toHaveLength(2);
    const dep = create('dependency', { afterRun: manual });
    w.onTick();
    expect(s.need('SELECT status FROM runs WHERE id=?', dep).status).toBe('waiting_dependency');
    const coord = create('task', { strategy: 'coordinator' });
    expect(s.all('SELECT * FROM messages WHERE root=?', coord)).toHaveLength(1);
    const review = create('task', { strategy: 'review' });
    expect(s.all('SELECT * FROM messages WHERE root=?', review)).toHaveLength(1);
    const pv = w.preview({ title: '规则', strategy: 'sequence', members: [{ key: 'A' }, { key: 'B' }] });
    expect(pv.nodes[1].reason).toContain('等待');
  } finally {
    await w.close();
    s.close();
  }
});
