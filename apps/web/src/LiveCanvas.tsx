import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CanvasBoard, WirePanel, vacant, type Wire, type Point } from './CanvasBoard.tsx';
import { Contacts } from './CanvasBuilder.tsx';
import { Conversation } from './Conversation.tsx';
import { RecordView } from './RecordView.tsx';
import { CallEditor, ModelPicker } from './CallEditor.tsx';
import { help } from './ControlHints.tsx';
import { useComposeDraft } from './ComposeDraft.ts';
import { MemberResponsibility, Status } from './Interface.tsx';
import { api, executors, statusText, type RecordData as R } from './api.ts';
import { tr } from './locale.ts';
import { memberProfile, profileFor, type CallSettings } from '../../../packages/contracts/calls.ts';
import type { Props } from './Workspace.tsx';

const details = ['对话', '职责', '执行过程', '设置'] as const;
const detailHelp = {
  对话: '查看此成员的消息与结果，或向这个成员发送一条新消息。',
  职责: '查看此成员的工作、交付物和验收条件。',
  执行过程: '查看此成员已记录的模型回合、工具步骤与交付。',
  设置: '打开模型选择和此成员的消息权限。',
};
const nextModelHelp = '选择下一条定向消息的模型。已派发回合继续使用派发时的模型。';
type Detail = typeof details[number];
export type CanvasView = {
  team: string;
  phase: string;
  member: string;
  detail: Detail;
  wire: Wire | null;
  handoff: boolean;
};

const phaseKey = (m: R) => m.analysisPhase ? String(m.phaseIndex ?? m.analysisPhase) : '';
const routeSettings = (m: R) => ({
  targets: m.targets ?? [], broadcast: !!m.broadcast, links: m.links, groups: m.groups, muted: !!m.muted,
  needs: m.needs ?? [], inputRules: m.inputRules,
});

type CanvasProps = Props & {
  view: CanvasView;
  setView: (change: Partial<CanvasView>) => void;
  pending: R[] | null;
  edit: (pending: R[] | null) => void;
};

export function LiveCanvas({ state: s, root, act, open, view, setView, pending, edit }: CanvasProps) {
  const [positions, place] = useState<Record<string, Point>>({});
  const [saving, setSaving] = useState(false);
  const [savingCall, setSavingCall] = useState(false);
  const [sending, setSending] = useState(false);
  const [modelPicker, showModelPicker] = useState(false);
  const { team, phase, detail, wire, handoff } = view;
  const runs: R[] = s.runs.filter((r: R) => r.root === root.id);
  const teams = runs.filter(r => r.kind === 'team');
  const locations = new Map(s.events.filter((e: R) => e.root === root.id && e.type === 'canvas.position').map((e: R) => [e.run, e.body]));
  const live: R[] = s.runs.filter((r: R) => r.parent === team && r.status !== 'skipped').map((r: R) => ({
    ...r.spec, id: r.id, name: r.name, status: r.status, generation: r.generation, kind: r.kind,
    needs: s.dependencies.filter((d: R) => d.run === r.id).map((d: R) => s.runs.find((x: R) => x.id === d.needs)?.spec.key),
  }));
  const phases = [...new Map(live.filter(m => m.analysisPhase).map(m => [phaseKey(m), m.analysisPhase]))];
  const visible = phase ? live.filter(m => phaseKey(m) === phase) : live;
  const rows = visible.map(member => {
    const edited = pending?.find(m => m.id === member.id);
    if (!edited) return member;
    return { ...member, ...routeSettings(edited), generation: edited.generation, contractHash: edited.contractHash };
  });
  const graph = rows.map(row => {
    const phaseColumn = phases.findIndex(([key]) => key === phaseKey(row));
    const phasePosition = !phase && phaseColumn >= 0 ? {
      x: phaseColumn * 344,
      y: rows.filter(m => phaseKey(m) === phaseKey(row)).indexOf(row) * 206,
    } : undefined;
    return { ...row, position: positions[row.id] ?? locations.get(row.id) ?? row.position ?? phasePosition };
  });
  const member = rows.find(m => m.key === view.member);
  const session = s.sessions.find((x: R) => x.run === member?.id && x.active);
  const { draft, setBody, setOnce, sent } = useComposeDraft('node:' + member?.id);
  const processView = useQuery<R>({
    queryKey: ['process', root.id, 'live'], queryFn: () => api('process/' + root.id),
    enabled: !!member && detail === '执行过程', refetchInterval: 2000,
  });
  const steps: R[] = (processView.data?.steps ?? []).filter((step: R) => step.run === member?.id);
  const ordinary = team === root.id && live.every(m => m.kind === 'agent' && !m.analysisPhase && !m.sourceChat);
  const saveReason = saving ? '正在保存连线，请稍候。' : undefined;
  const pendingReason = saveReason ?? (pending ? '请先保存或取消画布连线修改。' : undefined);
  const handoffBlocked = saveReason ?? (root.status !== 'draft' ? '任务启动后，交付依赖已锁定。' :
    phases.length ? '阶段间交付规则在阶段配置中确定。' :
    !ordinary ? '子团队和已有聊天的交付关系在任务配置中确定。' :
    !['parallel', 'dependency', 'manual', 'coordinator'].includes(root.spec.strategy) || live.some(m => m.when || m.reviewer) ?
      '当前协作策略或前置条件已确定交付顺序。' :
    s.deliveries.some((d: R) => live.some(m => m.id === d.recipient)) ? '请在加入待发消息之前设置交付连线。' : undefined);
  const messageBlocked = saveReason ?? (visible.some(m => m.kind !== 'agent') ? '请打开对应团队，在同组成员之间连线。' :
    visible.some(m => m.analysisPhase && m.phaseIndex === undefined) ? '固定交叉分析按阶段交付，阶段内的消息权限已固定。' :
    phases.length && !phase ? '请先选择一个自定义阶段，再编辑阶段内的消息连线。' : undefined);
  const membership = ordinary && ['draft', 'running', 'paused'].includes(root.status) &&
    !['sequence', 'review'].includes(root.spec.strategy);
  const membershipArgs = { id: root.id, generation: root.generation, contract: root.spec.contractHash };
  const modelDraft = root.status === 'draft' && !s.sessions.some((x: R) => x.native && runs.some(r => r.id === x.run));
  const profile = memberProfile(member ?? {});
  const inheritCall = modelDraft ? undefined : profileFor(profile, 'human');
  const selectedCall = modelDraft ? profile.defaults : draft.once;
  const modelLabel = (selectedCall.model === undefined ? inheritCall?.model : selectedCall.model) ?? tr(modelDraft ? '执行器默认模型' : '会话默认');
  const selectedEffort = selectedCall.effort === undefined ? inheritCall?.effort : selectedCall.effort;
  const callLabel = selectedEffort ? `${modelLabel} · ${tr('推理档位')} ${selectedEffort}` : modelLabel;
  const modelCaption = modelDraft ? '用于启动及后续未单独指定模型的调用。' : '只用于下一条发给此成员的消息。已派发回合的模型已锁定。';
  const continuing = ['succeeded', 'failed', 'cancelled'].includes(member?.status);
  const messageUnavailable = member?.status === 'unknown' ? '此成员有待核对的执行，请先处理。' :
    member?.status === 'stopping' ? '正在等待此成员停止，请稍候。' :
    continuing && !session?.native ? '此成员没有可恢复的原生会话。' : undefined;
  const sendBlocked = messageUnavailable ?? (sending ? '正在发送消息，请稍候。' :
    !draft.body.trim() ? '请先填写消息。' : undefined);
  const callBlocked = savingCall ? '正在保存草稿模型，请稍候。' : !modelDraft ? messageUnavailable : undefined;

  function select(key: string, settings = false) {
    const target = rows.find(m => m.key === key);
    if (target?.kind === 'team') {
      if (!pending) setView({ team: target.id, phase: '', member: '', wire: null, detail: '对话' });
      return;
    }
    setView({ member: key, wire: null, detail: settings ? '设置' : '对话' });
  }

  function changeRoutes(next: R[]) {
    const changed = next.filter(row => {
      const current = live.find(m => m.id === row.id);
      return current && JSON.stringify(routeSettings(current)) !== JSON.stringify(routeSettings(row));
    });
    edit(changed.length ? changed : null);
  }

  async function saveRoutes() {
    if (!pending || saving) return;
    const changes = pending.map(row => {
      const current = live.find(m => m.id === row.id);
      const { needs, inputRules, ...messages } = routeSettings(row);
      const deliveryChanged = JSON.stringify([needs, inputRules]) !== JSON.stringify([current?.needs ?? [], current?.inputRules]);
      return {
        id: row.id, generation: row.generation, contract: row.contractHash, ...messages,
        ...(deliveryChanged ? { needs, inputRules } : {}),
      };
    });
    setSaving(true);
    try {
      if (await act('change_routes', { id: team, changes })) edit(null);
    } finally { setSaving(false); }
  }

  async function move(key: string, position: Point) {
    const target = live.find(m => m.key === key);
    if (!target) return;
    place(old => ({ ...old, [target.id]: position }));
    try { await act('canvas_position', { id: target.id, ...position }); }
    finally {
      place(old => {
        if (old[target.id] !== position) return old;
        const next = { ...old };
        delete next[target.id];
        return next;
      });
    }
  }

  const toolbar = <>
    {teams.length > 1 && <select aria-label={tr('画布团队')} disabled={!!pending} {...help('切换要查看的团队和成员。', pendingReason)} value={team} onChange={e =>
      setView({ team: e.target.value, phase: '', member: '', wire: null, detail: '对话' })}>
      {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>}
    {!!phases.length && <select aria-label={tr('分析阶段')} disabled={!!pending} {...help('选择一个阶段查看组内消息连线，或查看全部阶段的交付关系。', pendingReason)} value={phase} onChange={e =>
      setView({ phase: e.target.value, member: '', wire: null, detail: '对话' })}>
      <option value="">{tr('全部阶段')}</option>
      {phases.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>}
    {pending && <>
      <button disabled={saving} {...help('丢弃本次未保存的画布连线修改。', saveReason)} onClick={() => { edit(null); setView({ wire: null }); }}>{tr('取消修改')}</button>
      <button className="primary" disabled={saving} {...help('应用画布的连线修改，供后续派发使用。', saveReason)} onClick={saveRoutes}>{tr('保存连线')}</button>
    </>}
  </>;

  return <><CanvasBoard key={team + '/' + phase} members={graph} selected={view.member} select={select} wire={wire}
    pickModel={key => { select(key); showModelPicker(true); }}
    selectWire={wire => setView({ wire })} handoff={handoff} setHandoff={handoff => setView({ handoff, wire: null })}
    model={m => s.sessions.find((v: R) => v.run === m.id && v.active)?.model ?? m.model ?? tr('执行器默认模型')}
    modelHelp={() => modelDraft ? '选择此成员的默认模型，供启动和后续调用使用。' : nextModelHelp}
    messageBlocked={messageBlocked} handoffBlocked={handoffBlocked} addBlocked={pendingReason}
    update={changeRoutes} move={move} toolbar={toolbar}
    add={membership ? async (provider, position) => {
      const receipt = await act('membership', { ...membershipArgs, provider, name: executors[provider] + ' ' + (live.length + 1),
        joinDraft: true, position: vacant(graph, position) });
      if (receipt) setView({ member: 'guest_' + receipt.generation, wire: null, detail: '设置' });
    } : undefined}
    remove={membership && !pendingReason && live.length > 1 ? async key => {
      const target = live.find(m => m.key === key);
      if (target && confirm(tr('移出') + ' ' + target.name + '？' + tr('已发生的记录会保留。')) &&
          await act('membership', { ...membershipArgs, remove: target.id })) select('');
    } : undefined}>
    <aside className="canvas-inspector" aria-label={tr('成员与连线详情')}>
      {wire ? <div className="canvas-scroll">
        <button onClick={() => setView({ wire: null })}>{tr('返回成员')}</button>
        <WirePanel wire={wire} members={rows} update={changeRoutes} select={wire => setView({ wire })} blocked={wire.handoff ? handoffBlocked : messageBlocked}/>
      </div> : !member ? <div className="canvas-scroll">
        <h3>{tr('选择一个 Agent')}</h3>
        <p>{tr('点击成员块查看对话、执行步骤和模型。')}</p>
        {messageBlocked && !handoff && <small>{tr(messageBlocked)}</small>}
        {handoffBlocked && handoff && <small>{tr(handoffBlocked)}</small>}
        {rows.map(m => <button key={m.key} onClick={() => select(m.key)}>{m.name} · {tr('查看')}</button>)}
      </div> : <>
        <div className="canvas-inspector-head">
          <strong>{member.name}</strong><Status state={member.status}/><button onClick={() => select('')}>{tr('收起')}</button>
        </div>
        <div className="tabs">{details.map(tab => <button key={tab} aria-pressed={detail === tab} className={detail === tab ? 'on' : ''}
          {...help(detailHelp[tab])} onClick={() => setView({ detail: tab })}>{tr(tab)}</button>)}</div>
        {detail === '对话' ?
          <Conversation expanded key={'conversation:'+member.id} state={s} root={root}
            messages={s.deliveries.filter((d: R) => d.sender === member.id || d.recipient === member.id)}
            turns={s.turns.filter((t: R) => s.sessions.some((x: R) => x.id === t.session && x.run === member.id))}
            artifacts={s.artifacts.filter((a: R) => a.run === member.id)} channel="*" act={act} open={open}/>
        : detail === '职责' ? <div className="canvas-scroll">
          <MemberResponsibility goal={member.goal} name={member.responsibilityName} version={member.responsibilityVersion}/>
        </div> : detail === '执行过程' ? <div className="canvas-scroll">
          {processView.isLoading ? <small>{tr('正在读取执行步骤…')}</small> : processView.error ?
            <p role="alert">{processView.error.message}</p> : !steps.length && <small>{tr('暂无执行步骤')}</small>}
          {steps.slice().reverse().map(step => <details key={step.id} className="step-record">
            <summary>{step.title} · {tr(statusText[step.state] ?? step.state)}</summary><RecordView value={step.details}/>
          </details>)}
          <button onClick={() => open('member', s.runs.find((r: R) => r.id === member.id))}>{tr('完整成员详情')}</button>
        </div> : <div className="canvas-scroll" key={'settings:'+member.id}>
          {member.provider && <>
            <strong>{tr(modelDraft ? '草稿默认模型' : '下一条定向消息的模型')}</strong>
            <small>{tr(modelDraft ? '用于启动及后续未单独指定模型的调用。' : '选择会随下方这条消息发送。已派发回合的模型已锁定。')}</small>
            {messageUnavailable && <small>{tr(messageUnavailable)}</small>}
            <CallEditor quick provider={member.provider} accountProfile={member.accountProfile} workspace={session?.workspace}
              value={selectedCall} inherit={inheritCall} set={setCall} blocked={callBlocked}/>
            <details><summary {...help('设置推理档位、技能和其他执行器选项。')}>{tr('更多模型设置')}</summary>
              <CallEditor provider={member.provider} accountProfile={member.accountProfile} workspace={session?.workspace}
                value={selectedCall} inherit={inheritCall} set={setCall} blocked={callBlocked}/>
            </details>
            <Contacts current={member} members={rows} update={changeRoutes} blocked={messageBlocked}
              selectWire={wire => setView({ handoff: false, wire })}/>
          </>}
        </div>}
        {(detail === '对话' || detail === '设置' && !modelDraft) && <div className="node-compose" key={'composer:'+member.id}>
          {detail === '对话' ? <button type="button" className="node-model-choice" aria-haspopup="dialog" {...help(modelDraft ? '打开此成员的草稿模型设置。' : nextModelHelp)}
            onClick={() => showModelPicker(true)}>{tr(modelDraft ? '草稿默认模型' : '本条消息模型')} · {callLabel}</button> :
            <small>{tr('本条消息模型')} · {callLabel}</small>}
          <textarea aria-label={tr('成员消息')} placeholder={tr('发给') + ' ' + member.name} value={draft.body} onChange={e => setBody(e.target.value)}/>
          <button className="primary" disabled={!!sendBlocked}
            {...help(root.status === 'draft' ? '把消息加入此成员的待发队列。' : '把消息和本条调用设置一起发给当前成员。', sendBlocked)}
            onClick={send}>{tr(root.status === 'draft' ? '加入待发消息' : '发送给该成员')}</button>
        </div>}
      </>}
    </aside>
  </CanvasBoard>
    {modelPicker && member?.provider && <ModelPicker member={member.name} caption={modelCaption} provider={member.provider}
      accountProfile={member.accountProfile} workspace={session?.workspace} value={selectedCall} inherit={inheritCall}
      blocked={callBlocked} close={() => showModelPicker(false)} choose={setCall}/>}
  </>;

  async function setCall(defaults: CallSettings) {
    if (!member || callBlocked) return false;
    if (!modelDraft) { setOnce(defaults); return true; }
    setSavingCall(true);
    try { return !!(await act('configure_draft', { id: root.id, members: { [member.id]: { defaults } } })); }
    finally { setSavingCall(false); }
  }

  async function send() {
    if (!member || sendBlocked) return;
    setSending(true);
    try {
      const action = continuing ? 'continue_session' : 'message';
      if (await act(action, { id: member.id, body: draft.body, call: draft.once })) {
        sent(draft);
        if (detail === '设置') setView({ detail: '对话' });
      }
    } finally { setSending(false); }
  }
}
