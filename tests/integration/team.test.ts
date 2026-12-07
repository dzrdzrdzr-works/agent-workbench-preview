import { expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
it('团队引用、职责版本、独立子任务及预览回滚', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-team-'));
  const s = new Store(dir),
    w = new Workbench(s);
  try {
    const role = w.command('publish', {
      kind: 'responsibility',
      body: { name: '核算', goal: '保留原始单位' },
    });
    const sub = w.command('publish', {
      kind: 'team',
      body: { name: '核算组', members: [{ key: 'A', responsibilityId: role.id }] },
    });
    const parent = w.command('publish', {
      kind: 'team',
      body: {
        name: '方案组',
        members: [
          { key: 'research', teamId: sub.id },
          { key: 'B', needs: ['research'] },
        ],
      },
    });
    expect(() =>
      w.command('publish', {
        ...sub,
        kind: 'team',
        body: { name: '环', members: [{ key: 'P', teamId: parent.id }] },
      }),
    ).toThrow();
    const data = { title: '两次独立运行', teamId: parent.id };
    expect(w.preview(data).nodes).toHaveLength(3);
    expect(s.all('SELECT * FROM runs')).toHaveLength(0);
    const first = s.tx(() => w.create(data));
    w.command('publish', {
      ...role,
      kind: 'responsibility',
      body: { name: '核算', goal: '使用新版规则' },
    });
    const second = s.tx(() => w.create(data));
    const goal = (r: string) =>
      JSON.parse(
        s.need("SELECT spec FROM runs WHERE root=? AND json_extract(spec,'$.key')='A'", r).spec,
      );
    expect(goal(first.id).responsibilityVersion).toBe(1);
    expect(goal(second.id).responsibilityVersion).toBe(2);
    expect(s.all('SELECT distinct id FROM sessions')).toHaveLength(4);
  } finally {
    await w.close();
    s.close();
  }
  const reopened = new Store(dir);
  expect(reopened.all('SELECT * FROM definitions')).toHaveLength(4);
  reopened.close();
});
