import { AttachmentPicker } from './AttachmentPicker.tsx';
import type { AttachmentUpload } from '../../../packages/contracts/attachments.ts';
import { ExecutorOptions } from './ExecutorOptions.tsx';
import type { Project, WorkspaceChoice } from '../../../packages/contracts/projects.ts';
import { ProjectsPage, ProjectEditor, MemberWorkspace, currentChoice } from './Projects.tsx';
import { DraftConfiguration } from './DraftConfiguration.tsx';
import { NextCall } from './CallEditor.tsx';
import { skillName, type CallSettings } from '../../../packages/contracts/calls.ts';
import { NativeSession } from './NativeSession.tsx';
import { executors as executorCatalog, type Provider } from '../../../packages/contracts/executors.ts';
import { tr, language, changeLanguage } from './locale.ts';
import { ControlHints, help } from './ControlHints.tsx';
import React, { useCallback, useEffect, useState, useRef } from 'react';
import {
  Activity,
  Boxes,
  ChevronRight,
  Moon,
  Sun,
  PanelLeft,
  Database,
  FileText,
  FolderGit2,
  Layers3,
  ListChecks,
  MessagesSquare,
  Monitor,
  Plus,
  Search,
  SlidersHorizontal,

  RefreshCw,
  ArrowUpRight,
  KeyRound,
  Sparkles,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, command, executors, type RecordData as R } from './api.ts';
import { Workspace, Pill } from './Workspace.tsx';
import { CheckpointPicker } from './ProcessConsole.tsx';
import { ResizeHandle, usePanelSize, usePanelBounds, clampSize, resetPanelSizes } from './ResizeHandle.tsx';
import { AccountsPage, AccountSwitchForm } from './AccountsPage.tsx';
import { AgentConnectionStatus, ConnectionSummary, ConnectionsPanel } from './Connections.tsx';
import { ExistingChats } from './ExistingChats.tsx';
import type { CheckpointKind } from '../../../packages/contracts/process.ts';
import { RouteDialog } from './RoutingBoard.tsx';
import { Modal, TeamForm, RoleForm, TaskForm } from './Forms.tsx';
import { RecordView } from './RecordView.tsx';
import {CanvasBuilder,changedBoard,emptyBoard} from './CanvasBuilder.tsx';
import { Home } from './Home.tsx';
import { Teams, Tasks, Sessions } from './Libraries.tsx';
import { WorkbenchMark, PageTitle, ToolMark, FilterBox, Blank, Status } from './Interface.tsx';
import { ActivityView } from './Activity.tsx';
import { ConfigurationAssistant } from './ConfigurationAssistant.tsx';
const sections = [
  ['工作台', Layers3, '在画布上组队、选择模型并运行或查看任务。'],
  ['配置助手', Sparkles, '用自然语言配置团队和连线，或查看指定任务。'],
  ['项目', FolderGit2, '登记本机项目目录，为任务选择工作位置。'],
  ['团队与职责', Boxes, '查看和编辑可复用的团队配置及成员职责。'],
  ['任务', ListChecks, '查找草稿与运行记录，打开任务查看进度。'],
  ['会话', MessagesSquare, '打开成员的独立会话，查看消息、模型与执行状态。'],
  ['账号', KeyRound, '核验执行器账号或管理独立账号环境。'],
  ['活动', Activity, '查看实际发生的事件、消息与交付来源。'],
  ['连接与设置', SlidersHorizontal, '检测本机执行器、查看能力和配置路径。'],
] as const;
const navigation = [
  { name: '工作空间', sections: ['工作台', '配置助手', '项目', '任务'] },
  { name: '协作与记录', sections: ['团队与职责', '会话', '账号', '活动', '连接与设置'] },
];
export function App() {
  const [navigationSize, setNavigationSize, resetNavigationSize] = usePanelSize('navigation', 168, 360);
  const [appBounds, bounds] = usePanelBounds();
  const [compact, setCompact] = useState(localStorage.getItem('aw-compact-nav')==='true');
  const [startProject,setStartProject]=useState('');
  const [settingsFilter,setSettingsFilter]=useState('');
  const navigationMax = Math.max(168, Math.min(360, (bounds.width || innerWidth) - 720));
  const navigationWidth = compact ? 68 : clampSize(navigationSize, 168, navigationMax);
  const client = useQueryClient();
  const pending = useRef(new Map<string, { key: string; expected: number }>());
  const q = useQuery({ queryKey: ['state'], queryFn: () => api('state'), refetchInterval: 5000 });
  const [connected, connection] = useState(true);
  const [nav, setNav] = useState('工作台'),
    [selected, select] = useState('@home'),
    [dialog, show] = useState<{ name: string; data?: R } | null>(null);
  const [dark, setDark] = useState(localStorage.getItem('aw-theme') === 'dark'),
    [error, setError] = useState(''),
    [filter, setFilter] = useState(''),
    [busy, setBusy] = useState(false),
    [taskView, setTaskView] = useState('list'),
    [starter, setStarter] = useState('');
  const returnFocus=useRef<HTMLElement|null>(null);
  const [board,setBoard]=useState(()=>emptyBoard()),[teamBoard,setTeamBoard]=useState(()=>emptyBoard()),[surface,setSurface]=useState('canvas');
  const build=(v:string)=>{setSurface(v);select('@home');setNav('工作台');};
  const returnToTeams = () => { setNav('团队与职责'); setSurface('canvas'); };
  const finishTeamBoard = () => { setTeamBoard(emptyBoard()); returnToTeams(); };
  function openTeamBoard(template?: R, copy = false) {
    if (copy || !template || template.id !== teamBoard.template?.id || template.version !== teamBoard.template?.version) {
      if (changedBoard(teamBoard) && !confirm(tr('放弃团队画布中未保存的修改？'))) return;
      setTeamBoard(emptyBoard(copy && template ? { body: { ...template.body, name: '' } } : template));
    }
    build('team');
  }
  const open = (name: string, data?: R) => {
    if(name==='canvas-new'){build('canvas');return;}
    if(name==='canvas-use'){
      if((board.members.length || board.title.trim())&&!confirm('用所选团队替换当前未保存的画布？'))return;
      setBoard({...emptyBoard(data),title:''});build('canvas');return;
    }
    if(name==='canvas-save-team'){openTeamBoard(data,true);return;}
    if(name==='team'&&!data){openTeamBoard();return;}
    if(name==='team' && data?.id && !data.advanced && !data.body.phases && data.body.members.every((m:R)=>!m.teamId&&!m.embedded)){
      openTeamBoard(data);return;
    }
    if (!dialog) returnFocus.current=document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (name === 'process-run' && data?.id) { select(data.id); setNav('工作台'); show(null); return; }
    setError('');
    show({ name, data });
  };
  const dismiss = () => {
    show(null);
    const trigger=returnFocus.current;
    requestAnimationFrame(()=>{if(trigger?.isConnected)trigger.focus({preventScroll:true});});
  };
  const refresh = useCallback(() => client.invalidateQueries({ queryKey: ['state'] }), [client]);
  useEffect(() => {
    let disposed = false;
    if (window.workbenchDesktop?.setAppearance) {
      void window.workbenchDesktop.setAppearance(dark).then((overlay) => {
        if (!disposed) document.documentElement.classList.toggle('desktop-window', overlay);
      }).catch(() => console.warn('桌面窗口配色未同步'));
    }
    return () => { disposed = true; };
  }, [dark]);
  useEffect(() => {
    const stream = new EventSource('/api/stream');
    let timer: ReturnType<typeof setTimeout> | undefined;
    stream.onopen = () => connection(true);
    stream.onerror = () => connection(false);
    stream.onmessage = () => {
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined;
          void refresh();
        }, 150);
    };
    return () => {
      stream.close();
      clearTimeout(timer);
    };
  }, [refresh]);
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        if (!dialog) open('search');
      }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [dialog]);
  async function act(a: string, d: R) {
    const signature = JSON.stringify([a, d]);
    const intent = pending.current.get(signature) ?? {
      key: crypto.randomUUID(),
      expected: q.data?.revision ?? 0,
    };
    pending.current.set(signature, intent);
    try {
      setError('');
      const r = await command(a, d, intent.expected, intent.key);
      pending.current.delete(signature);
      await refresh();
      return r;
    } catch (e) {
      if ((e as R).code) {
        pending.current.delete(signature);
        await refresh();
      }
      setError((e as Error).message);
      return null;
    }
  }
  const st = q.data;
  if (!st)
    return (
      <main className="empty">
        <Monitor />
        <h1>{tr('本地工作台')}</h1>
        <p>{q.error?.message ?? '正在连接本地服务…'}</p>
      </main>
    );
  const roots: R[] = st.runs.filter((r: R) => !r.parent && !r.spec.configurationAssistant);
  const root = selected === '@home' ? undefined : roots.find((r) => r.id === selected) ?? roots.at(-1);
  const contextRoot = root ?? roots.at(-1);
  const current = dialog?.data;
  const draftRoot =
    dialog?.name === 'draft-config'
      ? st.runs.find((r: R) => r.id === current?.root || (r.id === current?.id && !r.parent))
      : undefined;
  async function diagnostic(provider?: string) {
    setBusy(true);
    try {
      await api(
        'diagnostics',
        provider
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ provider }),
            }
          : { method: 'POST' },
      );
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const go = (id: string) => {
    select(id);
    setNav('工作台');
    dismiss();
  };
  const title = dialog?.name==='native'?'连接原生会话':dialog?.name==='member'?(current?.name ?? '成员详情'):dialog?.name === 'routes' ? '通信关系' : dialog?.name === 'connections' ? '当前 Agent 与 SSH 连接' : dialog?.name === 'account-switch' ? '账号选择与任务续接' : dialog?.name === 'existing-chats' ? '已有聊天组队' :
    dialog?.name === 'project'
      ? current?.id
        ? '编辑项目'
        : '添加本地项目'
      : dialog?.name === 'draft-config'
        ? '草稿设置'
        : dialog?.name === 'task'
          ? '新建任务'
          : dialog?.name === 'team'
            ? '团队配置'
            : dialog?.name === 'role'
              ? '职责配置'
              : dialog?.name === 'branch'
                ? '从历史分支重跑'
                : dialog?.name === 'stop'
                  ? '停止团队执行'
                  : dialog?.name === 'search'
                    ? '查找任务、成员与产物'
                    : (current?.name ?? '运行详情');
  return (
    <div ref={appBounds} className={'app studio ' + (dark ? 'dark ' : '') + (compact ? 'compact-nav' : '')} style={{ '--navigation-width': navigationWidth + 'px' } as React.CSSProperties}>
      <ControlHints />
      <aside className="sidebar">
        <div className="brand">
          <WorkbenchMark/>
          <div><strong>Agent Workbench</strong><small>{tr('本地协作空间')}</small></div>
        </div>
        <button className="primary sidebar-create" aria-label={tr('新建任务')} {...help('打开空白画布，添加成员、选择模型并创建任务草稿。')} onClick={() => build('canvas')}>
          <Plus size={17} />
          <span className="navlabel">{tr('新建任务')}</span>
        </button>
        <div className="sidebar-scroll"><nav aria-label={tr('主导航')}>
          {navigation.map((group) => (
            <div className="navgroup" key={group.name}>
              <p className="navcaption">{tr(group.name)}</p>
              {group.sections.map((key) => {
                const [name, Icon, description] = sections.find(([name]) => name === key)!;
                return (
                  <button
                    key={name}
                    {...help(description)}
                    aria-label={tr(name)}
                    aria-current={nav === name ? 'page' : undefined}
                    className={'navitem ' + (nav === name ? 'active' : '')}
                    onClick={() => { setNav(name); if (name === '工作台') build('canvas'); }}
                  >
                    <Icon size={17} strokeWidth={1.65} />
                    <span className="navlabel">{tr(name)}</span>
                    {name === '任务' && roots.length > 0 && <small className="navcount">{roots.length}</small>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        {roots.length > 0 && (
          <section className="recent-tasks" aria-label={tr('最近任务')}>
            <div className="navcaption">{tr('最近任务')}</div>
            {roots.slice(-3).reverse().map((r) => (
              <button key={r.id} onClick={() => go(r.id)} title={r.name}>
                <span className={'status-dot ' + r.status} />
                <span>{r.name}</span>
                <ArrowUpRight size={13} />
              </button>
            ))}
          </section>
        )}
        </div>
        <footer>
          <ConnectionSummary open={() => open('connections')} />
          <div><span className={connected ? 'online' : 'online offline'} />{tr(connected ? '本地服务已连接' : '等待重新连接')}</div>
          <small>{tr('工作记录保存在本机')}</small>
        </footer>
      </aside>
      <div className="navigation-resize" style={{ left: navigationWidth - 6 }}><ResizeHandle label="调整导航宽度" value={navigationWidth} min={168} max={navigationMax} onChange={setNavigationSize} onReset={resetNavigationSize} /></div>
      <main className="shell">
        <header className="top">
          <div className="crumb">
            <button className="icon nav-toggle" aria-label={tr(compact?'展开导航':'收起导航')} title={tr(compact?'展开导航':'收起导航')}
              onClick={()=>{setCompact(!compact);localStorage.setItem('aw-compact-nav',String(!compact));}}><PanelLeft size={17}/></button>
            <button className="crumb-home" onClick={() => { select('@home'); setNav('工作台'); }}>{tr('本地工作区')}</button>
            <ChevronRight size={13} />
            <span className="crumb-label">{tr(nav)}</span>
          </div>
          <div className="actions">
            {roots.length > 0 && (
              <select
                className="selectTask"
                aria-label={tr('当前任务')}
                {...help('切换当前任务，或回到新任务画布。')}
                value={(nav === '工作台' ? root : contextRoot)?.id ?? '@home'}
                onChange={(e) => { select(e.target.value); if (e.target.value === '@home') setNav('工作台'); }}
              >
                <option value="@home">{tr('新的工作')}</option>
                {roots.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            )}
            <button
              className="search-launch"
              aria-label={tr('搜索')}
              title={tr('搜索 Ctrl+K')}
              onClick={() => open('search')}
            >
              <Search size={16} /><span>{tr('搜索')}</span><kbd>Ctrl K</kbd>
            </button>
            <button className="icon" aria-label={tr('恢复面板默认尺寸')} title={tr('恢复面板默认尺寸')} onClick={resetPanelSizes}><RefreshCw size={16} /></button>
            <button
              className="icon language-button"
              aria-label={language === 'en' ? 'Switch to Chinese' : '切换到英文'}
              onClick={changeLanguage}
            >
              {language === 'en' ? '中文' : 'EN'}
            </button>
            <button
              className="icon"
              aria-label={tr('切换亮暗主题')}
              onClick={() => {
                setDark(!dark);
                localStorage.setItem('aw-theme', dark ? 'light' : 'dark');
              }}
            >
              {dark?<Sun size={17}/>:<Moon size={17}/>}
            </button>
          </div>
        </header>
        <AgentConnectionStatus open={() => open('connections')} />
        <section className={'page ' + (nav === '工作台' && root ? 'work' : nav==='工作台'?'home-page':'library-page')} key={nav}>
          {error && !dialog && (
            <div role="alert" className="notice">
              {error}
            </div>
          )}

          {!!st.permissionRequests?.length && !(nav === '工作台' && root) && (
            <section className="pending-permissions" aria-label={tr('等待确认的原生工具')}>
              {st.permissionRequests.map((p: R) => (
                <article className="panel pad grid" key={p.id}>
                  <strong>
                    {st.runs.find((r: R) => r.id === p.run)?.name} · {tr('等待确认的原生工具')}
                  </strong>
                  <p>{p.title}</p>
                  {p.details?.length > 0 && (
                    <details>
                      <summary>{tr('请求涉及的路径')}</summary>
                      {p.details.map((path: string, i: number) => (
                        <small className="path-text" key={i}>
                          {path}
                        </small>
                      ))}
                    </details>
                  )}
                  <div className="actions">
                    {p.options.map((option: R) => (
                      <button
                        key={option.optionId}
                        onClick={() => act('native_permission', { id: p.id, optionId: option.optionId })}
                      >
                        {option.kind === 'allow_once' ? tr('允许本次') : tr('拒绝本次')}
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </section>
          )}
          {nav==='工作台' && !root && surface!=='overview' && <CanvasBuilder key={surface} state={st} act={act} open={open}
            team={surface==='team'} draft={surface==='team'?teamBoard:board} set={surface==='team'?setTeamBoard:setBoard}
            overview={()=>surface==='team'?returnToTeams():setSurface('overview')}
            done={id=>{if(id){setBoard(emptyBoard());go(id);}else finishTeamBoard();}}/>}
          {nav === '工作台' && (root ? <Workspace key={root.id} state={st} root={root} act={act} open={open}/> :
            surface==='overview' && <Home state={st} starter={board.title || starter} setStarter={v=>{setStarter(v);setBoard(old=>({...old,title:v}));}} project={startProject} choose={setStartProject}
              open={(name,data)=>{if(name==='canvas-new'){const p=st.projects.find((x:R)=>x.id===startProject);setBoard(old=>({...old,title:board.title||starter,project:p?{projectId:p.id,revision:p.revision}:old.project}));}open(name,data);}} go={go} all={()=>setNav('任务')}/>)}
          {nav === '配置助手' && <ConfigurationAssistant state={st} act={act} go={go}/>}
          {nav === '账号' && <AccountsPage act={act} />}
          {nav === '项目' && (
            <ProjectsPage projects={st.projects} roots={roots} act={act} open={open} go={go} />
          )}
          {nav==='团队与职责' && <Teams state={st} open={open}/>}
          {nav==='任务' && <Tasks state={st} root={contextRoot} open={open} go={go} view={taskView} setView={setTaskView}/>}
          {nav==='会话' && <Sessions state={st} open={open} go={go}/>}
          {nav === '活动' && (
            <>
              <PageTitle title="活动" description="按时间、依赖和实际消息追踪任务。选择事件可查看来源或创建分支。">
                {contextRoot && <button onClick={()=>go(contextRoot.id)}>{tr('返回任务')}<ArrowUpRight size={15}/></button>}
              </PageTitle>
              <ActivityView
                state={st}
                root={contextRoot}
                onBranch={(event) => open('branch', { ...contextRoot, event })}
              />
            </>
          )}
          {nav === '连接与设置' && (
            <>
              <PageTitle title="连接与设置" description="管理本机执行器、查看协议能力和备份工作区。">
                <button className="primary" disabled={busy} {...help('检测所有已知执行器的版本与能力。','正在检测执行器，请稍候。')} onClick={() => diagnostic()}>
                  <RefreshCw size={15} />
                  {busy ? tr('正在探测…') : tr('检测执行器')}
                </button>
              </PageTitle>
              <div className="library-bar"><h2>{tr('执行器')}</h2><FilterBox label="查找执行器" value={settingsFilter} set={setSettingsFilter}/></div>
              <div className="provider-list">
                {Object.entries(executors).filter(([k,label])=>(k+' '+label).toLowerCase().includes(settingsFilter.trim().toLowerCase())).map(([k, label]) => {
                  const p = st.providers.find((x: R) => x.provider === k);
                  const sessions = new Set(
                    st.sessions.filter((ss: R) => ss.provider === k).map((ss: R) => ss.id),
                  );
                  const finished = st.turns.filter(
                    (t: R) => sessions.has(t.session) && t.native && t.state === 'completed',
                  ).length;
                  return (
                    <article className="panel provider-entry" key={k}>
                      <div className="provider-line">
                        <ToolMark provider={k}/><div className="item-title"><h2>{label}</h2>
                      <small>
                        {p?.company ?? executorCatalog[k as Provider].publisher} ·{' '}
                        {p?.version || tr('版本待探测')}
                      </small></div>
                      <span className="provider-auth">{p?.auth ?? tr('尚未检测')}</span>
                      <button disabled={busy} {...help('检测此执行器的版本与能力。','正在检测执行器，请稍候。')} onClick={() => diagnostic(k)}>
                        {tr('检测此执行器')}
                      </button></div>
                      <div className="provider-options"><ProviderLocation provider={k} act={act} />
                      <ExecutorOptions provider={k} /></div>
                      {p && (
                        <small>
                          {p.protocol ? tr('协议握手成功') : tr('协议尚未确认')} ·{' '}
                          {tr('本工作区已完成回合')} {finished}
                        </small>
                      )}
                      {p?.models?.length > 0 && (
                        <details>
                          <summary>可用模型</summary>
                          <p className="wrapped">{p.models.join(' · ')}</p>
                        </details>
                      )}
                      {p && (
                        <details>
                          <summary>{tr('协议与能力')}</summary>
                          <p className="muted">
                            {tr('探测时间')}
                            {new Date(p.checked).toLocaleString()}
                          </p>
                          {Object.entries(p.capabilities).map(([cap, v]) => (
                            <div key={cap} className="listrow">
                              <small>{cap}</small>
                              <small>
                                {
                                  (
                                    {
                                      verified: '已验证',
                                      conditional: '有条件',
                                      unknown: '未验证',
                                      unsupported: '不支持',
                                    } as R
                                  )[(v as R).availability]
                                }{' '}
                                ·{' '}
                                {
                                  (
                                    {
                                      runtime: '系统强制',
                                      provider: '执行器强制',
                                      guidance: '指导',
                                      none: '不支持或未验证',
                                    } as R
                                  )[(v as R).enforcement]
                                }
                              </small>
                            </div>
                          ))}
                        </details>
                      )}
                    </article>
                  );
                })}
              </div>
              {!Object.entries(executors).some(([k,label])=>(k+' '+label).toLowerCase().includes(settingsFilter.trim().toLowerCase())) &&
                <Blank title="没有匹配的执行器" hint="请换一个关键词。"/>}
              {st.externalEffects?.length > 0 && (
                <section className="panel pad grid">
                  <h3>导出操作</h3>
                  {st.externalEffects.map((o: R) => (
                    <div className="grid" key={o.id}>
                      <p>{o.path}</p>
                      <Pill state={o.state} />
                      {o.state === 'unknown' && (
                        <button
                          onClick={() =>
                            act('reconcile_effect', { id: o.id, reason: '人工触发内容摘要核对' })
                          }
                        >
                          核对目标文件
                        </button>
                      )}
                    </div>
                  ))}
                </section>
              )}
              <div className="panel pad grid" style={{ marginTop: 16 }}>
                <h3 className="row"><Database size={18}/>{tr('本地数据')}</h3>
                <small>{tr('备份包含 SQLite 快照与版本化产物。')}</small>
                <button
                  onClick={async () => {
                    const result = await act('backup', {});
                    if (result) open('info', { name: '备份已创建', value: result.path });
                  }}
                >
                  {tr('创建备份')}
                </button>
              </div>
            </>
          )}
        </section>
      </main>
      {dialog && (
        <Modal key={dialog.name} kind={dialog.name} title={tr(title)} close={dismiss}>
          {error && (
            <div className="notice" role="alert">
              {error}
            </div>
          )}
          {dialog.name === 'routes' ? <RouteDialog root={current!} state={st} act={act} done={dismiss} /> : dialog.name === 'connections' ? <ConnectionsPanel /> : dialog.name === 'account-switch' ? <AccountSwitchForm item={current!} act={act} done={dismiss} /> : dialog.name === 'existing-chats' ? <ExistingChats act={act} done={go} initialGoal={current?.initialGoal} /> : dialog.name === 'native' ? (
            <NativeSession act={act} done={go} projects={st.projects} />
          ) : dialog.name === 'project' ? (
            <div className="form">
              <ProjectEditor
                act={act}
                project={current?.id ? (current as Project) : undefined}
                done={() => {
                  dismiss();
                  setNav('项目');
                }}
              />
            </div>
          ) : dialog.name === 'draft-config' && draftRoot ? (
            <DraftConfiguration
              root={draftRoot}
              state={st}
              act={act}
              close={dismiss}
              memberId={current?.parent ? current.id : undefined}
            />
          ) : dialog.name === 'team' ? (
            <TeamForm state={st} initial={current} act={act} done={() => { dismiss(); if (current?.advanced) finishTeamBoard(); }} />
          ) : dialog.name === 'role' ? (
            <RoleForm initial={current} act={act} done={dismiss} validators={st.validators} />
          ) : dialog.name === 'task' ? (
            <TaskForm
              state={st}
              act={act}
              done={(id) => { setStarter(''); if(current?.board)setBoard(emptyBoard()); go(id); }}
              preset={current?.preset}
              initialTeamId={current?.teamId}
              initialProjectId={current?.projectId}
              board={current?.board} initialTitle={current?.initialTitle}
              mode={current?.mode}
            />
          ) : dialog.name === 'branch' ? (
            <BranchInfo item={current!} act={act} done={go} />
          ) : dialog.name === 'stop' ? (
            <div className="form">
              <strong className="wrapped">{current?.name}</strong>
              <p>{tr('将停止后续派发，并请求取消正在执行的成员回合。已完成的产物保留在历史中。')}</p>
              <div className="actions">
              <button onClick={dismiss}>{tr('取消')}</button>
              <button className="primary"
                onClick={async () => {
                  if (await act('stop', { id: current!.id })) dismiss();
                }}
              >
                {tr('确认停止')}
              </button>
              </div>
            </div>
          ) : dialog.name === 'search' ? (
            <div className="form command-search">
              <input type="search"
                aria-label={tr('搜索关键词')}
                autoFocus
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={tr('输入名称或任务目标')}
              />
              <h3>{tr('导航')}</h3>
              <div className="actions">{sections.filter(([name])=>tr(name).toLowerCase().includes(filter.toLowerCase())).map(([name,Icon])=>
                <button key={name} onClick={()=>{setNav(name);if(name==='工作台')select('@home');dismiss();}}><Icon size={15}/>{tr(name)}</button>)}</div>
              <h3>{tr('任务与成员')}</h3>
              {!st.runs.some((r:R)=>r.name.toLowerCase().includes(filter.toLowerCase())) && <small className="search-empty">{tr('没有匹配的任务或成员')}</small>}
              {st.runs.slice().reverse()
                .filter((r: R) => r.name.toLowerCase().includes(filter.toLowerCase()))
                .map((r: R) => (
                  <button key={r.id} onClick={() => r.kind==='agent' ? open('member',r) : go(r.root)}>
                    <ToolMark provider={r.spec.provider} small/><span>{r.name}</span><Status state={r.status}/>
                  </button>
                ))}
              <h3>{tr('交付与产物')}</h3>
              {!st.artifacts.some((a:R)=>a.name.toLowerCase().includes(filter.toLowerCase())) && <small className="search-empty">{tr('没有匹配的产物')}</small>}
              {st.artifacts
                .filter((a: R) => a.name.toLowerCase().includes(filter.toLowerCase()))
                .map((a: R) => (
                  <button key={a.id} onClick={() => open('artifact', a)}>
                    <FileText size={17}/><span>{a.name} · v{a.version}</span><Status state={a.status}/>
                  </button>
                ))}
            </div>
          ) : dialog.name === 'artifact' ? (
            <ArtifactInfo item={current!} act={act} />
          ) : dialog.name === 'member' ? (
            <MemberInfo member={current!} state={st} act={act} close={dismiss} open={open} />
          ) : (
            <div className="form">
              <pre>{current?.value}</pre>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
function ArtifactInfo({ item, act }: { item: R; act: (a: string, d: R) => Promise<any> }) {
  const [reason,setReason]=useState(''),[decision,setDecision]=useState('');
  const data = useQuery({ queryKey: ['artifact', item.id], queryFn: () => api('artifact/' + item.id) });
  return (
    <div className="form">
      <Pill state={item.status} />
      {item.holds?.length>0 && <p className="notice">{item.holds.join('、')}</p>}
      <details><summary>{tr('版本与校验信息')} · v{item.version}</summary><small className="path-text">SHA-256 · {item.hash}</small></details>
      {data.error?<p role="alert" className="notice">{data.error.message}</p>:<RecordView value={data.data}/>}
      {['accepted', 'published'].includes(item.status) && (
        <button onClick={() => act('export', { id: item.id })}>{tr('导出此版本')}</button>
      )}
      {decision && <p role="status">{decision}</p>}
      {item.status === 'approval' && !decision && <>
        <button onClick={async () => {if(await act('approve', { id: item.id, hash: item.hash }))setDecision(tr('已记录批准'));}}>
          {tr('批准此版本')}
        </button>
        <label>{tr('需要补充的证据或修改意见')}<textarea value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <button disabled={!reason.trim()} data-disabled-reason={tr('请先填写返工原因。')} onClick={async()=>{if(await act('return_report',{id:item.id,hash:item.hash,reason}))setDecision(tr('已退回，按返工预算处理'));}}>
          {tr('退回并补充验证')}
        </button>
      </>}
    </div>
  );
}
function MemberInfo({
  member,
  state,
  act,
  close,
  open,
}: {
  member: R;
  state: R;
  act: (a: string, d: R) => Promise<any>;
  close: () => void;
  open: (name: string, data?: R) => void;
}) {
  const m = state.runs.find((x: R) => x.id === member.id) ?? member;
  const ss = state.sessions.filter((s: R) => s.run === m.id);
  const [once, setOnce] = useState<CallSettings>({});
  const [files, setFiles] = useState<AttachmentUpload[]>([]);
  const [basis, reason] = useState('');
  const [target, recipient] = useState(''),
    [keys, fields] = useState<string[]>([]);
  const [provider, set] = useState(m.spec.provider),
    [replacementModel, setReplacementModel] = useState(''),
    [replacementWorkspace, setReplacementWorkspace] = useState<WorkspaceChoice | undefined>(),
    [handoff, share] = useState<string[]>([]),
    [text, input] = useState('');
  return (
    <div className="form member-info">
      <div className="tool-title" data-landmark="成员概况" tabIndex={-1}><ToolMark provider={m.spec.provider}/><div className="item-title">
        <strong>{executors[m.spec.provider] ?? tr('团队')}</strong><small>{m.spec.model ?? tr('执行器默认模型')}</small></div><Pill state={m.status}/></div>
      {state.runs.find((r: R) => r.id === m.root)?.status === 'draft' && (
        <button onClick={() => open('draft-config', m)}>{tr('配置成员工作目录与调用')}</button>
      )}
      <p>{m.spec.goal}</p>
      <small>{m.reason}</small>
      <div className="actions">
        {['draft', 'waiting_input'].includes(m.status) && (
          <button onClick={() => act('start', { id: m.id })}>{tr('派发任务')}</button>
        )}
        {['failed', 'cancelled', 'rework'].includes(m.status) && (
          <button onClick={() => act('retry', { id: m.id })}>{tr('重试为新运行')}</button>
        )}
        {!['succeeded', 'cancelled', 'failed', 'unknown'].includes(m.status) && (
          <button onClick={() => act('stop', { id: m.id })}>{tr('停止此成员')}</button>
        )}
      </div>
      <details>
        <summary>{tr('行为合同与输入')}</summary>
        <RecordView value={{goal:m.spec.goal,inputs:m.spec.inputKeys,targets:m.spec.targets,tools:m.spec.tools,
          预算:m.spec.limits,输出:m.spec.schema,文件与网络:tr('执行器内部范围未验证'),hash:m.spec.contractHash}}/>
      </details>
      <h3 data-landmark="会话记录" tabIndex={-1}>{tr('会话记录')} · {ss.length}</h3>
      {ss.map((s: R) => (
        <details key={s.id}>
          <summary>
            {executors[s.provider]} · {s.model ?? '默认模型'} ·{' '}
            {s.active ? tr('当前会话') : tr('历史会话')}
          </summary>
          <p className="muted">{s.native ?? '尚未建立原生会话'}</p>
          {m.spec.workspaceAccess === 'task-write' && (
            <p className="wrapped">
              {tr('工作目录')} · {s.workspace}
            </p>
          )}
          {s.identity && (
            <p className="muted">
              {s.identity.provider} · {s.identity.executor} {s.identity.version} ·{' '}
              {s.identity.authSource}
            </p>
          )}
          {state.turns
            .filter((t: R) => t.session === s.id)
            .map((t: R) => (
              <div key={t.id}>
                <Pill state={t.state} />
                {t.manifest?.call && (
                  <small>
                    {tr('本回合')} · {t.applied?.model ?? t.model ?? tr('执行器默认')} ·{' '}
                    {t.applied?.effort ?? t.manifest.call.effort ?? tr('会话默认')} ·{' '}
                    {skillName(t.manifest.call.skill)}
                    {t.manifest.call.goal ? ' · ' + t.manifest.call.goal : ''}
                  </small>
                )}
                <pre>{t.reply ?? '等待结果'}</pre>
                {t.applied && (
                  <details>
                    <summary>{tr('原生执行器回执')}</summary>
                    <RecordView value={t.applied}/>
                  </details>
                )}
                {!!t.manifest?.attachments?.length && (
                  <small>{t.manifest.attachments.map((f: R) => f.name).join(' · ')}</small>
                )}
                <details>
                  <summary>{tr('提供方上报的使用量')}</summary>
                  <RecordView value={t.usage ?? tr('未计量')}/>
                </details>
                <details>
                  <summary>{tr('实际输入清单')}</summary>
                  <RecordView value={t.manifest}/>
                </details>
              </div>
            ))}
        </details>
      ))}
      <h3 data-landmark="发送消息" tabIndex={-1}>{tr('发送消息')}</h3>
      <AttachmentPicker provider={m.spec.provider} value={files} set={setFiles} />
      <NextCall
        member={m}
        value={once}
        set={setOnce}
        workspace={ss.find((x: R) => x.active)?.workspace}
      />
      <label>
        {tr('发给此会话')}
        <textarea value={text} onChange={(e) => input(e.target.value)} />
      </label>
      <button className="primary"
        disabled={!text.trim()}
        data-disabled-reason={tr('请先填写消息。')}
        onClick={async () => {
          if (
            await act(
              ['succeeded', 'cancelled', 'failed'].includes(m.status) ? 'continue_session' : 'message',
              { id: m.id, body: text, call: once, attachments: files.length ? files : undefined },
            )
          ) {
            input('');
            setOnce({});
            setFiles([]);
          }
        }}
      >
        {['succeeded', 'cancelled', 'failed'].includes(m.status)
          ? tr('恢复原生会话并发送')
          : tr('发送定向消息')}
      </button>
      {m.status === 'running' &&
        m.spec.provider === 'codex' &&
        !Object.keys(once).length &&
        !files.length && (
          <button
            disabled={!text.trim()}
            data-disabled-reason={tr('请先填写补充指令。')}
            onClick={async () => {
              if (await act('steer', { id: m.id, body: text })) input('');
            }}
          >
            追加到活动回合
          </button>
        )}
      {m.status === 'unknown' && (
        <div className="grid">
          <label>
            {tr('核对依据')}
            <input value={basis} onChange={(e) => reason(e.target.value)} />
          </label>
          <button
            disabled={!basis.trim()}
            data-disabled-reason={tr('请先填写核对依据。')}
            onClick={() => act('reconcile', { id: m.id, decision: 'failed', reason: basis })}
          >
            {tr('记录核对结果')}
          </button>
        </div>
      )}
      <h3 data-landmark="共享与调整" tabIndex={-1}>{tr('共享与调整')}</h3>
      <details>
        <summary>{tr('定向共享字段')}</summary>
        <div className="form">
          <label>
            {tr('接收成员')}
            <select value={target} onChange={(e) => recipient(e.target.value)}>
              <option value="">{tr('选择成员')}</option>
              {state.runs
                .filter((r: R) => r.root === m.root && r.kind === 'agent' && r.id !== m.id)
                .map((r: R) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {tr('共享字段')}
            <select
              multiple
              value={keys}
              onChange={(e) => fields([...e.target.selectedOptions].map((o) => o.value))}
            >
              {m.spec.inputKeys
                .filter((k: string) => Object.hasOwn(m.spec.inputs, k))
                .map((k: string) => (
                  <option key={k}>{k}</option>
                ))}
            </select>
          </label>
          <button
            disabled={!target || !keys.length}
            data-disabled-reason={tr(!target ? '请先选择接收成员。' : '请至少选择一个共享字段。')}
            onClick={() => act('share', { from: m.id, to: target, keys })}
          >
            {tr('授权并投递所选字段')}
          </button>
        </div>
      </details>
      {state.artifacts
        .filter((a: R) => a.run === m.id)
        .map((a: R) => (
          <details key={a.id}>
            <summary>
              {a.name} · v{a.version} · {a.status}
            </summary>
            <ArtifactInfo item={a} act={act} />
          </details>
        ))}
      <details>
        <summary>{tr('移交与替换')}</summary>
        <div className="grid pad">
          <label>
            {tr('替换执行器')}
            <select
              value={provider}
              onChange={(e) => {
                set(e.target.value);
                setReplacementModel('');
                setReplacementWorkspace(undefined);
              }}
            >
              {Object.entries(executors).map(([k, v]) => (
                <option key={k} value={k}>
                  {tr(v)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr('模型')}
            <input
              value={replacementModel}
              onChange={(e) => setReplacementModel(e.target.value)}
              placeholder={tr('执行器默认')}
            />
          </label>
          <MemberWorkspace
            provider={provider}
            value={replacementWorkspace}
            set={setReplacementWorkspace}
            projects={state.projects}
            taskProject={currentChoice(state.runs.find((r: R) => r.id === m.root))}
            act={act}
          />
          <label>
            {tr('移交的产物版本')}
            <select
              multiple
              value={handoff}
              onChange={(e) => share([...e.target.selectedOptions].map((o) => o.value))}
            >
              {state.artifacts
                .filter((a: R) => a.run === m.id)
                .map((a: R) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · v{a.version}
                  </option>
                ))}
            </select>
          </label>
          <button
            onClick={async () => {
              if (
                await act('replace', {
                  id: m.id,
                  provider,
                  model: replacementModel.trim() || undefined,
                  workspace: replacementWorkspace,
                  artifacts: handoff,
                })
              )
                close();
            }}
          >
            {tr('建立新会话并移交')}
          </button>
        </div>
      </details>
    </div>
  );
}

function ProviderLocation({
  provider,
  act,
}: {
  provider: string;
  act: (a: string, d: R) => Promise<any>;
}) {
  const [path, set] = useState('');
  return (
    <details>
      <summary>{tr('执行器路径')}</summary>
      <label>
        {tr('原版 CLI 绝对路径')}
        <input value={path} onChange={(e) => set(e.target.value)} placeholder={tr('留空时自动发现')} />
      </label>
      <button onClick={() => act('provider_path', { provider, path })}>{tr('保存路径')}</button>
    </details>
  );
}

function BranchInfo({ item, act, done }: { item: R; act: (a: string, d: R) => Promise<any>; done: (id: string) => void }) {
  const [points, setPoints] = useState<CheckpointKind[]>(item.checkpoints ?? []), [busy, setBusy] = useState(false);
  return <div className="form"><p>{tr('选定输入将生成新的分支草稿，原运行和产物保留。只有显式启动新分支才会调用模型。')}</p><CheckpointPicker value={points} onChange={setPoints} /><button className="primary" disabled={busy} data-disabled-reason={tr('正在创建草稿，请稍候。')} onClick={async () => { setBusy(true); try { const result = await act('branch', { id: item.id, event: item.event, checkpoints: points, start: false }); if (result) done(result.id); } finally { setBusy(false); } }}>{tr('创建分支草稿')}</button></div>;
}
