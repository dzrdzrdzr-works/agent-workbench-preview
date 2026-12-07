import { it, expect } from 'vitest';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
it('实际注入 manifest、每会话目录及显式授权字段', async () => {
  const s = new Store(mkdtempSync(join(tmpdir(), 'aw-share-')));
  const seen: any[] = [];
  const w = new Workbench(s, async (spec) => {
    const m = JSON.parse(spec.prompt.split('\n').at(-1)!);
    seen.push({ m, cwd: spec.cwd, files: readdirSync(spec.cwd) });
    spec.session(m.member, 'test');
    spec.dispatch();
    spec.accepted('turn-' + seen.length);
    return { text: 'observed' };
  });
  try {
    const r = s.tx(() =>
      w.create({
        title: '隔离',
        inputs: { privateNote: 'ONLY-A-6802', field: 'public-value' },
        members: [{ key: 'A', inputKeys: ['privateNote', 'field'] }, { key: 'B' }],
      }),
    );
    s.tx(() => w.launch(r.id));
    w.tick();
    await Promise.all([...w.running.values()].map((h) => h.done));
    const a = s.need("SELECT * FROM runs WHERE parent=? AND name='A'", r.id),
      b = s.need("SELECT * FROM runs WHERE parent=? AND name='B'", r.id);
    expect(seen.find((x) => x.m.member === 'A').m.inputs.privateNote).toBe('ONLY-A-6802');
    const bInput = seen.find((x) => x.m.member === 'B');
    expect(JSON.stringify(bInput.m)).not.toContain('ONLY-A-6802');
    expect(bInput.files).toEqual([]);
    expect(new Set(seen.map((x) => x.cwd)).size).toBe(2);
    s.tx(() => w.command('share', { from: a.id, to: b.id, keys: ['field'] }));
    w.tick();
    await Promise.all([...w.running.values()].map((h) => h.done));
    expect(JSON.parse(seen.at(-1).m.message.body)).toEqual({ field: 'public-value' });
    expect(JSON.stringify(seen.at(-1).m)).not.toContain('ONLY-A-6802');
  } finally {
    await w.close();
    s.close();
  }
});
