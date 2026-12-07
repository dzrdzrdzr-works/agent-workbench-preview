import { it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkModule, baselineHash } from '../../packages/tools/validation.ts';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { review } from '../../packages/tools/review.ts';
it('实际退出码，删除、替换基线与自报通过均无效', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-validator-'));
  const valid = { files: { 'sum.mjs': 'export function sum(a,b){return a+b;}' } };
  expect(checkModule(dir, valid, baselineHash).exitCode).toBe(0);
  expect(
    checkModule(dir, { files: { 'sum.mjs': 'export function sum(a,b){return a-b;}' } }, baselineHash)
      .exitCode,
  ).toBe(1);
  for (const forged of [
    { files: {} },
    { files: { ...valid.files, 'baseline.test.mjs': 'true' } },
    { passed: true },
  ])
    expect(checkModule(dir, forged, baselineHash).verified).toBe(false);
  expect(checkModule(dir, valid, 'changed').verified).toBe(false);
});
it('批准精确版本，作者不能替代独立复核', async () => {
  const s = new Store(mkdtempSync(join(tmpdir(), 'aw-approval-'))),
    w = new Workbench(s);
  try {
    const r = s.tx(() =>
      w.create({ title: '批准', members: [{ key: 'A', reviewer: 'B', approval: true }, { key: 'B' }] }),
    );
    const a = s.need("SELECT * FROM runs WHERE parent=? AND name='A'", r.id);
    const b = s.need("SELECT * FROM runs WHERE parent=? AND name='B'", r.id);
    const ctx = { run: a.id, root: r.id, generation: 1 },
      parent = s.need('SELECT id FROM events WHERE run=?', a.id).id;
    const art = (value: any) =>
      s.tx(() => w.artifacts.publish(ctx, null as unknown as string, '交付结果', value, parent, true));
    expect(art({ wrong: true }).status).toBe('rejected');
    expect(art({ summary: 'v', attachments: ['missing'] }).status).toBe('rejected');
    const old = art({ summary: 'v1' }),
      v = art({ summary: 'v2' });
    expect(() => review(s, old.artifactId, old.hash, true, null, 'ok')).toThrow();
    expect(() => review(s, v.artifactId, v.hash, true, a, 'self')).toThrow();
    expect(review(s, v.artifactId, v.hash, true, null, 'owner').status).toBe('approval');
    expect(review(s, v.artifactId, v.hash, true, b, 'checked').status).toBe('accepted');
  } finally {
    await w.close();
    s.close();
  }
});
