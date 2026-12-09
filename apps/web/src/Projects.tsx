import { FilterBox, ToolMark } from './Interface.tsx';
import { useExecutor } from './ExecutorOptions.tsx';
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Folder, FolderGit2, FolderOpen, ArrowUp, Plus, RefreshCw, Copy } from 'lucide-react';
import { api, type RecordData as R } from './api.ts';
import { tr } from './locale.ts';
import type { CallCatalog } from '../../../packages/contracts/calls.ts';
import type {
  Project,
  ProjectChoice,
  ProjectBinding,
  FolderEntry,
  Worktree,
  WorkspaceChoice,
} from '../../../packages/contracts/projects.ts';

declare global {
  interface Window {
    workbenchDesktop?: {
      chooseDirectory(): Promise<string | null>;
      setAppearance?(dark: boolean): Promise<boolean>;
      setLanguage?(language: 'en' | 'zh-CN'): Promise<boolean>;
      getPanelSizes?(): Promise<Record<string, number>>;
      savePanelSizes?(sizes: Record<string, number>): Promise<boolean>;
    };
  }
}
type Action = (name: string, data: R) => Promise<any>;
type ProjectInfo = { project: Project; available: boolean; checked: string; worktrees: Worktree[] };
type Folders = {
  directory: string;
  home: string;
  parent: string | null;
  roots: string[];
  items: FolderEntry[];
  more: boolean;
};

export function useProjectInfo(projectId?: string) {
  return useQuery<ProjectInfo>({
    queryKey: ['project', projectId],
    queryFn: () => api('projects/' + encodeURIComponent(projectId!)),
    enabled: !!projectId,
    refetchInterval: 12000,
    staleTime: 3000,
  });
}
function FolderBrowser({
  initial,
  scope,
  done,
}: {
  initial?: string;
  scope?: ProjectChoice;
  done: (dir: string) => void;
}) {
  const [directory, setDirectory] = useState(initial ?? ''),
    [typed, setTyped] = useState(initial ?? ''),
    [filter, search] = useState('');
  const list = useQuery<Folders>({
    queryKey: ['folders', directory, scope?.projectId, scope?.worktree],
    retry: false,
    queryFn: () =>
      api(
        'directories?' +
          new URLSearchParams({
            directory,
            ...(scope ? { project: scope.projectId, worktree: scope.worktree ?? '' } : {}),
          }),
      ),
  });
  const nav = (path: string) => {
    setDirectory(path);
    setTyped(path);
    search('');
  };
  return (
    <div className="folder-browser grid">
      <div className="actions">
        <input
          aria-label={tr('浏览目录路径')}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              nav(typed);
            }
          }}
        />
        <button type="button" onClick={() => nav(typed)}>
          {tr('打开目录')}
        </button>
      </div>
      {list.isFetching && <small>{tr('正在读取目录…')}</small>}
      {list.error && <small role="alert">{list.error.message}</small>}
      {list.data && (
        <>
          <div className="actions push">
            <small className="path-text">{list.data.directory}</small>
            <button type="button" className="primary" onClick={() => done(list.data!.directory)}>
              {tr('选择当前目录')}
            </button>
          </div>
          <div className="actions">
            {list.data.parent && (
              <button type="button" onClick={() => nav(list.data!.parent!)}>
                <ArrowUp size={15} />
                {tr('上一级')}
              </button>
            )}
            {!scope && (
              <button type="button" onClick={() => nav(list.data!.home)}>
                {tr('主目录')}
              </button>
            )}
            {list.data.roots.map((root) => (
              <button type="button" key={root} onClick={() => nav(root)}>
                {root}
              </button>
            ))}
          </div>
          <input
            aria-label={tr('筛选文件夹')}
            placeholder={tr('筛选文件夹')}
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
          <ul className="directory-list">
            {list.data.items
              .filter((x) => x.name.toLowerCase().includes(filter.toLowerCase()))
              .map((x) => (
                <li key={x.directory}>
                  <button type="button" onClick={() => nav(x.directory)}>
                    <Folder size={15} />
                    {x.name}
                  </button>
                </li>
              ))}
          </ul>
          {list.data.more && <small>{tr('当前目录项较多，可直接填写路径。')}</small>}
        </>
      )}
    </div>
  );
}

export function ProjectEditor({
  act,
  project,
  done,
}: {
  act: Action;
  project?: Project;
  done: (item: Project) => void;
}) {
  const [name, setName] = useState(project?.name ?? ''),
    [directory, setDirectory] = useState(project?.directory ?? ''),
    [browser, browse] = useState(false),
    [saving, setSaving] = useState(false),
    [pickerError, setPickerError] = useState('');
  async function pick() {
    if (!window.workbenchDesktop) {
      browse(true);
      return;
    }
    try {
      const path = await window.workbenchDesktop.chooseDirectory();
      if (path) {
        setDirectory(path);
        browse(false);
      }
    } catch (e) {
      setPickerError((e as Error).message);
      browse(true);
    }
  }
  async function save() {
    setSaving(true);
    try {
      const p = await act('project_save', {
        id: project?.id,
        revision: project?.revision,
        name,
        directory,
      });
      if (p?.project) done(p.project);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="project-editor grid">
      <label>
        {tr('项目名称')}
        <input
          value={name}
          placeholder={tr('留空使用文件夹名')}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label>
        {tr('项目目录')}
        <input
          value={directory}
          placeholder={tr('本地项目的绝对路径')}
          onChange={(e) => setDirectory(e.target.value)}
        />
      </label>
      <div className="actions">
        <button type="button" onClick={pick}>
          <FolderOpen size={16} />
          {tr('选择文件夹')}
        </button>
        <button type="button" onClick={() => browse(!browser)}>
          {browser ? tr('收起目录浏览器') : tr('浏览本机目录')}
        </button>
        <button type="button" className="primary" disabled={saving || !directory.trim()} data-disabled-reason={tr(saving ? '正在保存，请稍候。' : '请先选择项目目录。')} onClick={save}>
          {tr('保存项目')}
        </button>
      </div>
      {pickerError && <small role="alert">{pickerError}</small>}
      {browser && (
        <FolderBrowser
          initial={directory}
          done={(p) => {
            setDirectory(p);
            browse(false);
          }}
        />
      )}
    </div>
  );
}

function fromBinding(b: ProjectBinding): ProjectChoice {
  return {
    projectId: b.id,
    revision: b.revision,
    ...(b.worktree !== b.root ? { worktree: b.worktree } : {}),
    subdirectory: b.subdirectory,
  };
}
export function currentChoice(run?: R): ProjectChoice | null {
  return run?.spec.projectChoice ?? (run?.spec.project ? fromBinding(run.spec.project) : null);
}
export function projectDirectoryFor(projects: Project[], choice: ProjectChoice | null | undefined) {
  const project = projects.find((x) => x.id === choice?.projectId);
  const base = choice?.worktree ?? project?.directory;
  if (!base) return undefined;
  const segment = choice?.subdirectory?.trim();
  return segment ? base.replace(/[\\/]$/, '') + (base.includes('\\') ? '\\' : '/') + segment : base;
}

export function memberDirectory(
  projects: Project[],
  choice: WorkspaceChoice | undefined,
  project: ProjectChoice | null,
  legacyWrite = false,
) {
  if (choice?.mode === 'isolated' || (!choice && !legacyWrite)) return undefined;
  return projectDirectoryFor(projects, choice?.project ?? project);
}

export function ProjectSelector({
  projects,
  value,
  set,
  act,
  label = '选择项目',
  none = '独立任务目录',
  subdirectories = true,
}: {
  projects: Project[];
  value: ProjectChoice | null;
  set: (v: ProjectChoice | null) => void;
  act?: Action;
  label?: string;
  none?: string;
  subdirectories?: boolean;
}) {
  const [additional, add] = useState(false),
    [browse, show] = useState(false);
  const picked = projects.find((p) => p.id === value?.projectId);
  const info = useProjectInfo(value?.projectId);
  const choices = projects.filter((p) => !p.archived || p.id === value?.projectId);
  const directory = value?.worktree ?? picked?.directory;
  const update = (v: Partial<ProjectChoice>) => {
    if (value) set({ ...value, ...v });
  };
  return (
    <section className="project-picker grid">
      <div className="actions align-end">
        <label className="grow">
          {tr(label)}
          <select
            aria-label={tr(label)}
            value={value?.projectId ?? ''}
            onChange={(e) => {
              const p = projects.find((x) => x.id === e.target.value);
              set(p ? { projectId: p.id, revision: p.revision } : null);
              show(false);
            }}
          >
            <option value="">{tr(none)}</option>
            {choices.map((p) => (
              <option key={p.id} value={p.id} disabled={p.archived}>
                {p.name}
                {p.archived ? ' · ' + tr('已归档') : ''}
              </option>
            ))}
            {value && !picked && (
              <option value={value.projectId} disabled>
                {tr('项目不可用')}
              </option>
            )}
          </select>
        </label>
        {act && (
          <button type="button" onClick={() => add(!additional)}>
            <Plus size={15} />
            {tr('添加本地项目')}
          </button>
        )}
      </div>
      {additional && act && (
        <ProjectEditor
          act={act}
          done={(p) => {
            set({ projectId: p.id, revision: p.revision });
            add(false);
          }}
        />
      )}
      {picked && value && (
        <>
          <small className="path-text">{directory}</small>
          {info.data?.available === false && <small role="alert">{tr('磁盘目录已不可用')}</small>}
          {picked.revision !== value.revision && value.revision !== undefined && (
            <button
              type="button"
              onClick={() => set({ projectId: picked.id, revision: picked.revision })}
            >
              {tr('使用项目最新目录')}
            </button>
          )}
          {info.data?.worktrees.length ? (
            <label>
              {tr('Git 工作树')}
              <select
                value={value.worktree ?? ''}
                onChange={(e) => {
                  update({ worktree: e.target.value || undefined, subdirectory: '' });
                  show(false);
                }}
              >
                <option value="">{tr('登记的项目目录')}</option>
                {info.data.worktrees
                  .filter((x) => x.directory !== picked.directory)
                  .map((t) => (
                    <option key={t.directory} value={t.directory} disabled={!t.available}>
                      {t.branch ?? (t.head?.slice(0, 8) || tr('分离的 HEAD'))} · {t.directory}
                      {!t.available && ' · ' + tr('目录不可用')}
                    </option>
                  ))}
              </select>
            </label>
          ) : null}
          {subdirectories && (
            <div className="actions align-end">
              <label className="grow">
                {tr('工作子目录')}
                <input
                  value={value.subdirectory ?? ''}
                  placeholder={tr('留空使用工作树根目录')}
                  onChange={(e) => update({ subdirectory: e.target.value })}
                />
              </label>
              <button type="button" onClick={() => show(!browse)}>
                {tr('选择子目录')}
              </button>
            </div>
          )}
          {browse && directory && (
            <FolderBrowser
              initial={directory}
              scope={value}
              done={(target) => {
                update({ subdirectory: target.slice(directory.length).replace(/^[\\/]+/, '') });
                show(false);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

export function MemberWorkspace({
  provider,
  value,
  set,
  projects,
  taskProject,
  legacyWrite,
  act,
  nativeWorkspaceSupported = true,
}: {
  provider: string;
  value?: WorkspaceChoice;
  set: (x: WorkspaceChoice | undefined) => void;
  projects: Project[];
  taskProject?: ProjectChoice | null;
  legacyWrite?: boolean;
  act?: Action;
  nativeWorkspaceSupported?: boolean;
}) {
  const mode = value?.mode ?? '';
  const native = useExecutor(provider, mode === 'native'),
    more = native.data?.evidence?.features.some(
      (f: R) => f.id === 'additionalDirectories' && ['ready', 'declared'].includes(f.state),
    );
  const [extra, showExtra] = useState(false);
  const [custom, customize] = useState(!!value?.project);
  const connected = mode && mode !== 'isolated';
  const modes =
    provider === 'codex'
      ? [
          ['read', '项目目录 · Codex 只读'],
          ['write', '项目目录 · Codex 工作区写入'],
        ]
      : nativeWorkspaceSupported
        ? [['native', '项目目录 · 执行器原生权限']]
        : [];
  const path = projectDirectoryFor(projects, value?.project ?? taskProject);
  const permissions = useQuery<CallCatalog>({
    queryKey: ['call-options', 'codex', path ?? ''],
    queryFn: () =>
      api('call-options', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'codex', workspace: path }),
      }),
    enabled: provider === 'codex' && !!connected && !!path,
    staleTime: 20000,
  });
  return (
    <div className="grid">
      <label>
        {tr('成员工作目录与权限')}
        <select
          aria-label={tr('成员工作目录与权限')}
          value={mode}
          onChange={(e) => {
            const m = e.target.value as WorkspaceChoice['mode'];
            if (!m) {
              set(undefined);
              return;
            }
            set({
              mode: m,
              ...(m !== 'isolated' && value?.project ? { project: value.project } : {}),
              ...(m === 'native' && value?.extraProjects ? { extraProjects: value.extraProjects } : {}),
            });
          }}
        >
          <option value="">
            {tr('沿用成员合同')}
            {legacyWrite && taskProject ? ' · ' + tr('Codex 工作区写入') : ''}
          </option>
          <option value="isolated">{tr('独立目录')}</option>
          {modes.map(([id, name]) => (
            <option key={id} value={id}>
              {tr(name)}
            </option>
          ))}
          {mode === 'native' && !nativeWorkspaceSupported && (
            <option value="native">{tr('项目目录 · 执行器原生权限')}</option>
          )}
        </select>
      </label>
      {connected && (
        <>
          <label className="row">
            <input
              style={{ width: 'auto' }}
              type="checkbox"
              checked={custom}
              onChange={(e) => {
                customize(e.target.checked);
                if (!e.target.checked) set({ mode, extraProjects: value?.extraProjects });
              }}
            />
            {tr('为此成员另选项目或目录')}
          </label>
          {custom && (
            <ProjectSelector
              projects={projects}
              value={value?.project ?? null}
              set={(p) =>
                set({ mode, ...(p ? { project: p } : {}), extraProjects: value?.extraProjects })
              }
              act={act}
              label="成员项目"
              none="沿用任务项目"
            />
          )}
          {path && <small className="path-text">{path}</small>}
          {provider === 'codex' &&
            path &&
            (permissions.data?.permissionProfiles?.length || value?.permissionProfile) && (
              <label>
                {tr('原生权限配置')}
                <select
                  value={value?.permissionProfile ?? ''}
                  onChange={(e) =>
                    set({ ...value!, mode, permissionProfile: e.target.value || undefined })
                  }
                >
                  <option value="">{tr('按所选工作目录权限')}</option>
                  {permissions.data?.permissionProfiles?.map((p) => (
                    <option key={p.id} value={p.id} disabled={!p.allowed} title={p.description}>
                      {p.id}{!p.allowed && ' · ' + tr('执行器限制')}
                    </option>
                  ))}
                  {value?.permissionProfile &&
                    !permissions.data?.permissionProfiles?.some(
                      (p) => p.id === value.permissionProfile,
                    ) && <option value={value.permissionProfile}>{value.permissionProfile}</option>}
                </select>
                <small>{tr('派发时核对权限配置与目录限制。')}</small>
              </label>
            )}
          {mode === 'native' && (
            <>
              <small>{tr('原版执行器和本机配置决定文件及命令访问范围。')}</small>
              {(more || !!value?.extraProjects?.length) && (
                <details>
                  <summary>{tr('额外工作目录')}</summary>
                  <div className="grid">
                    {(value?.extraProjects ?? []).map((x, i) => (
                      <div className="actions push" key={i}>
                        <small className="path-text">{projectDirectoryFor(projects, x)}</small>
                        <button
                          type="button"
                          onClick={() =>
                            set({
                              ...value!,
                              mode,
                              extraProjects: value!.extraProjects!.filter((_, n) => n !== i),
                            })
                          }
                        >
                          {tr('移除目录')}
                        </button>
                      </div>
                    ))}
                    {more && (
                      <button type="button" onClick={() => showExtra(!extra)}>
                        {tr('添加额外目录')}
                      </button>
                    )}
                    {extra && more && (
                      <ExtraDirectory
                        projects={projects}
                        act={act}
                        done={(p) => {
                          set({ ...value!, mode, extraProjects: [...(value?.extraProjects ?? []), p] });
                          showExtra(false);
                        }}
                      />
                    )}
                  </div>
                </details>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function ProjectsPage({
  projects,
  roots,
  act,
  open,
  go,
}: {
  projects: Project[];
  roots: R[];
  act: Action;
  open: (name: string, data?: R) => void;
  go: (id: string) => void;
}) {
  const [selected, choose] = useState(''),
    [tab, setTab] = useState('worktrees'),
    [archived, show] = useState(false);
  const [filter,search]=useState('');
  const shown = projects.filter(p=>(!p.archived || archived) && (p.name+' '+p.directory).toLowerCase().includes(filter.trim().toLowerCase()));
  const current = shown.find((p) => p.id === selected) ?? shown[0],
    info = useProjectInfo(current?.id);
  const tasks = roots.filter((r) => r.spec.project?.id === current?.id);
  return (
    <>
      <div className="heading section-heading">
        <div><h1>{tr('项目')}</h1><p>{tr('选择工作目录，查看分支、工作树和关联任务。')}</p></div>
        <button className="primary" onClick={() => open('project')}>
          <Plus size={16} />
          {tr('添加本地项目')}
        </button>
      </div>
      <div className={'project-library ' + (projects.length ? '' : 'empty-library')}>
        {projects.length > 0 && (
        <section className="panel pad grid project-index">
          <FilterBox label="搜索项目或目录" value={filter} set={search}/>
          <label className="row">
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={archived}
              onChange={(e) => show(e.target.checked)}
            />
            {tr('显示已归档')}
          </label>
          {shown.map((p) => (
            <button
              key={p.id}
              type="button"
              className={p.id === current?.id ? 'selected' : ''}
              onClick={() => choose(p.id)}
            >
              <ToolMark provider="project" small/>
              <span className="item-title"><strong title={p.name}>{p.name}</strong><small title={p.directory}>{p.directory}</small></span>
            </button>
          ))}
          {!shown.length && <p className="muted">{tr('没有匹配的项目')}</p>}
        </section>
        )}
        {!current && (
          <section className="panel library-empty">
            <span className="empty-symbol"><FolderGit2 size={27} strokeWidth={1.5} /></span>
            <h2>{tr('把工作放进一个项目')}</h2>
            <p>{tr('选择本机目录，将任务、成员和交付关联到同一份项目。代码会保留在你选择的位置。')}</p>
            <button className="primary" onClick={() => open('project')}><Plus size={15} />{tr('选择项目目录')}</button>
          </section>
        )}
        {current && (
          <article className="panel pad grid project-detail">
            <div className="heading">
              <div>
                <h2>{current.name}</h2>
                <small className="path-text">{current.directory}</small>
              </div>
              <div className="actions">
                <button
                  className="icon"
                  aria-label={tr('复制目录')}
                  onClick={() => navigator.clipboard.writeText(current.directory)}
                >
                  <Copy size={16} />
                </button>
                <button type="button" onClick={() => open('project', current)}>
                  {tr('编辑项目')}
                </button>
              </div>
            </div>
            <div className="actions">
              <button
                className="primary"
                disabled={current.archived || info.data?.available === false}
                data-disabled-reason={tr(current.archived ? '项目已归档，请先恢复项目。' : '找不到项目目录，请核对路径。')}
                onClick={() => open('task', { projectId: current.id })}
              >
                {tr('在此项目新建任务')}
              </button>
              <button
                type="button"
                onClick={() =>
                  act('project_archive', {
                    id: current.id,
                    revision: current.revision,
                    archived: !current.archived,
                  })
                }
              >
                {current.archived ? tr('恢复项目') : tr('归档项目')}
              </button>
            </div>
            <div className="tabs">
              <button
                className={tab === 'worktrees' ? 'active' : ''}
                onClick={() => setTab('worktrees')}
              >
                {tr('Git 工作树')}
              </button>
              <button className={tab === 'tasks' ? 'active' : ''} onClick={() => setTab('tasks')}>
                {tr('项目任务')} · {tasks.length}
              </button>
            </div>
            {tab === 'tasks' ? (
              tasks.map((t) => (
                <button key={t.id} onClick={() => go(t.id)}>
                  {t.name}
                </button>
              ))
            ) : (
              <>
                <div className="actions push">
                  <small>
                    {info.isFetched
                      ? tr('最近读取') +
                        ' · ' +
                        new Date(info.data?.checked ?? Date.now()).toLocaleTimeString()
                      : tr('正在读取目录…')}
                  </small>
                  <button
                    className="icon"
                    type="button"
                    onClick={() => info.refetch()}
                    aria-label={tr('刷新工作树')}
                  >
                    <RefreshCw size={16} />
                  </button>
                </div>
                {info.data?.available === false && <p role="alert">{tr('磁盘目录已不可用')}</p>}
                {info.data?.available && info.data.worktrees.length === 0 && (
                  <p className="muted">{tr('普通文件夹，未检出 Git 工作树。')}</p>
                )}
                {info.data?.worktrees.map((t) => (
                  <div className="listrow" key={t.directory}>
                    <div>
                      <b>{t.branch ?? tr('分离的 HEAD')}</b>
                      <p className="path-text">{t.directory}</p>
                    </div>
                    <small>{t.available ? t.head?.slice(0, 8) : tr('磁盘目录已不可用')}</small>
                  </div>
                ))}
              </>
            )}
          </article>
        )}
      </div>
    </>
  );
}

function ExtraDirectory({
  projects,
  act,
  done,
}: {
  projects: Project[];
  act?: Action;
  done: (p: ProjectChoice) => void;
}) {
  const [path, pick] = useState<ProjectChoice | null>(null);
  return (
    <div className="grid">
      <ProjectSelector projects={projects} value={path} set={pick} act={act} label="额外项目" />
      <button type="button" disabled={!path} data-disabled-reason={tr('请先选择项目目录。')} onClick={() => path && done(path)}>
        {tr('使用此目录')}
      </button>
    </div>
  );
}
