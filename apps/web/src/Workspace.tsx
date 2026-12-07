import { LiveCanvas, type CanvasView } from './LiveCanvas.tsx';
import { Conversation } from './Conversation.tsx';
import { MaterialPicker } from './MaterialPicker.tsx';
import { ChoiceMode } from './LinkEditor.tsx';
import { deliveryModes, type DeliveryMode } from '../../../packages/contracts/communication.ts';
import { AnalysisResults } from './AnalysisResults.tsx';
import { AttachmentPicker } from './AttachmentPicker.tsx';
import { Status, ToolMark } from './Interface.tsx';
import { NextCall } from './CallEditor.tsx';
import { ProcessConsole } from './ProcessConsole.tsx';
import { ResizeHandle, usePanelSize, usePanelBounds, clampSize } from './ResizeHandle.tsx';
import { useComposeDraft } from './ComposeDraft.ts';
import { help } from './ControlHints.tsx';
import { tr } from './locale.ts';
import React, { useEffect, useState } from 'react';
import {
  ArrowUp,
  Network,
  Info,
  Activity,
  Columns3,
  Box,
  Layers3,
  PanelRight,
  Play,
  Square,
  Pause,
  MessageSquare,
  Users,
  ArrowRight,

} from 'lucide-react';
import { executors, strategies, formatTime, type RecordData as R } from './api.ts';
export const Pill = Status;
export type Props = {
  state: R;
  root: R;
  act: (action: string, data: R) => Promise<any>;
  open: (name: string, data?: R) => void;

};
export function Workspace({ state, root, act, open }: Props) {
  const [pendingRoutes,setPendingRoutes]=useState<R[]|null>(null);
  const [canvasView, setCanvasView] = useState<CanvasView>(() => ({
    team: root.id, phase: '', member: '', detail: '对话', wire: null, handoff: false,
  }));
  const [composerSize, setComposerSize, resetComposerSize] = usePanelSize('composer', 100, 600);
  const [memberSize, setMemberSize, resetMemberSize] = usePanelSize('chatMembers', 240, 460);
  const [workspaceBounds, bounds] = usePanelBounds();
  const memberMax = Math.max(240, Math.min(460, (bounds.width || 900) - 340));
  const composerMax = Math.max(100, Math.min(600, (bounds.height || 500) - 180));
  const { draft, update, setTo, setGroup, setBody, setOnce, setFiles, sent } = useComposeDraft(root?.id ?? '@home');
  const { to, group, body, once, files } = draft;
  const multi = to === '@all' || to === '@group' || to.startsWith('@named/');
  const [channelFilter,filterChannel]=useState('*');
  const [chatAside,showChatAside]=useState<boolean|null>(null);
  const [processAside,showProcessAside] = useState(true),
    [sending, setSending] = useState(false),
    [tab, setTab] = useState('canvas'),
    [historyView, setHistoryView] = useState(false);
  const aside=tab==='process'?processAside:(chatAside ?? (bounds.width || innerWidth-228)>830);
  useEffect(() => {
    setTab('canvas');filterChannel('*');
  }, [root?.id]);
  const members: R[] = state.runs.filter((r: R) => r.root === root?.id && r.kind === 'agent');
  const turns: R[] = state.turns.filter((t: R) =>
    members.some((m) => state.sessions.some((s: R) => s.id === t.session && s.run === m.id)),
  );
  const labels = (id: string) => state.runs.find((r: R) => r.id === id)?.name ?? '用户';
  const msgs: R[] = state.deliveries.filter((d: R) => members.some((m) => m.id === d.recipient));
  const artifacts: R[] = state.artifacts.filter((a: R) => a.run === root?.id || members.some((m) => m.id === a.run));
  const recipients=members.filter(m=>m.status!=='skipped');
  const groups=[...new Set<string>(recipients.flatMap(m=>m.spec.groups ?? []))];
  const channels=[...new Set<string>(msgs.map(m=>m.channel || ''))];
  const holds=artifacts.filter(a=>a.status==='approval' && a.holds?.length);
  const broadcasters = recipients.filter(m => !m.spec.muted && m.spec.broadcast && m.spec.targets?.length &&
    m.spec.tools?.includes('workbench_send_message') && (!m.spec.messageTypes || m.spec.messageTypes.includes('message')));
  const askBroadcast = to.startsWith('@speaker/');
  const speaker = broadcasters.find(m => '@speaker/' + m.id === to);
  const listeners = speaker ? state.runs.filter((m: R) => m.parent === speaker.parent && speaker.spec.targets.includes(m.spec.key)) : [];
  let recipient = state.runs.find((m: R) => m.id === (askBroadcast ? speaker?.id : to || root?.id));
  while (recipient?.kind === 'team') {
    const id = recipient.id;
    recipient = state.runs.find((m: R) => m.parent === id && m.status!=='skipped');
  }
  const audience = to === '@all' ? recipients : to.startsWith('@named/') ?
    recipients.filter(m=>m.spec.groups?.includes(to.slice(7))) : recipients.filter(m=>group.includes(m.id));
  const mode=askBroadcast?'direct':draft.modes[recipient?.id] ?? 'direct';
  const sendBlocked = sending ? '正在发送消息，请稍候。' : !body.trim() ? '请先填写消息。' :
    multi && !audience.length ? '请至少选择一位收件人。' : askBroadcast && !speaker ? '广播权限已变化，请重新选择。' : undefined;
  const historyBlocked = historyView && tab === 'process' ? '正在查看历史。切回实时运行后可修改。' : undefined;
  const startBlocked = historyBlocked ?? (pendingRoutes ? '请先保存或取消画布连线修改。' : undefined);
  const shared={channel:draft.channel.trim(),materials:draft.materials};
  const modePicker=(m:R)=><ChoiceMode key={m.id} label={m.name} value={draft.modes[m.id] ?? 'direct'}
    set={v=>update({modes:{...draft.modes,[m.id]:v}})}/>;
  const analysis = members.some(m => m.spec.analysisPhase);
  function newTopic() {
    if (!root) return;
    const chosen=multi ? audience : recipients;
    const peers=chosen.map((m,i)=>{
      const key=(r:R)=>'M'+(chosen.indexOf(r)+1);
      const targets=chosen.filter(x=>x.parent===m.parent && m.spec.targets?.includes(x.spec.key));
      return {key:'M'+(i+1),name:m.name,provider:m.spec.provider,model:m.spec.model,accountProfile:m.spec.accountProfile,
        targets:targets.map(key),broadcast:!!m.spec.broadcast,muted:!!m.spec.muted,groups:m.spec.groups,
        links:Object.fromEntries(targets.filter(x=>m.spec.links?.[x.spec.key]).map(x=>[key(x),m.spec.links[x.spec.key]])),
        tools:m.spec.tools,messageTypes:m.spec.messageTypes,workspaceChoice:{mode:'isolated'}};
    });
    open('task',{preset:{title:'',trigger:'manual',strategy:'parallel',topicOf:root.id,members:peers}});
  }
  async function send() {
    if (!root || sendBlocked) return;
    const submitted = draft;
    setSending(true);
    try {
      if (multi) {
        const result = await act('message_many', { id: root.id, body, all: to === '@all',
          ...shared, modes:draft.modes, recipients: audience.map(m => m.id), attachments: files.length ? files : undefined });
        if (result) { sent(submitted); setTab('chat'); }
        return;
      }
      const continuation = mode!=='copy' && recipient && ['succeeded', 'cancelled', 'failed'].includes(recipient.status);
      const request = speaker
        ? '请分析下面的问题，在当前任务和权限范围内用 workbench_send_message 将你的结论和依据发给指定成员。' +
          '本次只允许发给 ' + speaker.spec.targets.join('、') + '。若当前广播范围与名单一致，可以使用 to="@all"。' +
          '检查工具回执，注明未投递的对象。\n\n' + body
        : body;
      if (
        await act(continuation ? 'continue_session' : 'message', {
          id: continuation ? recipient.id : speaker?.id ?? (to || root.id),
          body: request, ...shared, mode,
          broadcastTargets: speaker?.spec.targets,
          call: once,
          attachments: files.length ? files : undefined,
        })
      ) {
        sent(submitted);
        setTab('chat');
      }
    } finally {
      setSending(false);
    }
  }
  const attention = (state.permissionRequests ?? []).filter((request: R) => request.root === root?.id).length + (state.processGates ?? []).filter((gate: R) => gate.root === root?.id).length;
  const next = attention > 0
      ? ['下一步：处理等待确认的步骤', '打开“过程控制”，查看右侧的待执行内容，再放行或拒绝本次请求。']
    : root.status === 'draft'
      ? ['下一步：检查配置并启动', '目标已保存为草稿。核对项目和成员后，点击右上角“启动”，才会开始调用模型。']
      : root.status === 'paused'
        ? ['下一步：恢复或调整任务', '新的工作已暂停分发。可以补充说明，再点击“恢复”；已开始的调用以各成员状态为准。']
        : ['cancelled', 'stopping'].includes(root.status)
          ? ['当前：停止状态以实际回执为准', '正在停止时等待执行器确认；已停止的任务保留历史和产物。取消不会撤销已经发生的外部动作。']
        : root.status === 'succeeded'
          ? ['下一步：查看交付结果', '团队已通过本次配置的验收。下方打开产物；在“活动”查看消息、时间线和来源。']
          : ['failed', 'unknown', 'waiting_input', 'rework'].includes(root.status)
            ? ['下一步：查看需要处理的事项', '先查看右侧成员的原因和任务详情。结果未知时先核对，不要重复启动同一调用。']
          : ['当前：查看执行过程与成员状态', '左侧选成员 → 中间选步骤 → 右侧看输入、结果与控制。等待依赖、触发或验收时不会显示为已经交付。'];
  const composer = (
              <div className="compose">
                <div className="compose-input">
                  <textarea aria-label={tr('消息正文')} value={body} placeholder={tr('补充说明、反馈，或向成员提出问题…')} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
                  }} />
                  <div className="compose-tools">
                    <AttachmentPicker provider={multi ? audience[0]?.spec.provider : recipient?.spec.provider} value={files} set={setFiles} />
                    <MaterialPicker messages={msgs} turns={turns} reports={artifacts} selected={draft.materials}
                      set={materials=>update({materials})} label={labels}/>
                    <details><summary>{tr('接收方式与频道')} · {multi?audience.length:tr(deliveryModes[mode as DeliveryMode])}</summary>
                      <label>{tr('本条消息的频道')}<input maxLength={60} value={draft.channel} list="message-channels" placeholder={tr('默认')}
                        onChange={e=>update({channel:e.target.value})}/></label>
                      <datalist id="message-channels">{channels.filter(Boolean).map(x=><option key={x} value={x}/>)}</datalist>
                      <div className="delivery-choices">{multi?audience.map(modePicker):recipient && !askBroadcast && modePicker(recipient)}</div>
                      <small>{tr('抄送只在下次正常调用时带入。必答会记录待回复，用户仍可继续操作。频道用于分类，访问范围由收件人和共享材料决定。')}</small>
                    </details>
                    {!multi && mode!=='copy' && <NextCall member={recipient} value={once} set={setOnce} workspace={state.sessions.find((s: R) => s.run === recipient?.id && s.active)?.workspace} />}
                  </div>
                  {askBroadcast && <div className="audience"><small>{speaker
                    ? speaker.name + ' → ' + listeners.map((m: R) => m.name).join('、') + ' · ' + tr('先请此成员分析，再由它调用广播工具。以实际投递记录为准。')
                    : tr('广播权限已变化，请重新选择。')}</small></div>}
                  {multi && <div className="audience">
                    {to === '@group' && <div>{recipients.map(m => <label key={m.id} className="route-check">
                      <input type="checkbox" checked={group.includes(m.id)} onChange={e =>
                        setGroup(e.target.checked ? [...group, m.id] : group.filter(id => id !== m.id))} />{m.name}</label>)}</div>}
                    <small>{tr('按各自模型发送')} · {audience.length} {tr('人')} · {audience.map(m => m.name+'（'+tr(deliveryModes[(draft.modes[m.id] ?? 'direct') as DeliveryMode])+'）').join('、')}</small>
                    {audience.some(m => m.status === 'succeeded') && <small>{tr('已完成的成员将继续原会话。')}</small>}
                  </div>}
                  <div className="compose-footer">
                    <select aria-label={tr('消息接收方')} value={to} onChange={(e) => setTo(e.target.value)}>
                      <option value="">{tr('发给团队入口')} · {recipients[0]?.name}</option>
                      <option value="@group">{tr('选择多人')}</option>
                      <option value="@all">{tr('广播给全体成员')} ({recipients.length})</option>
                      {groups.map(g=><option key={'group-'+g} value={'@named/'+g}>{tr('发给组')} · {g}</option>)}
                      {broadcasters.map(m => <option key={'speaker-' + m.id} value={'@speaker/' + m.id}>{tr('请成员分析后广播')} · {m.name}</option>)}
                      {recipients.map((m) => <option key={m.id} value={m.id}>{tr('发给')}{m.name}</option>)}
                    </select>
                    <span className="send-hint">{tr('Enter 发送，Shift+Enter 换行')}</span>
                    <button className="primary" disabled={!!sendBlocked} {...help('按所选收件人、接收方式和调用设置发送这条消息。', sendBlocked)} onClick={send}><ArrowUp size={15} />{multi ? tr('发送给') + ' ' + audience.length + ' ' + tr('人') : askBroadcast ? tr('请它广播') : tr('发送')}</button>
                  </div>
                </div>
              </div>
  );
  const guide = (
    <section className="run-guidance" aria-label={tr('操作流程')}>
      <details><summary><Info size={15}/>{tr(next[0])}</summary><p>{tr(next[1])}</p></details>
    </section>
  );
  return (
    <>
      <div className="heading workspace-heading">
        <div>
          <h1 title={root.name}>{root.name}</h1>
          {root && <p>{root.spec.project?.name ?? tr('独立任务目录')}<span className="meta-divider">/</span>{tr(strategies[root.spec.strategy] ?? '独立任务')}<span className="meta-divider">/</span>{members.length} {tr('名执行成员')}</p>}
        </div>
        {root && (
          <div className="actions task-controls">
            <Pill state={root.status} />
            {(!analysis || members.some(m=>m.spec.phaseIndex!==undefined)) && <button disabled={!!historyBlocked} {...help('查看和调整成员主动发消息的对象和权限。', historyBlocked)} onClick={() => open('routes', root)}><Network size={15} />{tr('通信关系')}</button>}
            {root.status === 'draft' && <button disabled={!!historyBlocked} {...help('派发前修改任务目录、成员权限和默认调用设置。', historyBlocked)} onClick={() => open('draft-config', root)}>{tr('设置项目与成员')}</button>}
            {['draft', 'paused'].includes(root.status) && (
              <button className="primary" disabled={!!startBlocked} {...help(root.status === 'paused' ? '恢复后续任务分发，等待条件的成员继续等待。' : '按已保存的协作规则派发就绪的成员，并开始调用模型。', startBlocked)} onClick={() => act(root.status === 'paused' ? 'resume' : 'start', { id: root.id })}>
                <Play size={14} fill="currentColor" />{root.status === 'paused' ? tr('恢复') : tr('启动')}
              </button>
            )}
            {root.status === 'running' && <button disabled={!!historyBlocked} {...help('暂停后续派发，已开始的回合可以继续运行。', historyBlocked)} onClick={() => act('pause', { id: root.id })}><Pause size={14} />{tr('暂停分发')}</button>}
            {['running', 'paused'].includes(root.status) && <button disabled={!!historyBlocked} {...help('停止后续派发，并请求取消正在执行的回合。', historyBlocked)} onClick={() => open('stop', root)}><Square size={13} />{tr('停止')}</button>}
            {tab!=='analysis' && tab!=='canvas' && <button title={tr('显示或收起侧栏')} aria-label={tr('显示或收起成员')} aria-pressed={aside} className="icon"
              onClick={()=>tab==='process'?showProcessAside(!aside):showChatAside(!aside)}><PanelRight size={17}/></button>}
          </div>
        )}
      </div>
      <>
          <div className="workspace-bar"><div className="workspace-view-tabs tabs"><button className={tab==='canvas'?'on':''} {...help('查看成员、模型和协作连线。')} onClick={()=>setTab('canvas')}>画布{pendingRoutes?' · 未保存':''}</button><button aria-label={tr('过程控制')} className={tab === 'process' ? 'on' : ''} {...help('查看实际执行步骤、处理审批和调整后续运行。')} onClick={() => setTab('process')}><Activity size={16}/>{tr('过程控制')}{attention > 0 && <span className="process-attention">{attention} {tr('待处理')}</span>}</button><button className={tab === 'chat' ? 'on' : ''} {...help('按时间查看消息、回复和产物，或给一个或多个成员发消息。')} onClick={() => setTab('chat')}><MessageSquare size={16}/>{tr('聊天与产物')}</button>{analysis && <button className={tab === 'analysis' ? 'on' : ''} {...help('并排查看各阶段成员的报告和证据。')} onClick={() => setTab('analysis')}><Columns3 size={16}/>{tr('分析对照')}</button>}</div>{guide}</div>
          {holds.length>0 && <div className="actions hold-list">{holds.map(a=><button key={a.id} onClick={()=>open('artifact',a)}>
            {labels(a.run)} · {a.holds.join('、')} · {tr('查看并审批')}</button>)}</div>}
          {tab!=='chat' && msgs.some(m=>m.response==='blocked' || m.response==='open' && m.mode==='required') &&
            <div className="actions"><button onClick={()=>{filterChannel('*');setTab('chat');}}>{tr('有待答复或受阻的消息，查看收件人')}</button></div>}
          {tab==='canvas'&&attention>0&&<button className="notice" onClick={()=>setTab('process')}>有待处理的审批，打开过程控制</button>}
          {tab==='canvas'?<LiveCanvas pending={pendingRoutes} edit={setPendingRoutes} view={canvasView}
            setView={change => setCanvasView(old => ({ ...old, ...change }))} state={state} root={root} act={act} open={open}/>:tab === 'analysis' ? <AnalysisResults members={members} artifacts={artifacts} open={open} /> : tab === 'process' ? <ProcessConsole root={root} onHistoryChange={setHistoryView} act={act} open={(name, data) => name === 'process-chat' ? setTab('chat') : open(name, data)} composer={composer} composerDirty={!!body.trim() || files.length > 0 || Object.keys(once).length > 0} composerSize={composerSize} setComposerSize={setComposerSize} resetComposerSize={resetComposerSize} inspector={aside} /> : <div ref={workspaceBounds} className={'workspace resizable-workspace ' + (aside ? '' : 'collapsed')}>
            <section className="panel chat">
              <div className="cardhead">
                <h3 className="row"><span className="panel-icon"><MessageSquare size={16} /></span>{tr('任务对话')}</h3>
                <button disabled={multi && !audience.length} {...help('用所选成员创建新话题的独立会话。','请至少选择一位收件人。')} onClick={newTopic}>{tr('新开独立话题')} · {multi?audience.length:recipients.length} {tr('人')}</button>
                <select aria-label={tr('筛选频道')} value={channelFilter} onChange={e=>filterChannel(e.target.value)}>
                  <option value="*">{tr('全部频道')}</option>
                  {channels.map(x=><option key={x} value={'#'+x}>{x?'#'+x:tr('默认')}</option>)}
                </select>
                <small>{msgs.filter(m=>m.response==='open' && m.mode==='required').length} {tr('待答复')} · {msgs.length} {tr('条投递')}</small>
              </div>
              <Conversation state={state} root={root} messages={msgs} turns={turns} artifacts={artifacts} channel={channelFilter} act={act} open={open}/>
              <ResizeHandle label="调整聊天输入区高度" axis="y" direction={-1} value={clampSize(composerSize, 100, composerMax)} min={100} max={composerMax} onChange={setComposerSize} onReset={resetComposerSize} />
              <div className="workspace-compose" style={{ height: clampSize(composerSize, 100, composerMax) }}>{composer}</div>
            </section>
            {aside && (
              <><ResizeHandle label="调整聊天成员栏宽度" direction={-1} value={clampSize(memberSize, 240, memberMax)} min={240} max={memberMax} onChange={setMemberSize} onReset={resetMemberSize} /><aside className="panel members" style={{ width: clampSize(memberSize, 240, memberMax) }}>
                <div className="cardhead"><h3 className="row"><Users size={16} />{tr('执行成员')}</h3><span className="member-count">{members.length}</span></div>
                <div className="member-list">
                  {!members.length && <div className="member muted"><Layers3 size={16} />{tr('创建任务后显示绑定的成员')}</div>}
                  {members.map((m, i) => (
                    <div className="member" key={m.id}>
                      <ToolMark provider={m.spec.provider}/>
                      <div className="grow">
                        <div className="member-heading"><b>{m.name}</b><Pill state={m.status} /></div>
                        <small className="member-model">{executors[m.spec.provider]} · {state.sessions.find((s: R) => s.run === m.id && s.active)?.model ?? tr('执行器默认')}</small>
                        <small className="path-text member-directory" title={m.spec.workspace?.binding?.directory}>{m.spec.workspace?.binding?.directory ?? tr('独立目录')}</small>
                        {m.reason && <small className="member-reason">{m.reason}</small>}
                        <button className="text-button" onClick={() => open('member', { ...m, index: i })}>{tr('任务详情')}<ArrowRight size={13} /></button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="run-summary">
                  <h3><Box size={15} />{tr('运行记录')}</h3>
                  <div className="run-stats"><div><strong>{turns.length}</strong><small>{tr('回合记录')}</small></div><div><strong>{artifacts.filter((a) => a.status === 'accepted').length}</strong><small>{tr('合格产物')}</small></div></div>
                  <div className="run-facts"><small>{tr('费用未计量')}</small><small>{tr('创建于')}{formatTime(root.created)}</small></div>
                </div>
              </aside></>
            )}
          </div>}
      </>
    </>
  );
}
