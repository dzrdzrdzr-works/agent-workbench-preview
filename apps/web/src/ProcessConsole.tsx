import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ReactFlow, Background, Controls, MarkerType } from '@xyflow/react';
import { Activity, ArrowRight, Check, ChevronRight, Clock3, GitBranch, History, KeyRound, ListTree, Pause, Play, Radio, ShieldCheck, Square, Users } from 'lucide-react';
import { api, executors, formatTime, statusText, type RecordData as R } from './api.ts';
import { checkpointKinds, checkpointLabels, type CheckpointKind, type ProcessStep } from '../../../packages/contracts/process.ts';
import { layout } from '../../../packages/domain/trace.ts';
import { ToolMark } from './Interface.tsx';
import { RecordView } from './RecordView.tsx';
import { tr } from './locale.ts';
import { help } from './ControlHints.tsx';
import { ResizeHandle, usePanelSize, usePanelBounds, clampSize } from './ResizeHandle.tsx';
import type { ProcessMemberLink } from '../../../packages/domain/process-hierarchy.ts';

const states: Record<string, string> = { planned: '计划，尚未执行', prepared: '输入已准备', requested: '已请求，待确认', confirmed: '已确认', no_change: '目标已结束，未新增效果', started: '执行中', updated: '更新中', completed: '已结束', failed: '失败', cancelled: '受管执行已停止', processing: '执行中', dispatching: '已派发', waiting: '等待处理', allowed: '已放行', denied: '已拒绝', expired: '已过期', rejected: '已拒绝', unknown: '待核对', deferred: '未派发，已排队', persisted: '已持久化', recorded: '已记录', history: '历史快照' };
const kinds: Record<string, string> = { turn: '模型回合', native_tool: '原生工具', workbench_tool: '工作台工具', message: '成员消息', artifact: '产物', gate: '检查点', permission: '原生审批', control: '控制回执', reported: '成员自报', event: '事实记录', plan: '配置计划' };
const actionNames: Record<string, string> = { pause: '暂停后续派发', resume: '恢复派发', stop: '请求停止受管执行', steer: '追加到活动回合', message: '发送后续指令', amend: '应用后续设置', replace: '选材替换成员', retry: '创建重试草稿', reconcile: '记录核对结果' };
const historyReason = '正在查看历史。切回实时运行后可修改。';
const pill = (state: string) => <span className={'pill state-pill ' + state}><i aria-hidden="true"/>{tr(states[state] ?? statusText[state] ?? state)}</span>;
function Value({ value, empty = '未上报或未记录' }: { value: any; empty?: string }) {
  if (value === undefined || value === null || value === '') return <p className="process-missing">{tr(empty)}</p>;
  return typeof value==='string'?<pre className="process-value">{value}</pre>:<RecordView value={value}/>;
}
export function CheckpointPicker({ value, onChange, disabled = false }: { value: CheckpointKind[]; onChange: (v: CheckpointKind[]) => void; disabled?: boolean }) {
  return <div className="checkpoint-options">{checkpointKinds.map(kind => <label key={kind}><input type="checkbox" checked={value.includes(kind)} disabled={disabled} {...help('启用后，运行到此检查点会等待你的批准。',historyReason)} onChange={e => onChange(e.target.checked ? [...value, kind] : value.filter(v => v !== kind))} />{tr(checkpointLabels[kind])}</label>)}</div>;
}
export function ProcessConsole({ root, act, open, composer, composerDirty = false, composerSize, setComposerSize, resetComposerSize, inspector = true, onHistoryChange }: { root: R; act: (action: string, data: R) => Promise<any>; open: (name: string, data?: R) => void; composer: ReactNode; composerDirty?: boolean; composerSize: number; setComposerSize: (size: number) => void; resetComposerSize: () => void; inspector?: boolean; onHistoryChange: (history: boolean) => void }) {
  const [memberSize, setMemberSize, resetMemberSize] = usePanelSize('processMembers', 150, 360);
  const [inspectorSize, setInspectorSize, resetInspectorSize] = usePanelSize('processInspector', 250, 520);
  const [columnsBounds, bounds] = usePanelBounds();
  const [filtersBounds, filtersSize] = usePanelBounds();
  const [noteBounds, noteSize] = usePanelBounds();
  const totalWidth = bounds.width || 1100;
  const membersVisible = !inspector || totalWidth >= 720;
  const membersMax = Math.max(150, Math.min(360, totalWidth - (inspector ? 250 + 24 : 12) - 260));
  const memberWidth = clampSize(memberSize, 150, membersMax);
  const inspectorMax = Math.max(250, Math.min(520, totalWidth - (membersVisible ? memberWidth + 24 : 12) - 260));
  const composerMax = Math.max(100, Math.min(600, (bounds.height || 500) - (filtersSize.height || 62) - (noteSize.height || 41) - 84));
  const [at, setAt] = useState<number | undefined>(), [selectedId, select] = useState(''), [follow, setFollow] = useState(true), [member, setMember] = useState(''), [kind, setKind] = useState(''), [graph, showGraph] = useState(false);
  const [chosen, choose] = useState<Record<string, { generation: number; contract: string }>>({}), [scope, setScope] = useState('member'), [detailTab, setDetailTab] = useState('process');
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState<R[]>([]), [body, setBody] = useState(''), [points, setPoints] = useState<CheckpointKind[]>([]), [policyOpen, setPolicyOpen] = useState(false);
  const [goal, setGoal] = useState(''), [model, setModel] = useState(''), [effort, setEffort] = useState(''), [tools, setTools] = useState<string[]>([]), [targets, setTargets] = useState<string[]>([]), [keys, setKeys] = useState<string[]>([]), [inputEdits, setInputEdits] = useState<Record<string, string>>({});
  const [composeOpen, setComposeOpen] = useState(false);
  const composeContext = useRef({ root: root.id, status: root.status });
  const [hierarchyView, setHierarchyView] = useState(true);
  const q = useQuery<R>({ queryKey: ['process', root.id, at ?? 'live'], queryFn: () => api('process/' + encodeURIComponent(root.id) + (at === undefined ? '' : '?at=' + at)), refetchInterval: at === undefined ? 2000 : false, retry: false });
  const data = q.data, steps: ProcessStep[] = data?.steps ?? [], runs: R[] = data?.runs ?? [];
  const hierarchy: ProcessMemberLink[] = data?.hierarchy ?? runs.filter(r => r.parent).map(r => ({ run: r.id, parent: r.parent, depth: 0, basis: 'contains', requestCount: 0 }));
  const orderedRuns: (R & { presentation: ProcessMemberLink })[] = hierarchy.flatMap(link => { const member = runs.find(r => r.id === link.run); return member ? [{ ...member, presentation: link }] : []; });
  const selected = steps.find(s => s.id === selectedId) ?? steps.find(s => s.kind === 'gate' && s.state === 'waiting') ?? steps.at(-1);
  const run = runs.find(r => r.id === selected?.run) ?? runs.find(r => r.id === root.id);
  const readonly = !!data?.readOnly;
  const feedbackRows = feedback.map(row => ({ ...row, ...(data?.controls ?? []).find((receipt: R) => receipt.id === row.id) }));
  const stale = !!selected && !!run && selected.generation !== run.generation;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { onHistoryChange(at !== undefined); return () => onHistoryChange(false); }, [at, onHistoryChange]);
  useEffect(() => { setAt(undefined); select(''); setFollow(true); choose({}); setMember(''); setFeedback([]); setScope('member'); setPolicyOpen(false); setHierarchyView(true); }, [root.id]);
  useEffect(() => {
    const changed = composeContext.current.root !== root.id || composeContext.current.status !== root.status;
    if (changed) setComposeOpen(composerDirty);
    else if (composerDirty) setComposeOpen(true);
    composeContext.current = { root: root.id, status: root.status };
  }, [root.id, root.status, composerDirty]);
  useEffect(() => {
    if (!data) return;
    if (!policyOpen) setPoints(data.root.checkpoints ?? []);
    if (follow || !steps.some(s => s.id === selectedId)) {
      const next = steps.find(s => ['gate', 'permission'].includes(s.kind) && s.state === 'waiting') ?? (steps.every(s => !s.turn) ? steps.find(s => s.kind === 'plan') : steps.at(-1));
      if (next) { if (next.id !== selectedId && ['gate', 'permission', 'plan'].includes(next.kind)) setDetailTab(next.kind === 'plan' ? 'input' : 'control'); select(next.id); }
    }
  }, [data, follow, policyOpen, selectedId, steps]);
  useEffect(() => { if (follow) list.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' }); }, [selectedId, follow]);
  useEffect(() => {
    setGoal(run?.spec.goal ?? ''); setModel(run?.spec.model ?? ''); setEffort(run?.spec.callDefaults?.effort ?? ''); setTools(run?.spec.tools ?? []); setTargets(run?.spec.targets ?? []); setKeys(run?.spec.inputKeys ?? []); setInputEdits({});
  }, [run?.id, run?.generation]);
  useEffect(() => { setBody(''); }, [run?.id]);
  const filtered = steps.filter(s => (!member || s.run === member) && (!kind || s.kind === kind));
  const selectStep = (id: string) => { const kind = steps.find(s => s.id === id)?.kind; select(id); setFollow(false); setDetailTab(kind === 'plan' ? 'input' : ['gate', 'permission'].includes(kind ?? '') ? 'control' : 'process'); };
  function targetsForControl() {
    if (scope === 'team') return { scope: 'team', generation: data!.root.generation, tree: data!.root.tree };
    if (scope === 'selected') return { scope: 'selected', targets: Object.entries(chosen).map(([id, value]) => ({ id, ...value })) };
    return { scope: 'selected', targets: run ? [{ id: run.id, generation: selected?.generation ?? run.generation, contract: run.spec.contractHash }] : [] };
  }
  async function control(action: string, extra: R = {}, exactRun = false) {
    if (busy || readonly || !data) return;
    setBusy(true); setFeedback([]);
    try {
      const target = exactRun && run ? { scope: 'selected', targets: [{ id: run.id, generation: selected?.generation ?? run.generation, contract: run.spec.contractHash }] } : targetsForControl();
      const result = await act('process_control', { root: root.id, action, ...target, body, ...extra, view: 'live' });
      if (result) setFeedback((result.results ?? []).map((row: R) => ({ ...row, action })));
      await q.refetch();
    } finally { setBusy(false); }
  }
  const options = run?.actions ?? {};
  const readReason = readonly ? historyReason : undefined;
  const busyReason = busy ? '正在处理请求，请稍候。' : undefined;
  const controlBlock = readReason ?? busyReason ?? (stale ? '当前步骤属于旧世代，请选择该成员的最新步骤。' : undefined);
  const actionOption = (action: string) => scope === 'team' ? runs.find(r => r.id === root.id)?.actions?.[action] : options[action];
  const actionBlock = (action: string) => {
    if (controlBlock) return controlBlock;
    if (scope === 'selected') return Object.keys(chosen).length ? undefined : '请先勾选要操作的成员。';
    const option = actionOption(action);
    return option?.enabled === true ? undefined : option?.reason || '当前步骤没有此操作入口。';
  };
  const edges = (data?.links ?? []).filter((e: R) => filtered.some(s => s.id === e.source) && filtered.some(s => s.id === e.target));
  const graphIds = new Set([selected?.id, ...edges.filter((edge: R) => edge.source === selected?.id || edge.target === selected?.id).flatMap((edge: R) => [edge.source, edge.target])]);
  const graphSteps = filtered.filter(step => graphIds.has(step.id));
  const graphEdges = edges.filter((edge: R) => graphIds.has(edge.source) && graphIds.has(edge.target));
  const diagramNodes = graph ? layout(graphSteps.map(s => ({ id: s.id, label: s.title })), graphEdges.map((e: R) => ({ ...e, id: e.source + e.target }))).map(n => ({ ...n, style: { width: 190, borderRadius: 9, fontSize: 14, color: 'var(--ink)', background: 'var(--paper)', border: '1px solid var(--line)' } })) : [];
  return <section className={'process-console ' + (inspector ? '' : 'inspector-hidden')} aria-label={tr('执行过程控制台')}>
    <div className="process-toolbar">
      <div className="row"><Radio size={16} /><strong>{tr(readonly ? '只读历史过程' : '执行过程')}</strong>{data && <small>{tr('工作台已派发')} {data.managedDispatches} · {tr('等待检查点')} {data.pendingGates}</small>}</div>
      <div className="actions">
        <button onClick={() => { setAt(at === undefined ? data?.lastSeq : undefined); setFollow(false); }}><History size={15} />{tr(at === undefined ? '查看历史' : '返回当前')}</button>
        <button onClick={() => { if (graph) setHierarchyView(false); showGraph(!graph); }}>{graph ? <Activity size={15} /> : <GitBranch size={15} />}{tr(graph ? '步骤列表' : '因果关联')}</button>
        <button onClick={() => { setPolicyOpen(!policyOpen); if (data) setPoints(data.root.checkpoints ?? []); }}><ShieldCheck size={15} />{tr('检查点')}</button>
      </div>
    </div>
    {q.error && <div className="notice" role="alert">{q.error.message}</div>}
    {!data && <div className="empty">{tr('正在读取持久过程记录…')}</div>}
    {data && <>
      {policyOpen && <div className="process-policy panel pad">
        <div><strong>{tr('按规则自动执行，在指定位置等待你')}</strong><p>{tr('这些检查点由工作台强制执行。原生工具只有执行器提出审批时，才能逐次批准或拒绝。')}</p></div>
        <CheckpointPicker value={points} onChange={setPoints} disabled={readonly} />
        <div className="actions"><button disabled={!data.root.canConfigure || readonly || busy} {...help('把所选检查点保存到本次运行的草稿。',readReason ?? busyReason ?? '任务已进入执行。可创建分支草稿来设置新的检查点。')} onClick={async () => { setBusy(true); try { await act('process_checkpoints', { id: root.id, checkpoints: points }); await q.refetch(); } finally { setBusy(false); } }}>{tr('保存本次检查点')}</button>
          {!data.root.canConfigure && <button disabled={readonly || busy} data-disabled-reason={tr(readReason ?? busyReason ?? '')} onClick={() => open('branch', { id: root.id, checkpoints: points })}>{tr('按这些检查点创建分支草稿')}</button>}</div>
        {!data.root.canConfigure && <small>{tr('当前合同已进入执行。检查点变更用于新的分支，已有调用和历史保持原版本。')}</small>}
      </div>}
      {readonly && <div className="process-history-bar"><strong>{tr('只读历史：不会调用模型或工具，控制操作已禁用')}</strong><label>{tr('历史游标')} #{at}<input aria-label={tr('过程历史游标')} type="range" min={data.firstSeq} max={data.lastSeq} value={at} onChange={e => { setAt(Number(e.target.value)); setFollow(false); }} /></label></div>}
      <div className="process-columns" ref={columnsBounds}>
        <aside className="panel process-members" aria-label={tr('本次团队')} style={{ width: memberWidth, display: membersVisible ? undefined : 'none' }}>
          <div className="cardhead"><h3><Users size={16} />{tr('本次团队')}</h3><small>{runs.filter(r => r.kind === 'agent').length}</small></div>
          <button className={'process-team-choice ' + (!member ? 'active' : '')} onClick={() => setMember('')}><ListTree size={15} />{tr('全部过程')}</button>
          {orderedRuns.map(r => <div className={'member process-member ' + (member === r.id ? 'active' : '')} key={r.id} style={{ marginLeft: Math.min(3, r.presentation.depth) * 12 }}>
            <div className="process-member-head">{r.kind === 'agent' && <input aria-label={tr('选择成员') + ' ' + r.name} type="checkbox" disabled={readonly} {...help('把此成员加入批量操作的目标。',historyReason)} checked={!!chosen[r.id]} onChange={e => choose(previous => { const next = { ...previous }; if (e.target.checked) next[r.id] = { generation: r.generation, contract: r.spec.contractHash }; else delete next[r.id]; return next; })} />}
              <button onClick={() => { setMember(r.id); const node = steps.filter(s => s.run === r.id).at(-1); if (node) selectStep(node.id); }}>{r.name}</button></div>
            <div className="member-provider"><ToolMark provider={r.spec.provider} small/><small>{r.kind === 'agent' ? executors[r.spec.provider] ?? tr('未记录') : tr('子团队')}</small></div>{pill(r.status)}
            {r.kind === 'agent' && <small className="member-model">{r.spec.model || tr(readonly ? '未记录' : '执行器默认模型')}</small>}
            {r.presentation.depth > 0 && <small className="member-parent">↳ {runs.find(parent => parent.id === r.presentation.parent)?.name}</small>}
            {r.reason && <small>{r.reason}</small>}
            <small className="path-text member-directory" title={r.spec.workspace?.binding?.directory}>{r.spec.workspace?.binding?.directory ?? tr('独立目录')}</small>
            <button className="text-button" disabled={readonly} data-disabled-reason={tr(historyReason)} onClick={() => open('member', r)}>{tr('任务详情')}<ArrowRight size={12} /></button>
          </div>)}
          {Object.keys(chosen).length > 0 && <div className="process-selection"><strong>{tr('已选择')} {Object.keys(chosen).length}</strong><button onClick={() => { setScope('selected'); setDetailTab('control'); }}>{tr('控制所选成员')}</button><button className="text-button" onClick={() => choose({})}>{tr('清除选择')}</button></div>}
        </aside>
        {membersVisible && <ResizeHandle label="调整成员栏宽度" value={memberWidth} min={150} max={membersMax} onChange={setMemberSize} onReset={resetMemberSize} />}
        <section className="panel process-main">
          <div className="process-filters" ref={filtersBounds}><button onClick={() => { setHierarchyView(graph || !hierarchyView); showGraph(false); }}><ListTree size={15} />{tr(graph || !hierarchyView ? '成员层级' : '步骤列表')}</button><select aria-label={tr('过程类型')} value={kind} onChange={e => setKind(e.target.value)}><option value="">{tr('全部步骤')}</option>{Object.entries(kinds).map(([key, value]) => <option key={key} value={key}>{tr(value)}</option>)}</select><button onClick={() => setFollow(!follow)} className={follow ? 'on' : ''}>{follow && <Check size={14} />}{tr('跟随当前')}</button></div>
          {graph ? <div className="process-graph"><ReactFlow nodes={diagramNodes} edges={graphEdges.map((e: R, i: number) => ({ ...e, id: String(i), label: e.kind, markerEnd: { type: MarkerType.ArrowClosed }, labelStyle: { fontSize: 14 } }))} nodesDraggable={false} nodesConnectable={false} minZoom={1} fitView fitViewOptions={{ minZoom: 1, maxZoom: 1 }} onNodeClick={(_, n) => selectStep(n.id)}><Background /><Controls showInteractive={false} /></ReactFlow></div> : <div className="process-step-list" ref={list}>
            {hierarchyView ? <AgentHierarchy root={root.id} hierarchy={hierarchy} runs={runs} steps={steps.filter(s => !kind || s.kind === kind)} selected={selected} onSelect={selectStep} onSteps={id => { setMember(id); setHierarchyView(false); setFollow(false); }} readonly={readonly} onAccount={member => { const step = steps.filter(step => step.run === member.id).at(-1); if (step) selectStep(step.id); open('account-switch', { id: member.id, root: root.id }); }} /> : <>
            {!filtered.length && <div className="empty"><Clock3 /><h3>{tr('尚无该类过程记录')}</h3><p>{tr('没有实际事件的步骤不会显示为已经执行。')}</p></div>}
            {filtered.map(step => <button key={step.id} aria-current={selected?.id === step.id ? 'step' : undefined} className={'process-step ' + (selected?.id === step.id ? 'active' : '')} onClick={() => selectStep(step.id)}>
              <span className={'process-step-dot ' + step.state} /><div><div className="process-step-heading"><span>{tr(kinds[step.kind] ?? step.kind)}</span><time>{step.started ? formatTime(step.started) : tr('未执行')}</time></div><strong>{step.kind === 'gate' ? tr(checkpointLabels[step.details.kind as CheckpointKind]) : step.title}</strong><div className="process-step-meta">{pill(step.state)}<small>{runs.find(r => r.id === step.run)?.name}</small><small>{tr('世代')} {step.generation}</small></div>{step.summary && <p>{step.summary}</p>}</div><ChevronRight size={15} />
            </button>)}</>}
          </div>}
          <div className="process-window-note" ref={noteBounds}><small>{data.windowLimited ? tr('当前为有限事件窗口，可用历史游标查看更早记录。') : tr('仅展示实际记录及明确标注的配置计划。')}</small></div>
          {composeOpen && <ResizeHandle label="调整聊天输入区高度" axis="y" direction={-1} value={clampSize(composerSize, 100, composerMax)} min={100} max={composerMax} onChange={setComposerSize} onReset={resetComposerSize} />}
          <details className="process-compose" style={composeOpen ? { height: clampSize(composerSize, 100, composerMax) } : undefined} open={composeOpen} onToggle={e => setComposeOpen(e.currentTarget.open)}><summary>{tr(composerDirty ? '与团队沟通 · 有未发送内容' : '与团队沟通')}</summary>{readonly ? <p className="process-missing">{tr('历史视图只读，返回当前后才能发送消息。')}</p> : composer}</details>
        </section>
        {inspector && <><ResizeHandle label="调整详情栏宽度" direction={-1} value={clampSize(inspectorSize, 250, inspectorMax)} min={250} max={inspectorMax} onChange={setInspectorSize} onReset={resetInspectorSize} /><aside className="panel process-inspector" style={{ width: clampSize(inspectorSize, 250, inspectorMax) }} aria-label={tr('步骤详情与控制')}>
          <div className="cardhead"><h3>{tr('步骤详情与控制')}</h3>{selected && pill(selected.state)}</div>
          {selected ? <div className="process-inspector-scroll">
            <div className="process-detail-title"><strong>{selected.kind === 'gate' ? tr(checkpointLabels[selected.details.kind as CheckpointKind]) : selected.title}</strong><small>{selected.source}</small>{selected.ended && <small>{tr('终态记录于')} {formatTime(selected.ended)}</small>}</div>
            <div className="tabs">{Object.entries({ input: '输入', process: '过程', result: '结果', control: '控制' }).map(([key, label]) => <button key={key} className={detailTab === key ? 'on' : ''} onClick={() => setDetailTab(key)}>{tr(label)}</button>)}</div>
            {detailTab === 'input' && <StepInput step={selected.kind === 'gate' && selected.details.kind === 'before_dispatch' ? steps.find(s => s.id === 'turn:' + selected.turn) ?? selected : selected} />}
            {detailTab === 'process' && <div className="process-detail-section"><p>{data.notice}</p>{run?.observation && !readonly && <div className="process-observation"><span>{tr('当前运行时持有执行句柄')}：{run.observation.runtimeOwnsHandle ? tr('是') : tr('否')}</span><span>{tr('调度器心跳')}：{run.observation.leaseHeartbeat ? formatTime(run.observation.leaseHeartbeat) : tr('未上报')}</span><span>{tr('最近公开进展')}：{run.observation.providerActivity ? formatTime(run.observation.providerActivity) : tr('未上报')}</span>{run.observation.quiet && <strong>{tr('公开进展待核查；沉默不等于失败')}</strong>}</div>}
              {selected.details.command && <><h3>{tr('命令')}</h3><Value value={selected.details.command} /></>}
              {selected.details.changes && <><h3>{tr('执行器上报的变更')}</h3><Value value={selected.details.changes} /></>}
              {selected.details.locations && <><h3>{tr('执行器上报的位置')}</h3><Value value={selected.details.locations} /></>}
              {selected.kind === 'control' && <><h3>{tr('控制回执')}</h3><Value value={selected.details.result} /></>}
              {selected.kind === 'reported' && <strong>{tr('这是成员自报，不等于程序验收或执行器事实。')}</strong>}
              {(data.links ?? []).filter((edge: R) => edge.source === selected.id || edge.target === selected.id).map((edge: R, i: number) => <button className="process-related" key={i} onClick={() => { const other = edge.source === selected.id ? edge.target : edge.source; selectStep(other); }}>{edge.kind}<ArrowRight size={14} />{steps.find(s => s.id === (edge.source === selected.id ? edge.target : edge.source))?.title}</button>)}
              <details><summary>{tr('当前执行器的过程覆盖')}</summary>{(data.coverage ?? []).filter((entry: R) => entry.run === run?.id).slice(-1).map((entry: R, i: number) => <div key={i}><p>{entry.protocol}</p><h3>{tr('公开可观测范围')}</h3><Value value={entry.observable} /><h3>{tr('审批能力与限制')}</h3><p>{entry.nativeApproval}</p><Value value={entry.limitations} /></div>)}{!(data.coverage ?? []).some((entry: R) => entry.run === run?.id) && <p>{tr('尚无此执行器的本次过程覆盖回执，不能把配置计划算成实测。')}</p>}</details>
              <details><summary>{tr('记录字段与来源')}</summary><Value value={selected.details} /><small>{tr('事件')}：{selected.event ?? tr('尚无事实事件')}</small></details>
            </div>}
            {detailTab === 'result' && <div className="process-detail-section"><h3>{tr('输出或工具回执')}</h3><Value value={selected.details.output ?? selected.details.receipt ?? selected.details.result} />{selected.kind === 'artifact' && <><p>{tr('产物版本')} {selected.details.version}</p><Value value={selected.details.validations} /><button onClick={() => open('artifact', { id: selected.details.artifact, hash: selected.details.hash, status: selected.state })}>{tr('查看产物内容')}</button>{selected.state === 'approval' && run?.spec.approval && <button disabled={!!controlBlock} data-disabled-reason={controlBlock && tr(controlBlock)} onClick={() => control('approve', { artifact: selected.details.artifact, hash: selected.details.hash }, true)}>{tr('批准当前产物版本')}</button>}</>}{selected.details.exitCode !== undefined && <p>{tr('实际退出码')}：{selected.details.exitCode ?? tr('未上报')}</p>}</div>}
            {detailTab === 'control' && <div className="process-detail-section process-action-panel">
              {readonly && <div className="notice">{tr('历史视图只读，不能对过去的步骤发送控制。')}</div>}
              {stale && <div className="notice">{tr('该步骤属于旧世代，不能控制新会话。可以建立显式分支。')}</div>}
              {selected.kind === 'gate' && <div className="process-gate-actions"><p>{tr('该动作尚未执行，放行或拒绝只作用于此检查点。')}</p>{selected.details.kind === 'before_dispatch' ? <button onClick={() => setDetailTab('input')}>{tr('先查看本次显式输入')}</button> : <CandidateInput value={selected.details.input} />}</div>}
              {selected.kind === 'permission' && <div className="process-gate-actions"><p>{tr('只回答执行器当前提出的请求，不扩大持久权限；工具执行结果另看后续回执。')}</p><Value value={selected.details.locations} /></div>}
              {!['gate', 'permission'].includes(selected.kind) && <p>{tr('此步骤没有独立审批入口。下面的动作作用于成员或团队，不能伪装为任意原生工具的单步暂停。')}</p>}
              <label>{tr('控制作用域')}<select value={scope} disabled={readonly} {...help('选择把动作应用到当前成员、勾选的成员或整个团队。',historyReason)} onChange={e => setScope(e.target.value)}><option value="member">{tr('当前步骤所属成员')}</option><option value="selected">{tr('所选成员')} ({Object.keys(chosen).length})</option><option value="team">{tr('整个团队')}</option></select></label>
              <p>{tr('操作前服务端再次核对世代、合同、租约与实际句柄；批量操作分别报告各目标结果。')}</p>
              <div className="process-control-buttons">{(['pause', 'resume', 'stop'] as const).map(action => {
                const blocked = actionBlock(action);
                return <button key={action} disabled={!!blocked} {...help(scope === 'member' ? options[action]?.reason ?? actionNames[action] : '逐目标核验后执行',blocked)} onClick={() => control(action)}>{action === 'pause' ? <Pause size={14} /> : action === 'resume' ? <Play size={14} /> : <Square size={14} />}{tr(actionNames[action])}</button>;
              })}</div>
              {scope === 'member' && <>
                {run?.kind === 'agent' && <button disabled={!!controlBlock} {...help('选择此成员的账号，并预览要移交的新会话材料。',controlBlock)} onClick={() => open('account-switch', { id: run.id, root: root.id })}><KeyRound size={14} />{tr('账号选择与任务续接')}</button>}
                <label>{tr('补充指令或核对依据')}<textarea value={body} onChange={e => setBody(e.target.value)} /></label>
                <button disabled={!!actionBlock('steer') || !body.trim()} {...help(options.steer?.reason ?? '追加到活动回合',actionBlock('steer') ?? '请先填写补充指令。')} onClick={() => control('steer', selected.turn ? { turn: selected.turn } : {})}>{tr('追加到活动回合')}</button>
                <button disabled={!!controlBlock || !body.trim()} {...help('把补充指令排入此成员的后续模型调用。',controlBlock ?? '请先填写补充指令。')} onClick={() => control('message')}>{tr('发送为后续调用')}</button>
                {run?.status === 'unknown' && <button disabled={readonly || busy || !body.trim()} data-disabled-reason={tr(readReason ?? busyReason ?? '请先填写核对依据。')} onClick={() => control('reconcile', { decision: 'failed' })}>{tr('记录人工核对并等待显式重试')}</button>}
                {['failed', 'cancelled', 'rework'].includes(run?.status) && <button disabled={!!controlBlock} data-disabled-reason={controlBlock && tr(controlBlock)} onClick={() => control('retry')}>{tr('创建重试草稿')}</button>}
                <details><summary>{tr('调整后续输入与边界')}</summary><p>{options.amend?.reason}</p><label>{tr('后续目标')}<textarea value={goal} onChange={e => setGoal(e.target.value)} /></label><div className="twocol"><label>{tr('模型 ID')}<input value={model} onChange={e => setModel(e.target.value)} /></label><label>{tr('推理档位')}<input value={effort} onChange={e => setEffort(e.target.value)} /></label></div>
                  <h3>{tr('工作台工具允许范围')}</h3>{(run?.spec.tools ?? []).map((tool: string) => <label className="process-check" key={tool}><input type="checkbox" checked={tools.includes(tool)} onChange={e => setTools(e.target.checked ? [...tools, tool] : tools.filter(x => x !== tool))} />{tool}</label>)}
                  <h3>{tr('允许联系的成员')}</h3>{(run?.spec.targets ?? []).map((target: string) => <label className="process-check" key={target}><input type="checkbox" checked={targets.includes(target)} onChange={e => setTargets(e.target.checked ? [...targets, target] : targets.filter(x => x !== target))} />{target}</label>)}
                  <h3>{tr('允许输入字段')}</h3>{(run?.spec.inputKeys ?? []).map((key: string) => <div key={key}><label className="process-check"><input type="checkbox" checked={keys.includes(key)} onChange={e => setKeys(e.target.checked ? [...keys, key] : keys.filter(x => x !== key))} />{key}</label><input aria-label={tr('覆盖输入字段') + ' ' + key} disabled={!keys.includes(key)} data-disabled-reason={tr('请先勾选此输入字段。')} value={inputEdits[key] ?? ''} placeholder={tr('留空保持原值；输入新值只影响新会话')} onChange={e => setInputEdits(v => ({ ...v, [key]: e.target.value }))} /></div>)}
                  <p>{tr('当前成员进入新世代和干净会话，不继承原生历史；既有预算不重置。只允许收紧范围，扩大权限需重新配置任务。')}</p>
                  <button disabled={!!actionBlock('amend') || !goal.trim()} {...help(options.amend?.reason ?? '按新世代应用后续设置',actionBlock('amend') ?? '请先填写成员的后续目标。')} onClick={() => control('amend', { change: { goal, tools, targets, inputKeys: keys, inputs: Object.fromEntries(Object.entries(inputEdits).filter(([key, value]) => keys.includes(key) && value !== '')), call: { ...(model ? { model } : {}), ...(effort ? { effort } : {}) } } })}>{tr('按新世代应用后续设置')}</button>
                </details>
                <details><summary>{tr('选材替换成员')}</summary><Replacement run={run} readonly={readonly || busy || stale || !options.replace?.enabled} onReplace={change => control('replace', { change })} artifacts={steps.filter(s => s.kind === 'artifact' && s.run === run?.id && ['accepted', 'published'].includes(s.state))} /></details>
              </>}
              {selected.event && <button disabled={readonly ? false : busy} data-disabled-reason={busyReason && tr(busyReason)} onClick={() => open('branch', { id: root.id, event: selected.event, checkpoints: data.root.checkpoints })}><GitBranch size={14} />{tr('从此记录创建分支草稿')}</button>}
              {feedbackRows.length > 0 && <div className="process-feedback" role="status">{feedbackRows.map(result => <div key={result.id}><strong>{runs.find(r => r.id === result.run)?.name ?? result.run}</strong>{pill(result.state)}<Value value={result.result} />{result.action === 'retry' && result.result?.id && result.result.id !== result.run && <button onClick={() => open('process-run', { id: result.result.id })}>{tr('打开新运行')}</button>}</div>)}</div>}
            </div>}
          </div> : <div className="empty">{tr('选择一个步骤，查看依据与可用操作。')}</div>}
          {selected?.kind === 'gate' && <div className="process-decision-footer"><button className="primary" disabled={readonly || busy || !selected.details.canRespond} data-disabled-reason={tr(readReason ?? busyReason ?? '此检查点已处理或已失效。')} onClick={() => control('gate', { gate: selected.details.gate, decision: 'allowed' }, true)}>{tr('放行本次检查点')}</button><button disabled={readonly || busy || !selected.details.canRespond} data-disabled-reason={tr(readReason ?? busyReason ?? '此检查点已处理或已失效。')} onClick={() => control('gate', { gate: selected.details.gate, decision: 'denied' }, true)}>{tr('拒绝本次检查点')}</button></div>}
          {selected?.kind === 'permission' && <div className="process-decision-footer">{selected.details.options?.map((option: R) => <button key={option.optionId} className={option.kind === 'allow_once' ? 'primary' : ''} disabled={readonly || busy || !selected.details.canRespond} data-disabled-reason={tr(readReason ?? busyReason ?? '此工具审批已处理或已失效。')} onClick={() => control('native_permission', { request: selected.details.request, optionId: option.optionId }, true)}>{tr(option.kind === 'allow_once' ? '允许本次工具请求' : '拒绝本次工具请求')}</button>)}</div>}
        </aside></>}
      </div>
    </>}
  </section>;
}
function AgentHierarchy({ root, hierarchy, runs, steps, selected, onSelect, onSteps, onAccount, readonly }: { root: string; hierarchy: ProcessMemberLink[]; runs: R[]; steps: ProcessStep[]; selected?: ProcessStep; onSelect: (id: string) => void; onSteps: (id: string) => void; onAccount: (member: R) => void; readonly: boolean }) {
  function children(parent: string): ReactNode {
    return hierarchy.filter(link => link.parent === parent).map(link => {
      const member = runs.find(r => r.id === link.run); if (!member) return null;
      const own = steps.filter(s => s.run === member.id);
      const latest = own.some(s => !['plan', 'event'].includes(s.kind)) ? own.at(-1) : own.find(s => s.kind === 'plan') ?? own.at(-1);
      const current = selected?.run === member.id && own.some(step => step.id === selected?.id) ? selected : own.find(s => ['gate', 'permission'].includes(s.kind) && s.state === 'waiting') ?? latest;
      const nested = hierarchy.some(child => child.parent === member.id);
      const relation = link.basis === 'reviewer' ? '指导与验收' : link.basis === 'coordinator' ? '协调派单' : link.basis === 'request' ? '实际派单' : '团队包含';
      return <li key={member.id} className={'agent-branch ' + (selected?.run === member.id ? 'selected' : '')} data-run={member.id} data-parent={link.parent} data-depth={link.depth}>
        <div className="agent-node">
          <div className="agent-node-heading"><ToolMark provider={member.spec.provider}/><button onClick={() => current ? onSelect(current.id) : onSteps(member.id)}><strong>{member.name}</strong></button>{pill(member.status)}</div>
          <div className="agent-node-meta"><span>{member.kind === 'team' ? tr('子团队') : executors[member.spec.provider] ?? tr('未记录')}</span>{nested && <span>{tr('带领子成员')}</span>}{link.depth > 0 && <span>{tr(relation)} · {tr(link.requestEvent ? '已记录派单' : '配置关系')}</span>}<button className="text-button agent-steps-button" aria-label={tr('查看成员全部步骤') + ' ' + member.name} onClick={() => onSteps(member.id)}>{tr('全部步骤')}<ArrowRight size={13} /></button></div>
          {member.kind === 'agent' && <button className="agent-account" disabled={readonly} {...help('打开当前成员的账号和任务续接设置。',historyReason)} onClick={() => onAccount(member)}><KeyRound size={13} /><span>{member.account?.isolated ? member.account.name : tr('原版当前账号')}</span></button>}
          {member.reason && <p className="agent-reason">{member.reason}</p>}
          {current && current.kind !== 'plan' ? <button aria-current={selected?.id === current.id ? 'step' : undefined} className={'process-step agent-current-step ' + (selected?.id === current.id ? 'active' : '')} onClick={() => onSelect(current.id)}><span className={'process-step-dot ' + current.state} /><div><div className="process-step-heading"><span>{tr(kinds[current.kind] ?? current.kind)}</span>{pill(current.state)}</div><strong>{current.kind === 'gate' ? tr(checkpointLabels[current.details.kind as CheckpointKind]) : current.title}</strong></div><ChevronRight size={14} /></button> : !current && <p className="process-missing">{tr('此筛选下暂无步骤，成员状态仍按实际记录显示。')}</p>}
        </div>
        {nested && <ul className="agent-children" aria-label={member.name + tr('的子成员')}>{children(member.id)}</ul>}
      </li>;
    });
  }
  return <ul className="agent-tree" aria-label={tr('成员控制层级')}>{children(root)}</ul>;
}
function CandidateInput({ value }: { value: any }) {
  const candidate = value?.value ?? value;
  if (candidate && typeof candidate.summary === 'string') return <div className="process-candidate"><strong>{tr('候选摘要')}</strong><p>{candidate.summary}</p>{Array.isArray(candidate.checks) && <ul>{candidate.checks.filter((check: any) => typeof check === 'string').map((check: string, index: number) => <li key={index}>{check}</li>)}</ul>}<details><summary>{tr('展开完整内容')}</summary><Value value={value} /></details></div>;
  return <Value value={value} />;
}
function Replacement({ run, readonly, onReplace, artifacts }: { run?: R; readonly: boolean; onReplace: (data: R) => Promise<void>; artifacts: ProcessStep[] }) {
  const [provider, setProvider] = useState(run?.spec.provider ?? 'codex'), [model, setModel] = useState(''), [selected, setSelected] = useState<string[]>([]);
  useEffect(() => { setProvider(run?.spec.provider ?? 'codex'); setModel(''); setSelected([]); }, [run?.id, run?.generation]);
  const reason = readonly ? tr(historyReason) : undefined;
  return <div className="grid"><label>{tr('替换执行器')}<select value={provider} disabled={readonly} data-disabled-reason={reason} onChange={e => setProvider(e.target.value)}>{Object.entries(executors).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label><label>{tr('替换模型 ID')}<input value={model} disabled={readonly} data-disabled-reason={reason} onChange={e => setModel(e.target.value)} /></label>{artifacts.map(a => <label className="process-check" key={a.id}><input type="checkbox" checked={selected.includes(a.details.artifact)} disabled={readonly} data-disabled-reason={reason} onChange={e => setSelected(e.target.checked ? [...selected, a.details.artifact] : selected.filter(x => x !== a.details.artifact))} />{a.title}</label>)}<p>{tr('只移交这里明确选择的合格产物，默认不移交任何旧私有历史。')}</p><button disabled={readonly} data-disabled-reason={reason} onClick={() => onReplace({ provider, model, artifacts: selected })}>{tr('创建干净会话并移交')}</button></div>;
}

function StepInput({ step }: { step: ProcessStep }) {
  if (step.kind === 'plan') return <div className="process-detail-section"><h3>{tr('成员任务')}</h3><p>{step.details.goal || tr('继承本次任务目标')}</p><p>{tr('这是待执行配置，尚未派发模型请求。')}</p><details><summary>{tr('工具与通信范围')}</summary><Value value={{ tools: step.details.tools, targets: step.details.targets, inputKeys: step.details.inputKeys }} /></details></div>;
  if (step.kind === 'turn') {
    const input = step.details.input ?? {}, applied = step.details.applied;
    return <div className="process-detail-section"><h3>{tr('本次工作台显式输入')}</h3><p>{tr('以下来自派发时冻结的输入清单。执行器内部历史和隐藏上下文不可据此完整审计。')}</p>
      <dl className="process-detail-list"><div><dt>{tr('本次任务')}</dt><dd>{input.task ?? tr('未记录')}</dd></div><div><dt>{tr('成员职责')}</dt><dd>{input.goal ?? tr('未记录')}</dd></div><div><dt>{tr('本次计划目标')}</dt><dd>{input.call?.goal ?? tr('沿用成员目标')}</dd></div><div><dt>{tr('实际收到的消息')}</dt><dd>{input.message?.body ?? tr('未记录')}</dd></div><div><dt>{tr('采用的模型与档位')}</dt><dd>{applied ? (applied.model ?? tr('未上报')) + ' · ' + (applied.effort ?? tr('执行器默认')) : tr('尚无生效回执，所选值仍是配置计划')}</dd></div><div><dt>{tr('允许联系的成员')}</dt><dd>{(input.allowedRecipients ?? []).map((key: string) => input.roster?.find((member: R) => member.key === key)?.name ?? key).join('、') || tr('无允许目标')}</dd></div></dl>
      <h3>{tr('显式数据字段')}</h3>{Object.keys(input.inputs ?? {}).length ? Object.entries(input.inputs).map(([key, value]) => <div key={key}><strong>{key}</strong><Value value={value} /></div>) : <p>{tr('本回合没有注入额外数据字段。')}</p>}
      {!!input.attachments?.length && <><h3>{tr('本次附件')}</h3>{input.attachments.map((file: R, i: number) => <p key={i}>{file.name} · {file.size} {tr('字节')}</p>)}</>}
      {!!input.dependencies?.length && <><h3>{tr('实际消费的上游产物')}</h3>{input.dependencies.map((artifact: R, i: number) => <p key={i}>{artifact.id} · {artifact.hash?.slice(0, 12)}…</p>)}</>}
      <details><summary>{tr('完整显式清单与配置')}</summary><Value value={input} /><Value value={applied} /></details>
    </div>;
  }
  if (step.kind === 'plan') return <div className="process-detail-section"><h3>{tr('计划配置，尚未派发')}</h3><p>{tr('目前没有实际回合，下面的目标和边界不代表已经被执行器接收。')}</p><p>{step.details.goal}</p><details><summary>{tr('计划中的输入与工具范围')}</summary><Value value={step.details} /></details></div>;
  const value = step.details.input ?? step.details.body;
  if (value && typeof value === 'object' && !Array.isArray(value)) return <div className="process-detail-section"><h3>{tr('已记录的工具输入')}</h3><dl className="process-detail-list">{Object.entries(value).map(([key, field]) => <div key={key}><dt>{key}</dt><dd><Value value={field} /></dd></div>)}</dl><p>{tr('内容按白名单和凭据规则过滤；未上报字段不会补造。')}</p></div>;
  return <div className="process-detail-section"><h3>{tr('已记录输入')}</h3><Value value={value} /></div>;
}
