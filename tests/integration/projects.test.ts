import { test, expect } from 'vitest';
import { mkdtempSync, mkdirSync, realpathSync, symlinkSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { ensureGuidedTeam } from '../../packages/domain/guided-team.ts';
import { guidedId } from '../../packages/contracts/calls.ts';
import { browseFolders, ensureBoundDirectory } from '../../packages/domain/projects.ts';

function sandbox() {
  const base = mkdtempSync(join(tmpdir(), 'aw-project-test-')),
    work = join(base, 'project'),
    extra = join(base, 'support');
  mkdirSync(work);
  mkdirSync(extra);
  mkdirSync(join(work, 'src'));
  const store = new Store(join(base, 'db')),
    workbench = new Workbench(store);
  return { base, work, extra, store, workbench };
}
function git(dir: string, ...args: string[]) {
  execFileSync('git', ['-C', dir, ...args], { windowsHide: true, stdio: 'pipe' });
}
test('select real worktree and subdirectory, align each member cwd, preserve existing draft IDs and waiting inputs', async () => {
  const { base, work, extra, store: s, workbench: w } = sandbox();
  try {
    git(work, 'init', '-b', 'fixture-main');
    writeFileSync(join(work, 'src', 'index.txt'), 'fixture');
    git(work, 'add', '.');
    git(
      work,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      'fixture',
    );
    const tree = join(base, 'second-worktree');
    git(work, 'worktree', 'add', '-b', 'fixture-topic', tree);
    const project = s.tx(() => w.projects.save({ name: 'Actual Git folder', directory: work })),
      ref = s.tx(() => w.projects.save({ directory: extra }));
    const details = await w.projects.inspect(project.id);
    expect(details.worktrees.map((t) => t.branch)).toContain('fixture-topic');
    const pick = {
      projectId: project.id,
      revision: project.revision,
      worktree: tree,
      subdirectory: 'src',
    };
    expect(browseFolders(tree, tree).items.map((t) => t.name)).toContain('src');
    ensureGuidedTeam(s);
    const root = s.tx(() => w.create({ title: 'old draft', teamId: guidedId })).id;
    const members = s.all("SELECT * FROM runs WHERE root=? AND kind='agent' ORDER BY rowid", root);
    const [guide, worker] = members;
    const message = s.tx(() => w.command('message', { id: worker.id, body: 'keep this request' }));
    const task = {
      id: root,
      title: 'same draft',
      project: pick,
      members: {
        [guide.id]: {
          workspace: { mode: 'native', project: { projectId: ref.id }, extraProjects: [pick] },
        },
      },
    };
    s.tx(() => w.configureDraft(task));
    const actual = s.all(
      'SELECT ss.cwd,r.id,r.spec FROM sessions ss JOIN runs r ON r.id=ss.run WHERE r.root=? ORDER BY r.rowid',
      root,
    );
    expect(actual.map((r) => r.id)).toEqual(members.map((m) => m.id));
    expect(actual.map((r) => r.cwd)).toEqual([
      realpathSync.native(extra),
      realpathSync.native(join(tree, 'src')),
    ]);
    expect(JSON.parse(actual[0].spec).workspace.additional[0].directory).toBe(
      realpathSync.native(join(tree, 'src')),
    );
    expect(s.need('SELECT body FROM messages WHERE id=?', message.messageId).body).toBe(
      'keep this request',
    );
    expect(s.need('SELECT status FROM runs WHERE id=?', root).status).toBe('draft');
    expect(s.all('SELECT * FROM model_turns')).toHaveLength(0);
    s.tx(() =>
      w.projects.save({ id: project.id, revision: project.revision, name: 'Renamed', directory: work }),
    );
    expect(JSON.parse(s.need('SELECT spec FROM runs WHERE id=?', root).spec).project.name).toBe(
      'Actual Git folder',
    );
    expect(() => w.projects.bind(pick)).toThrow('更新');
  } finally {
    await w.close();
    s.close();
  }
});
test('guard worktree boundaries and replacement links before launch', async () => {
  const { work, extra, store: s, workbench: w } = sandbox();
  try {
    const p = w.projects.save({ directory: work });
    expect(() => w.projects.bind({ projectId: p.id, worktree: extra })).toThrow('Git 工作树');
    expect(() => w.projects.bind({ projectId: p.id, subdirectory: '../support' })).toThrow('工作子目录');
    const link = join(work, 'external');
    symlinkSync(extra, link, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => w.projects.bind({ projectId: p.id, subdirectory: 'external' })).toThrow('工作树外');
    const b = w.projects.bind({ projectId: p.id, subdirectory: 'src' });
    renameSync(b.directory, join(work, 'moved'));
    symlinkSync(extra, b.directory, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => ensureBoundDirectory({ mode: 'write', binding: b }, b.directory, s.dir)).toThrow(
      '移动',
    );
    expect(() =>
      w.projects.workspace('google', { mode: 'write', project: { projectId: p.id } }),
    ).toThrow('原生配置');
  } finally {
    await w.close();
    s.close();
  }
});
