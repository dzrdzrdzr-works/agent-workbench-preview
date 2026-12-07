import { statSync, realpathSync, existsSync, readdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, resolve, relative, sep, parse, join } from 'node:path';
import { homedir } from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  Project,
  ProjectChoice,
  ProjectBinding,
  TaskWorkspace,
  WorkspaceChoice,
  Worktree,
  FolderEntry,
} from '../contracts/projects.ts';
import { workspaceModes } from '../contracts/projects.ts';
import { Store, id, now, requireThat, type Row } from '../storage/store.ts';

const exec = promisify(execFile);
const gitOptions = {
  windowsHide: true,
  timeout: 2500,
  maxBuffer: 1024 * 1024,
  env: Object.fromEntries(
    Object.entries({ ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }).filter(
      ([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|CONFIG_COUNT|CONFIG_PARAMETERS)$/i.test(k),
    ),
  ),
};
const noHooks = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
];
export function contained(root: string, path: string) {
  const rel = relative(root, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}
function normalize(path: string) {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}
export function existingDirectory(value: unknown) {
  requireThat(
    typeof value === 'string' &&
      isAbsolute(value) &&
      statSync(value, { throwIfNoEntry: false })?.isDirectory(),
    'INVALID_PATH',
    '选择一个已存在的本地绝对目录',
  );
  return realpathSync.native(value);
}
export function projectDirectory(value: unknown, storeDir: string) {
  const dir = existingDirectory(value),
    data = realpathSync.native(resolve(storeDir));
  requireThat(
    dir !== parse(dir).root &&
      !/^\\\\/.test(dir) &&
      !dir.split(/[\\/]/).some((x) => x.toLowerCase() === '.git') &&
      !contained(dir, data) &&
      !contained(data, dir),
    'INVALID_PATH',
    '请选择与工作台数据目录分开的本地项目',
  );
  return dir;
}
export class Projects {
  private readonly store: Store;
  constructor(store: Store) {
    this.store = store;
  }
  list(): Project[] {
    return this.store.all('SELECT * FROM projects ORDER BY archived,updated DESC,name').map(toProject);
  }
  get(key: string) {
    return toProject(this.store.need('SELECT * FROM projects WHERE id=?', key));
  }
  save(args: Row) {
    const directory = projectDirectory(args.directory, this.store.dir),
      pathKey = normalize(directory);
    const old = args.id ? this.get(args.id) : undefined;
    if (old) requireThat(old.revision === args.revision, 'STALE_VERSION', '项目已变更，请刷新后再保存');
    const duplicate = this.store.one(
      'SELECT id FROM projects WHERE path_key=? AND id<>?',
      pathKey,
      old?.id ?? '',
    );
    requireThat(!duplicate, 'PROJECT_EXISTS', '这个目录已登记，可在项目库直接选择');
    requireThat(
      args.name === undefined || (typeof args.name === 'string' && args.name.trim().length <= 120),
      'INVALID',
      '项目名称最多 120 字符',
    );
    const project: Project = {
      id: old?.id ?? id(),
      name: args.name?.trim() || basename(directory),
      directory,
      revision: (old?.revision ?? 0) + 1,
      archived: old?.archived ?? false,
      updated: now(),
    };
    this.store.exec(
      'INSERT INTO projects(id,name,directory,path_key,revision,archived,updated) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,directory=excluded.directory,path_key=excluded.path_key,revision=excluded.revision,updated=excluded.updated',
      project.id,
      project.name,
      project.directory,
      pathKey,
      project.revision,
      project.archived ? 1 : 0,
      project.updated,
    );
    this.store.event(
      'project.saved',
      {},
      { id: project.id, revision: project.revision, name: project.name },
    );
    return project;
  }
  archive(args: Row) {
    const prev = this.get(args.id);
    requireThat(prev.revision === args.revision, 'STALE_VERSION', '项目已变更，请刷新后再保存');
    requireThat(typeof args.archived === 'boolean', 'INVALID', '项目归档状态无效');
    this.store.exec(
      'UPDATE projects SET archived=?,revision=revision+1,updated=? WHERE id=?',
      args.archived ? 1 : 0,
      now(),
      prev.id,
    );
    this.store.event('project.archived', {}, { id: prev.id, archived: args.archived });
    return this.get(prev.id);
  }
  bind(choice: ProjectChoice): ProjectBinding {
    requireThat(
      choice && typeof choice === 'object' && typeof choice.projectId === 'string',
      'INVALID_PROJECT',
      '请选择已登记项目',
    );
    const project = this.get(choice.projectId);
    requireThat(!project.archived, 'PROJECT_ARCHIVED', '项目已归档，请在项目库恢复或另选');
    requireThat(
      choice.revision === undefined || choice.revision === project.revision,
      'STALE_VERSION',
      '项目目录已更新，请重新选择',
    );
    const root = projectDirectory(project.directory, this.store.dir);
    requireThat(
      relative(root, project.directory) === '',
      'WORKSPACE_MOVED',
      '项目目录指向已变更，请在项目库重新登记',
    );
    const worktree = choice.worktree ? projectDirectory(choice.worktree, this.store.dir) : root;
    if (relative(root, worktree) !== '') {
      const entries = readWorktrees(root);
      requireThat(
        entries.some((x) => x.available && relative(x.directory, worktree) === ''),
        'PROJECT_WORKTREE',
        '这个目录不是项目当前登记的 Git 工作树',
      );
    }
    const subdirectory = choice.subdirectory ?? '';
    requireThat(
      typeof subdirectory === 'string' &&
        subdirectory.length <= 1024 &&
        !isAbsolute(subdirectory) &&
        !subdirectory.split(/[\\/]/).some((x) => x === '..' || x.toLowerCase() === '.git'),
      'INVALID_PATH',
      '工作子目录必须位于所选工作树内',
    );
    const directory = projectDirectory(resolve(worktree, subdirectory), this.store.dir);
    requireThat(contained(worktree, directory), 'INVALID_PATH', '工作子目录通过链接指向工作树外');
    return {
      id: project.id,
      revision: project.revision,
      name: project.name,
      root,
      worktree,
      subdirectory: relative(worktree, directory),
      directory,
    };
  }
  workspace(
    provider: string,
    value: unknown,
    inherited?: ProjectBinding,
    legacyWrite = false,
  ): TaskWorkspace {
    if (value === undefined && legacyWrite && inherited) return { mode: 'write', binding: inherited };
    const choice = (value ?? { mode: 'isolated' }) as WorkspaceChoice;
    requireThat(choice && workspaceModes.includes(choice.mode), 'INVALID_PROJECT', '工作目录方式无效');
    requireThat(
      (choice.mode !== 'read' && choice.mode !== 'write') || provider === 'codex',
      'UNSUPPORTED',
      '此执行器的宿主读取和写入边界由原生配置决定',
    );
    requireThat(
      choice.mode !== 'native' || provider !== 'codex',
      'UNSUPPORTED',
      'Codex 项目目录需选择只读或工作区写入',
    );
    if (choice.permissionProfile !== undefined)
      requireThat(
        provider === 'codex' &&
          ['read', 'write'].includes(choice.mode) &&
          typeof choice.permissionProfile === 'string' &&
          /^[\p{L}\p{N}_.:-]{1,96}$/u.test(choice.permissionProfile),
        'UNSUPPORTED',
        '原生权限配置只能用于 Codex 项目目录',
      );
    if (choice.mode === 'isolated') {
      requireThat(
        !choice.project && !choice.extraProjects?.length,
        'INVALID_PROJECT',
        '独立目录不接收项目绑定',
      );
      return { mode: 'isolated' };
    }
    const binding = choice.project ? this.bind(choice.project) : inherited;
    requireThat(binding, 'PROJECT_REQUIRED', '先选任务项目，或给这个成员单独指定项目');
    const extra = choice.extraProjects ?? [];
    requireThat(
      Array.isArray(extra) && extra.length <= 8 && (!extra.length || choice.mode === 'native'),
      'UNSUPPORTED',
      '额外目录仅用于声明支持的 ACP 原生会话',
    );
    const additional: ProjectBinding[] = [];
    for (const x of extra) {
      const bound = this.bind(x);
      if (
        relative(binding.directory, bound.directory) !== '' &&
        !additional.some((a) => relative(a.directory, bound.directory) === '')
      )
        additional.push(bound);
    }
    return {
      mode: choice.mode,
      binding,
      permissionProfile: choice.permissionProfile,
      ...(additional.length ? { additional } : {}),
    };
  }
  async inspect(projectId: string) {
    const project = this.get(projectId);
    try {
      const directory = existingDirectory(project.directory);
      if (relative(project.directory, directory) !== '')
        return { project, available: false, worktrees: [], checked: now() };
      const worktrees = await gitWorktrees(directory);
      return { project, available: true, worktrees, checked: now() };
    } catch {
      return { project, available: false, worktrees: [], checked: now() };
    }
  }
}

function toProject(r: Row): Project {
  return {
    id: r.id,
    name: r.name,
    directory: r.directory,
    revision: r.revision,
    archived: !!r.archived,
    updated: r.updated,
  };
}
function formatWorktrees(raw: string): Worktree[] {
  const rows: Worktree[] = [];
  let current: Worktree | undefined;
  for (const line of raw.split('\0')) {
    if (line.startsWith('worktree ')) {
      const disk = line.slice(9);
      current = { directory: disk, branch: null, head: null, available: false };
      try {
        current.directory = existingDirectory(disk);
        current.available = true;
      } catch {
        /* Worktree may have been removed. */
      }
      rows.push(current);
    } else if (current && line.startsWith('HEAD ')) current.head = line.slice(5);
    else if (current && line.startsWith('branch '))
      current.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (current && line.startsWith('prunable')) current.available = false;
  }
  return rows;
}
function readWorktrees(cwd: string) {
  try {
    return formatWorktrees(
      execFileSync('git', [...noHooks, '-C', cwd, 'worktree', 'list', '--porcelain', '-z'], {
        ...gitOptions,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return [];
  }
}
async function gitWorktrees(cwd: string) {
  try {
    const { stdout } = await exec(
      'git',
      [...noHooks, '-C', cwd, 'worktree', 'list', '--porcelain', '-z'],
      gitOptions,
    );
    return formatWorktrees(stdout);
  } catch {
    return [];
  }
}
export function ensureBoundDirectory(workspace: TaskWorkspace | undefined, cwd: string, data: string) {
  if (!workspace?.binding) return;
  const { binding } = workspace;
  const current = projectDirectory(cwd, data),
    tree = projectDirectory(binding.worktree, data);
  requireThat(
    relative(tree, binding.worktree) === '' &&
      relative(current, binding.directory) === '' &&
      relative(current, cwd) === '' &&
      contained(tree, current),
    'WORKSPACE_MOVED',
    '项目目录已移除、移动或更换链接，请重新选择目录',
  );
  for (const extra of workspace.additional ?? [])
    ensureBoundDirectory({ mode: 'native', binding: extra }, extra.directory, data);
}
export function browseFolders(value: unknown, scope?: string) {
  const directory = existingDirectory(value || scope || homedir());
  if (scope)
    requireThat(contained(existingDirectory(scope), directory), 'INVALID_PATH', '目录超出所选项目');
  const items: FolderEntry[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    items.push({ directory: join(directory, entry.name), name: entry.name });
  }
  items.sort((a, b) => a.name.localeCompare(b.name));
  const parent = dirname(directory);
  return {
    directory,
    home: homedir(),
    parent: parent !== directory && (!scope || contained(resolve(scope), parent)) ? parent : null,
    items: items.slice(0, 256),
    more: items.length > 256,
  };
}
export function projectRoots() {
  if (process.platform !== 'win32') return [parse(homedir()).root];
  const roots = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i) + ':' + sep);
  return roots.filter((p) => existsSync(p));
}
