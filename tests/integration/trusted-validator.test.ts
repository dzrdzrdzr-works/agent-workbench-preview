import { it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { registerValidator } from '../../packages/tools/registry.ts';
it('可信项目程序按冻结摘要运行，程序升级保留原任务和实际退出码', async () => {
  const s = new Store(mkdtempSync(join(tmpdir(), 'aw-trusted-'))),
    w = new Workbench(s);
  try {
    const program = join(s.dir, 'check.mjs');
    writeFileSync(
      program,
      "import fs from 'node:fs';const v=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));process.exit(v.units===7?0:2);",
    );
    const v1 = registerValidator(s, 'units', program);
    const root = s.tx(() =>
      w.create({ title: '验收', members: [{ key: 'A', validator: 'local:units' }] }),
    ).id;
    const r = s.need('SELECT * FROM runs WHERE parent=?', root),
      spec = JSON.parse(r.spec),
      parent = s.need('SELECT id FROM events WHERE run=?', r.id).id;
    expect(spec.validatorHash).toBe(v1.hash);
    writeFileSync(program, 'process.exit(9);');
    const v2 = registerValidator(s, 'units', program);
    expect(v2.version).toBe(2);
    const submit = (units: number) =>
      w.artifacts.publish(
        { root, run: r.id, generation: 1 },
        null as unknown as string,
        '交付结果',
        { summary: 'value', units },
        parent,
        true,
      );
    expect(submit(0).status).toBe('rejected');
    expect(submit(7).status).toBe('accepted');
    expect(
      s
        .all("SELECT details FROM validations WHERE check_type='protected-script'")
        .map((x) => JSON.parse(x.details).exitCode),
    ).toEqual([2, 0]);
    const next = s.tx(() =>
      w.create({ title: '新任务', members: [{ key: 'A', validator: 'local:units' }] }),
    ).id;
    expect(JSON.parse(s.need('SELECT spec FROM runs WHERE parent=?', next).spec).validatorHash).toBe(
      v2.hash,
    );
  } finally {
    await w.close();
    s.close();
  }
});
