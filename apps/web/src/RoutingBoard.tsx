import React, { useRef, useState } from 'react';
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type NodeProps, type Node } from '@xyflow/react';
import { Trash2, Radio, Network, ArrowRight, Plus, Settings2, Crosshair, GitBranch, MessagesSquare } from 'lucide-react';
import { ToolMark } from './Interface.tsx';
import { executors, type RecordData as R } from './api.ts';
import { tr } from './locale.ts';
import type { Act } from './Forms.tsx';
import { LinkEditor, handoffRouteHelp, messageRouteHelp, splitNames } from './LinkEditor.tsx';
import { conditions, deliveryModes, type LinkRule } from '../../../packages/contracts/communication.ts';
import { CallEditor } from './CallEditor.tsx';
import { help } from './ControlHints.tsx';

function Card({ data, isConnectable }: NodeProps<Node<R>>) {
  const { member: m, active, output } = data;
  return <div className={'route-card' + (active ? ' active' : '')}>
    <Handle type="target" position={Position.Left} isConnectable={isConnectable} />
    <div className="node-tool"><ToolMark provider={m.teamId || m.kind==='team'?undefined:m.provider} small/>
      <small>{m.teamId || m.kind === 'team' ? tr('子团队入口') : executors[m.provider] ?? m.provider}</small>
      {m.broadcast && <Radio size={15} aria-label={tr('可广播')} />}</div>
    {data.remove && <button type="button" className="nodrag canvas-danger" aria-label={tr('删除成员块')+' '+m.name} onClick={e=>{e.stopPropagation();data.remove();}}><Trash2 size={14}/>{tr('移除')}</button>}
    <strong title={m.name}>{m.name || m.key}</strong>
    <span title={m.model}>{m.muted ? tr('已禁言') : m.model || tr('执行器默认模型')}</span>
    <small className="node-output">{output}</small>
    <Handle type="source" position={Position.Right} isConnectable={isConnectable && !m.teamId && m.kind !== 'team'} />
  </div>;
}
const nodeTypes = { member: Card };
type Props = {
  removeNode?:(index:number)=>void; members: R[]; update: (members: R[]) => void; selected?: number; select?: (i: number) => void;
  readOnly?: boolean; independent?: boolean; picker?: React.ReactNode; handoffs?: 'edit' | 'view'; phase?:boolean;
};
export function RoutingBoard({ removeNode,members, update, selected, select, readOnly, independent, picker, handoffs, phase }: Props) {
  const [index, setIndex] = useState(0);
  const [transfer, showTransfer] = useState(false);
  const [focus, setFocus] = useState('');
  const board=useRef<HTMLElement>(null);
  const locate=useRef<((id:string)=>void) | null>(null);
  const forwardResults = !!handoffs && transfer && !independent;
  const [layout, setLayout] = useState<Record<string, Pick<Node, 'measured' | 'selected'> & { position?: Node['position'] }>>({});
  const active = Math.min(selected ?? index, members.length - 1);
  const choose = select ?? setIndex;
  const current = members[active];
  if (!current) return null;
  const editable = !readOnly && !independent && (!forwardResults || handoffs === 'edit');
  const blocked = editable ? undefined : forwardResults ? '任务配置已确定交付依赖，这里可以查看。' : '当前通信关系只能查看。';
  const sender = (m: R) => !m.teamId && m.kind !== 'team';
  const peers = (m: R) => members.filter(x => x !== m);
  const output = (m: R) => peers(m).filter(x => forwardResults ? x.needs?.includes(m.key) : m.targets?.includes(x.key));
  function editLink(a:number,b:number) {
    choose(a);
    const id=members[a].key+'>'+members[b].key;
    setFocus(id);
    requestAnimationFrame(()=>{
      const detail=Array.from(board.current?.querySelectorAll<HTMLElement>('[data-link]') ?? []).find(el=>el.dataset.link===id);
      detail?.scrollIntoView({block:'start'});
      detail?.querySelector('summary')?.focus({preventScroll:true});
    });
  }
  function ruleFor(x:R):LinkRule {
    return (forwardResults ? x.inputRules?.[current.key] : current.links?.[x.key]) ?? {};
  }
  function patch(m: R, fields: R) { update(members.map(x => x === m ? { ...x, ...fields } : x)); }
  function link(from: number, to: number, on: boolean) {
    const a = members[from], b = members[to];
    if (!editable || !a || !b || a === b || !sender(a)) return;
    if (forwardResults) {
      const needs = (b.needs ?? []).filter((k: string) => k !== a.key);
      patch(b, { needs: on ? [...needs, a.key] : needs });
      choose(from);
      return;
    }
    const rest = (a.targets ?? []).filter((k: string) => k !== b.key);
    patch(a, { targets: on ? [...rest, b.key] : rest, broadcast: a.broadcast && (on || rest.length > 0) });
    choose(from);
  }
  const nodes = members.map((m, i) => ({
    id: String(i), type: 'member', ariaLabel: m.name,
    ...layout[m.key],
    position: layout[m.key]?.position ?? m.position ?? (members.length === 3
      ? { x: i ? 294 : 0, y: [80, 0, 160][i] }
      : { x: (i % 2) * 294, y: Math.floor(i / 2) * 160 }),
    data: { member: m, remove:removeNode?()=>removeNode(i):undefined, active: i === active, output: independent ? tr('首轮独立') : tr(forwardResults ? '自动交给' : '可发给') + ' ' + output(m).length + ' ' + tr('人') },
  }));
  const color = forwardResults ? '#15947f' : '#6178ed';
  const arrow = { type: MarkerType.ArrowClosed, color, width: 19, height: 19 };
  const edges = independent ? [] : members.flatMap((m, i) => output(m).flatMap(x => {
    const j = members.indexOf(x), mutual = output(x).includes(m);
    if (mutual && j < i) return [];
    const forward = nodes[i].position.x <= nodes[j].position.x;
    const rule:LinkRule=forwardResults ? x.inputRules?.[m.key] ?? {} : m.links?.[x.key] ?? {};
    const label=mutual?'双向':forwardResults?'转交':({direct:'单发',copy:'抄送',required:'必答',analyze:'分析',work:'执行'} as const)[rule.mode ?? 'direct'];
    const selected=i===active || j===active;
    return [{ id: i + '-' + j, source: String(forward ? i : j), target: String(forward ? j : i),
      label:members.length<=3 && selected?tr(label):undefined,labelStyle:{fill:'var(--ink)',fontSize:12},
      labelBgStyle:{fill:'var(--paper)',stroke:'var(--line)'},labelBgBorderRadius:6,
      interactionWidth:24,
      markerStart: mutual || !forward ? arrow : undefined, markerEnd: mutual || forward ? arrow : undefined,
      style: { stroke: color, strokeDasharray: forwardResults ? '6 4' : undefined, strokeWidth: selected ? 2.3 : 1.4,opacity:selected?1:.48 },
    }];
  }));
  return <section ref={board} className={'routing-board'+(forwardResults?' handoff-board':'')} data-landmark={phase?undefined:independent?'分析成员':'通信画布'} tabIndex={-1} aria-label={tr('成员通信图')}>
    <div className="route-title"><Network size={18} /><strong>{tr(independent ? '分析成员' : '成员通信图')}</strong>
      <small>{members.length} {tr('个成员')}</small></div>
    {handoffs && !independent && <div className="route-modes route-quick">
      <button type="button" aria-pressed={!forwardResults} {...help(messageRouteHelp)} onClick={() => showTransfer(false)}><MessagesSquare size={16}/>{tr('谁能给谁发消息')}</button>
      <button type="button" aria-pressed={forwardResults} {...help(handoffRouteHelp)} onClick={() => showTransfer(true)}><GitBranch size={16}/>{tr('交付后自动传给')} · {members.reduce((n,m) => n + (m.needs?.length ?? 0), 0)}</button>
    </div>}
    <p className="field-help">{tr(independent ? '点击成员选择工具和模型。首轮分别分析，全部提交后才交换原文。' : forwardResults
      ? '虚线表示自动转交。接收者等所有前置结果通过验收再开始。此设置独立于消息权限，不能形成循环。'
      : '从发送者右侧拖到接收者左侧，或勾选收件人。点箭头或展开下方连线规则，设置抄送、必答和共享范围。')}</p>
    {editable && !forwardResults && <div className="actions route-quick">
      {sender(current) && <button type="button" disabled={members.length < 2} data-disabled-reason={tr('再添加一名成员即可连线。')} onClick={() => patch(current, { targets: peers(current).map(x => x.key), broadcast: true })}>{tr('允许当前成员向全组广播')}</button>}
      <button type="button" disabled={members.length < 2} data-disabled-reason={tr('再添加一名成员即可连线。')} onClick={() => update(members.map(m => sender(m) ? { ...m, targets: peers(m).map(x => x.key) } : m))}>{tr('全部互通')}</button>
      <button type="button" onClick={() => update(members.map(m => ({ ...m, targets: [], broadcast: false })))}>{tr('清空连线')}</button>
      <button type="button" onClick={() => { setLayout(prev => Object.fromEntries(Object.entries(prev).map(([k, v]) => [k, { measured: v.measured }]))); update(members.map(m => ({ ...m, position: undefined }))); }}>{tr('重新排列')}</button>
    </div>}
    <div className="route-layout">
      <div className="route-map">
        <ReactFlow key={members.length} nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.18, maxZoom: 1.05 }}
          onInit={instance=>{locate.current=id=>void instance.fitView({nodes:[{id}],maxZoom:1.1,padding:.4});}}
          minZoom={0.12} maxZoom={1.65} nodesConnectable={editable} deleteKeyCode={null}
          onNodesChange={changes => setLayout(prev => {
            const next = { ...prev };
            for (const c of changes) {
              if (!('id' in c) || !members[+c.id]) continue;
              const key = members[+c.id].key;
              if (c.type === 'dimensions') next[key] = { ...next[key], measured: c.dimensions };
              if (c.type === 'position' && c.position) next[key] = { ...next[key], position: c.position };
              if (c.type === 'select') next[key] = { ...next[key], selected: c.selected };
            }
            return next;
          })}
          onNodeDragStop={(_, n) => { if (!readOnly) patch(members[+n.id], { position: n.position }); }}
          onNodeClick={(_, n) => choose(+n.id)}
          onEdgeClick={(_,edge)=>{
            const [a,b]=edge.id.split('-').map(Number);
            if (b===active && output(members[b]).includes(members[a])) editLink(b,a);
            else editLink(a,b);
          }}
          onConnect={c => link(+c.source, +c.target, true)}>
          <Background gap={19} size={1.15} /><Controls showInteractive={false} />
        </ReactFlow>
        <button type="button" className="locate-node" title={tr('定位所选成员')} aria-label={tr('定位所选成员')}
          onClick={()=>locate.current?.(String(active))}><Crosshair size={16}/></button>
      </div>
      <div className="route-inspector">
        <label>{tr('当前成员')}<select value={active} onChange={e => choose(+e.target.value)}>
          {members.map((m, i) => <option key={i} value={i}>{m.name} · {executors[m.provider] ?? tr('子团队')}</option>)}
        </select></label>
        {picker}
        {!independent && sender(current) && <>
          <strong className="route-title"><ArrowRight size={15} />{tr(forwardResults ? '交付后自动传给' : '允许发给')}</strong>
          <div className="route-peers">{members.map((m, i) => i === active ? null :
            <div key={i} className="peer-choice"><label className="route-check"><input type="checkbox" disabled={!editable} checked={output(current).includes(m)}
              {...help(forwardResults ? '让此成员等待当前成员的交付。' : '允许当前成员向此成员主动发送消息。',blocked)}
              onChange={e => link(active, i, e.target.checked)} />{m.name}{!forwardResults && m.targets?.includes(current.key) && <small>{tr('可回发')}</small>}</label>
              {output(current).includes(m) && <button type="button" className="icon" title={tr('连线规则')} aria-label={tr('编辑连线')+' '+current.name+' → '+m.name}
                onClick={()=>editLink(active,i)}><Settings2 size={16}/></button>}</div>)}</div>
          {members.length < 2 && <small>{tr('再添加一名成员即可连线。')}</small>}
          {forwardResults ? editable && <button type="button" onClick={() => update(members.map(m => m === current ? m : {
            ...m, needs: [...new Set([...(m.needs ?? []), current.key])],
          }))}>{tr('把此成员的交付自动发给全组')}</button> : <>
          <label className="route-check route-broadcast"><input type="checkbox" disabled={!editable || (!current.broadcast && !output(current).length)}
            {...help('让此成员可一次发给多个已连线成员。',blocked ?? '先添加至少一条从当前成员发出的消息连线。')}
            checked={!!current.broadcast} onChange={e => patch(current, { broadcast: e.target.checked })} /><Radio size={16} />{tr('允许此成员群发和广播')}</label>
          <small>{tr('广播只到已连线的收件人。单向连线不会自动允许回复。')}</small>
          {current.broadcast && <small>{tr('这项授权允许成员主动群发。要在交付时自动发送，请设置自动转交。')}</small>}
          {current.tools && !['workbench_send_message','workbench_request_work','workbench_reply'].some(t => current.tools.includes(t)) &&
            <small className="notice">{tr('此成员未启用消息工具，连线不会开启工具权限。')}</small>}
          </>}
        </>}
        {!sender(current) && <small>{tr('发给子团队时由入口成员接收。')}</small>}
      </div>
    </div>
    {!independent && sender(current) && <>
      {!forwardResults && !phase && <div className="twocol route-person" key={current.key}>
        <label>{tr('所属组，逗号分隔')}<input disabled={!editable} defaultValue={(current.groups ?? []).join(', ')}
          {...help('输入一个或多个组名。发送消息时可按组选择收件人。',blocked)}
          placeholder={tr('例如 分析组，复核组')} onBlur={e=>patch(current,{groups:splitNames(e.target.value)})}/></label>
        <label className="route-check"><input type="checkbox" disabled={!editable} {...help('暂停此成员主动发消息和回传答复。',blocked)} checked={!!current.muted}
          onChange={e=>patch(current,{muted:e.target.checked})}/>{tr('禁言，暂停主动发送和回传')}</label>
      </div>}
      {output(current).map(x=>{
        const rule=ruleFor(x), id=current.key+'>'+x.key;
        return <details key={id+String(forwardResults)} data-link={id} className="link-detail" open={focus===id}>
          <summary onClick={e=>{e.preventDefault();setFocus(focus===id?'':id);}}>
            {current.name} → {x.name} · {tr(forwardResults?'自动转交':deliveryModes[rule.mode ?? 'direct'])}
            {rule.channel && ' · #'+rule.channel}{rule.once && ' · '+tr('仅一次')}{rule.nextTurnOnly && ' · '+tr('仅首回合')}
            {rule.condition && rule.condition!=='always' && ' · '+tr(conditions[rule.condition])}
            {rule.fields && ' · '+rule.fields.join(' / ')} · {tr('连线规则')}
          </summary>
          {!forwardResults && x.needs?.includes(current.key) && <p className="notice">{tr('这两人还设置了自动转交。请在自动转交连线上单独核对共享范围。')}</p>}
          <LinkEditor direct={!forwardResults} disabled={!editable} blocked={blocked} rule={rule} set={r=>forwardResults
            ? patch(x,{inputRules:{...x.inputRules,[current.key]:r}})
            : patch(current,{links:{...current.links,[x.key]:r}})}/>
          {current.id && !forwardResults && (rule.once || rule.nextTurnOnly) &&
            <label className="route-check"><input type="checkbox" checked={current.renew?.includes(x.key) ?? false}
              onChange={e=>patch(current,{renew:e.target.checked?[...(current.renew ?? []),x.key]:(current.renew ?? []).filter((k:string)=>k!==x.key)})}/>
              {tr('保存时重新授予这条临时连线')}</label>}
        </details>;
      })}
    </>}
    {!independent && <div className="route-summary">{members.filter(m => output(m).length).map((m, i) =>
      <div key={i}><b>{m.name}</b> → {output(m).map(x => x.name).join('、')} {forwardResults ? <em>{tr('自动转交')}</em> : m.broadcast && <em>{tr('可广播')}</em>}</div>)}</div>}
  </section>;
}

export function ToolShelf({ add, disabled }: { add: (provider: string) => void; disabled?: boolean }) {
  return <div className="tool-shelf"><strong>{tr('点击工具添加成员')}</strong>
    <div>{Object.entries(executors).map(([key, label]) =>
      <button type="button" key={key} disabled={disabled} data-disabled-reason={tr('已达到本任务的成员数量上限。')} onClick={() => add(key)}><ToolMark provider={key} small/>{label}<Plus size={14} /></button>)}</div>
  </div>;
}

const config=(m:R)=>JSON.stringify([m.targets ?? [],!!m.broadcast,m.links ?? {},m.groups ?? [],!!m.muted]);
export function RouteDialog({ root, state, act, done }: { root: R; state: R; act: Act; done: () => void }) {
  const teams: R[] = state.runs.filter((r: R) => r.root === root.id && r.kind === 'team');
  const [parent, setParent] = useState(root.id);
  const [rows, setRows] = useState<R[]>(() => state.runs.filter((r: R) => r.root === root.id && r.parent && r.status!=='skipped')
    .map((r: R) => ({ ...r.spec, id: r.id, kind: r.kind, name: r.name, parent: r.parent, generation: r.generation,
      before: config(r.spec) })));
  const phases=[...new Set(rows.filter(m=>m.parent===parent && m.phaseIndex!==undefined).map(m=>m.phaseIndex))];
  const [stage,setStage]=useState(phases.find(i=>rows.some(m=>m.phaseIndex===i && state.runs.some((r:R)=>r.id===m.id && ['running','queued'].includes(r.status)))) ?? phases[0]);
  const members = rows.filter(m => m.parent === parent && (!phases.length || m.phaseIndex===stage));
  const changed = members.filter(m => m.kind === 'agent' && (m.before !== config(m) || m.renew?.length));
  const [guest,setGuest]=useState<R>({provider:'codex',name:'',callDefaults:{}});
  const [remove,setRemove]=useState('');
  const adjust=async (data:R)=>{
    setBusy(true);
    try {
      if (await act('membership',{id:root.id,generation:root.generation,contract:root.spec.contractHash,...data})) done();
      else setProblem(true);
    } finally {setBusy(false);}
  };
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const busyReason = busy ? '正在保存，请稍候。' : undefined;
  const changesReason = changed.length ? '请先保存这里的连线修改。' : undefined;
  return <div className="form">
    {teams.length > 1 && <label>{tr('选择团队')}<select disabled={!!changed.length} {...help('切换要查看的团队和成员。',changesReason)} value={parent} onChange={e => setParent(e.target.value)}>
      {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
    {!!phases.length && <div className="route-modes">{phases.map(i=><button key={i} disabled={!!changed.length} aria-pressed={i===stage} {...help('查看这一阶段的通信关系。',changesReason)}
      onClick={()=>setStage(i)}>{i+1} · {rows.find(m=>m.phaseIndex===i)?.analysisPhase}</button>)}</div>}
    <RoutingBoard key={parent+stage} members={members} handoffs={phases.length?undefined:'view'}
      update={next => setRows([...rows.filter(m => !members.includes(m)), ...next])} />
    {!!phases.length && <section><strong>{tr('跨阶段材料')}</strong>{members.flatMap(m=>Object.entries(m.inputRules ?? {}).map(([key,raw])=>{
      const rule=raw as LinkRule;
      return <p key={m.id+key}>{rows.find(x=>x.key===key)?.name ?? key} → {m.name} · {rule.fields?.join(' / ') ?? tr('完整交付')} · {tr(conditions[rule.condition ?? 'always'])}</p>;
    }))}</section>}
    <p>{tr('保存只影响之后的通信。保留原会话、待发消息和历史记录。正在处理的成员须等当前回合或审批结束。')}</p>
    {problem && <p role="alert" className="notice">{tr('未保存。请检查工作台提示，核对成员状态后重试。')}</p>}
    <button className="primary" disabled={!changed.length || busy} {...help('应用成员消息权限，供后续调用使用。',busyReason ?? '当前没有未保存的连线修改。')} onClick={async () => {
      setBusy(true);
      try {
        const result = await act('change_routes', { id: parent, changes: changed.map(m => ({
          id: m.id, generation: m.generation, contract: m.contractHash, targets: m.targets ?? [], broadcast: !!m.broadcast,
          links:m.links,groups:m.groups,muted:!!m.muted,renew:m.renew,
        })) });
        if (result) done(); else setProblem(true);
      } finally { setBusy(false); }
    }}>{tr('保存通信关系')}</button>
    {root.id===parent && ['draft','running','paused'].includes(root.status) && ['parallel','dependency','manual','coordinator'].includes(root.spec.strategy) &&
      members.every(m=>m.kind==='agent' && !m.analysisPhase && !m.sourceChat) &&
      <details><summary>{tr('调整在组成员')}</summary>
        <p>{tr('请先保存连线修改。新成员默认待邀请，不立即调用。移出会保留历史。')}</p>
        <label>{tr('新成员名称')}<input value={guest.name} onChange={e=>setGuest({...guest,name:e.target.value})}/></label>
        <label>{tr('执行工具')}<select value={guest.provider} onChange={e=>setGuest({...guest,provider:e.target.value,callDefaults:{}})}>
          {Object.entries(executors).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <CallEditor key={guest.provider} provider={guest.provider} value={guest.callDefaults} set={callDefaults=>setGuest({...guest,callDefaults})}/>
        <button disabled={busy || !!changed.length || !guest.name.trim()} {...help('新增待邀请成员，等到派单时再开始调用。',busyReason ?? changesReason ?? '请先填写成员名称。')} onClick={()=>adjust(guest)}>{tr('添加待邀请成员')}</button>
        <label>{tr('移出哪位成员')}<select value={remove} onChange={e=>setRemove(e.target.value)}><option value="">{tr('请选择')}</option>
          {members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <button disabled={busy || !!changed.length || !remove || members.length<2} {...help('移出所选成员并保留原有会话记录。',busyReason ?? changesReason ?? (members.length<2 ? '团队至少保留一名成员。' : '请先选择要移出的成员。'))} onClick={()=>adjust({remove})}>{tr('移出并保留历史')}</button>
      </details>}
  </div>;
}
