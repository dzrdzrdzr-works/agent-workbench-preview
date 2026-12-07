import { it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
it('外部原生会话沿用所选原始目录，换执行器创建干净会话', async () => {
  const base = mkdtempSync(join(tmpdir(), 'aw-native-workspace-')),
    workspace = join(base, 'original');
  mkdirSync(workspace);
  const s = new Store(join(base, 'workbench')),
    w = new Workbench(s);
  try {
    const args = {
      provider: 'dsh',
      native: 'persisted-native-id',
      model: 'deepseek-official/test',
      goal: '测试',
    };
    expect(() => s.tx(() => w.command('native_session', { ...args, workspace: 'relative' }))).toThrow();
    const root = s.tx(() => w.command('native_session', { ...args, workspace })).id;
    const leaf = s.need('SELECT * FROM runs WHERE parent=?', root),
      original = s.need('SELECT * FROM sessions WHERE run=?', leaf.id);
    expect(original.cwd).toBe(realpathSync.native(workspace));
    expect(JSON.parse(leaf.spec).resumeFrom).toBe(args.native);
    s.tx(() => w.command('replace', { id: leaf.id, provider: 'qwen', artifacts: [] }));
    const next = s.need('SELECT * FROM sessions WHERE run=? AND active=1', leaf.id);
    expect(next.id).not.toBe(original.id);
    expect(next.cwd).not.toBe(original.cwd);
    expect(next.native).toBeNull();
    expect(
      JSON.parse(s.need('SELECT spec FROM runs WHERE id=?', leaf.id).spec).resumeFrom,
    ).toBeUndefined();
    expect(s.all('SELECT * FROM model_turns')).toHaveLength(0);
  } finally {
    await w.close();
    s.close();
  }
});
