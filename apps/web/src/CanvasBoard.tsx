import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Background, BaseEdge, Controls, EdgeLabelRenderer, Handle, MarkerType, Position, ReactFlow,
  getBezierPath, type Edge, type EdgeProps, type Node, type NodeProps, type ReactFlowInstance,
} from '@xyflow/react';
import { ArrowRight, ArrowRightLeft, ChevronDown, CirclePlus, Crosshair, GitBranch, MessageSquare, MousePointer2, Plus, Radio, Trash2, Unplug, X } from 'lucide-react';
import { executors, type RecordData as R } from './api.ts';
import { Status, ToolMark } from './Interface.tsx';
import { LinkEditor, handoffRouteHelp, messageRouteHelp } from './LinkEditor.tsx';
import { help } from './ControlHints.tsx';
import { ResizeHandle, clampSize, usePanelBounds, usePanelSize } from './ResizeHandle.tsx';
import { tr } from './locale.ts';

export type Point={x:number;y:number};
export type Wire={from:string;to:string;handoff:boolean};
export const dragType='application/x-workbench-tool';
const width=216,height=132;
const phaseWaitHelp = 'B 等待前序阶段完成。这条线只表示等待。';
const port=(side:Position,type:'source'|'target',id?:string,blocked?:string)=>
  <Handle type={type} id={id} position={side} className={id?'aux-port':'main-port'}
    isConnectable={!id && !blocked} isConnectableStart={!id && !blocked} isConnectableEnd={!id && !blocked}
    aria-disabled={!id && !!blocked || undefined}
    {...(!id && help(blocked ?? (type === 'source' ? '从此处拖到另一成员左侧的圆点，建立当前类型的连线。' : '把另一成员右侧的圆点拖到这里，连接到此成员。')))}/>;
function AgentBlock({data}:NodeProps<Node<R>>){
  const m=data.member;
  const team=m.kind==='team';
  return <div className={'agent-block'+(data.active?' chosen':'')+(m.muted?' silent':'')}>
    {port(Position.Left,'target',undefined,data.blocked)}{port(Position.Right,'source',undefined,data.blocked)}
    {port(Position.Left,'source','back')}{port(Position.Right,'target','back')}
    {port(Position.Top,'target','top')}{port(Position.Bottom,'source','bottom')}
    {port(Position.Top,'source','top')}{port(Position.Bottom,'target','bottom')}
    <div className="block-title">
      <ToolMark provider={team?'team':m.provider} small/>
      <strong title={m.name}>{m.name || m.key}</strong>
      {data.remove && <button type="button" className="nodrag nopan block-delete" aria-label={tr('删除成员块')+' '+m.name}
        {...help('移出此成员，并清理与其相连的线。')} onClick={e=>{e.stopPropagation();data.remove();}}><Trash2 size={16}/></button>}
    </div>
    <button type="button" className="nodrag nopan block-model" {...help(team?'打开子团队，查看其中的成员和连线。':data.modelHelp)}
      aria-haspopup={team?undefined:'dialog'} aria-label={tr(team?'打开子团队':'选择模型')+' '+m.name}
      onClick={e=>{e.stopPropagation();data.pickModel();}}>
      {team?<><span>{tr('打开子团队')}</span><ArrowRight size={14}/></>:<><span>{data.model}</span><ChevronDown size={14}/></>}
    </button>
    <div className="block-foot">
      {m.status?<Status state={m.status}/>:<small>{executors[m.provider] ?? tr('子团队')}</small>}
      {m.broadcast && <Radio size={14} aria-label={tr('可广播')}/>}
      {!team && <small>{m.muted?tr('已禁言'):data.handoff?tr(m.analysisPhase?'后续成员':'转交'):tr('发给')} {m.muted?'':data.count}</small>}
    </div>
  </div>;
}
function RouteEdge(p:EdgeProps<Edge<R>>){
  const [path,x,y]=getBezierPath(p);
  const selected=!!p.data?.active;
  const diagonal=Math.abs(p.targetX-p.sourceX)>32 && Math.abs(p.targetY-p.sourceY)>height/2;
  const labelX=x+(diagonal?(p.sourceX-p.targetX)*.1:0);
  const labelY=y+(diagonal?Math.sign(p.sourceY-p.targetY)*Math.min(34,Math.abs(p.targetY-p.sourceY)*.18):0);
  return <>
    <g {...help(p.data?.description ?? '')}>
      <BaseEdge id={p.id} path={path} markerStart={p.markerStart} markerEnd={p.markerEnd} style={p.style} interactionWidth={26}/>
    </g>
    {(selected || p.data?.labelled) && <EdgeLabelRenderer>
      <div className={'wire-label nodrag nopan'+(selected?' chosen':'')} style={{transform:'translate(-50%,-50%) translate('+labelX+'px,'+labelY+'px)'}}>
        <button type="button" onClick={()=>p.data?.pick()} aria-label={p.data?.name} {...help(p.data?.description ?? '')}>{p.data?.label}</button>
        {selected && p.data?.remove && <button type="button" aria-label={tr('删除所选连线')} {...help('删除当前方向的连线。')} onClick={()=>p.data?.remove()}><X size={13}/></button>}
      </div>
    </EdgeLabelRenderer>}
  </>;
}
const nodeTypes={agent:AgentBlock},edgeTypes={route:RouteEdge};
export const positionFor=(i:number):Point=>({x:(i%2)*344,y:Math.floor(i/2)*206});
export function vacant(rows:R[],point?:Point){
  const used=rows.map((m,i)=>m.position ?? positionFor(i));
  for(let i=0;i<160;i++){
    const p=point?{x:point.x+(i%3)*42,y:point.y+Math.floor(i/3)*166}:positionFor(i);
    if(!used.some(a=>Math.abs(a.x-p.x)<width+84 && Math.abs(a.y-p.y)<height+24))return p;
  }
  return positionFor(rows.length);
}
export function linked(rows:R[],w:Wire){
  const from=rows.find(m=>m.key===w.from),to=rows.find(m=>m.key===w.to);
  return !!(from && to && (w.handoff?to.needs?.includes(w.from):from.targets?.includes(w.to)));
}
function waitsForPhase(target: R, from: string) {
  return target.phaseIndex !== undefined && !Object.hasOwn(target.inputRules ?? {},from);
}
export function connect(rows:R[],wire:Wire,enabled:boolean):R[]{
  const {from,to,handoff}=wire;
  if(from===to || !rows.some(m=>m.key===from) || !rows.some(m=>m.key===to))return rows;
  const owner=handoff?to:from,other=handoff?from:to,list=handoff?'needs':'targets',rules=handoff?'inputRules':'links';
  return rows.map(m=>{
    if(m.key!==owner)return m;
    const keys=(m[list] ?? []).filter((k:string)=>k!==other);
    const next={...m,[list]:enabled?[...keys,other]:keys};
    if(!enabled){
      next[rules]=Object.fromEntries(Object.entries(m[rules] ?? {}).filter(([k])=>k!==other));
      if(!handoff && !keys.length)next.broadcast=false;
    }
    return next;
  });
}
export function Palette({add,blocked,compact=false}:{add:(provider:string,point?:Point)=>void;blocked?:string;compact?:boolean}){
  return <div className={'canvas-palette'+(compact?' compact':'')} aria-label={tr('工具面板')}>
    <div className="palette-title"><CirclePlus size={17}/><strong>{tr('添加 Agent')}</strong></div>
    <small>{tr('点击添加，或拖到画布')}</small>
    <div className="palette-items">{Object.entries(executors).map(([id,name])=>
      <button key={id} type="button" disabled={!!blocked} {...help('点击添加一个成员，也可以把工具拖到画布上。',blocked)} aria-label={tr('添加')+' '+name}
        draggable={!blocked} onDragStart={e=>{e.dataTransfer.setData(dragType,id);e.dataTransfer.effectAllowed='copy';}}
        onClick={()=>add(id)}><ToolMark provider={id} small/><span>{name}</span><Plus size={15}/></button>)}</div>
  </div>;
}
type Props={
  members:R[]; selected:string; wire:Wire|null; handoff:boolean; setHandoff:(v:boolean)=>void;
  select:(key:string,settings?:boolean)=>void; selectWire:(w:Wire|null)=>void;
  pickModel:(key:string)=>void;
  update:(rows:R[])=>void; move:(key:string,position:Point)=>void; add?:(provider:string,point?:Point)=>void;
  remove?:(key:string)=>void; messageBlocked?:string; handoffBlocked?:string; addBlocked?:string; model?:(m:R)=>string;
  modelHelp?:(m:R)=>string;
  children?:React.ReactNode; toolbar?:React.ReactNode; empty?:React.ReactNode;
};
export function CanvasBoard({members,selected,wire,handoff,setHandoff,select,selectWire,pickModel,update,move,add,remove,
  messageBlocked,handoffBlocked,addBlocked,model,modelHelp,children,toolbar,empty}:Props){
  const graph=useRef<ReactFlowInstance<Node<R>,Edge<R>>|null>(null);
  const [moving,drag]=useState<Record<string,Point>>({});
  const [menu,popup]=useState<{x:number;y:number;point:Point}|null>(null);
  const [over,hover]=useState(false);
  const map=useRef<HTMLDivElement>(null);
  const [boardRef, bounds] = usePanelBounds();
  const [measureMap, mapBounds] = usePanelBounds();
  const setMap = useCallback((node: HTMLDivElement | null) => {
    map.current = node;
    measureMap(node);
  }, [measureMap]);
  const [preferredWidth, setInspectorWidth, resetInspectorWidth] = usePanelSize('canvasInspector', 244, 560);
  const boardWidth = bounds.width || 1040;
  const inspectorLimit = Math.max(244, Math.min(560, boardWidth - (boardWidth < 760 ? 236 : 366)));
  const inspectorWidth = clampSize(preferredWidth, 244, inspectorLimit);
  const signature=JSON.stringify(members.map(m=>m.key));
  const blocked=handoff?handoffBlocked:messageBlocked;
  const editable=!blocked;
  const paletteBlocked=addBlocked ?? (members.length>=32?'画布最多可添加 32 个成员。':undefined);
  const switchHelp=(description:string,reason?:string)=>[tr(description),reason && tr(reason)].filter(Boolean).join('\n');
  useEffect(()=>{
    drag({});popup(null);
    const frame=requestAnimationFrame(()=>void graph.current?.fitView({padding:.2,maxZoom:1.06}));
    return ()=>cancelAnimationFrame(frame);
  },[signature]);
  function pick(w:Wire){if(members.find(m=>m.key===w.from)?.kind!=='team')select(w.from);selectWire(w);}
  function cut(w:Wire){if(!editable)return;update(connect(members,w,false));selectWire(null);}
  const nodes:Node<R>[]=members.map((m,i)=>({
    id:m.key,type:'agent',position:moving[m.key] ?? m.position ?? positionFor(i),width,height,
    ariaLabel:m.name,draggable:true,connectable:editable,
    data:{member:m,active:m.key===selected,blocked,model:model?.(m) || m.callDefaults?.model || m.model || tr('选择模型'),
      modelHelp:modelHelp?.(m) ?? '选择此成员的默认模型，供启动和后续调用使用。',
      handoff,count:handoff?members.filter(x=>x.needs?.includes(m.key)).length:(m.targets ?? []).length,
      remove:remove?()=>remove(m.key):undefined,pickModel:()=>m.kind==='team'?select(m.key,true):pickModel(m.key)},
  }));
  const edges:Edge<R>[]=[];
  for(const a of nodes)for(const b of nodes){
    const w={from:a.id,to:b.id,handoff};
    if(!linked(members,w))continue;
    const both=!handoff && linked(members,{...w,from:b.id,to:a.id});
    if(both && a.id>b.id)continue;
    const active=!!wire && wire.handoff===handoff && ((wire.from===a.id && wire.to===b.id)||(both && wire.from===b.id && wire.to===a.id));
    const direction=both && (active?wire?.from===b.id:selected===b.id)?{...w,from:b.id,to:a.id}:w;
    const vertical=Math.abs(b.position.x-a.position.x)<width*.72,down=b.position.y>a.position.y,back=b.position.x<a.position.x;
    const rule=handoff?b.data.member.inputRules?.[a.id]:a.data.member.links?.[b.id];
    const waiting=handoff && waitsForPhase(b.data.member,a.id);
    const color=active?'#e68831':waiting?'#77849c':handoff?'#149683':'#5875df';
    const marker={type:MarkerType.ArrowClosed,color,width:18,height:18};
    const label=both?'双向':handoff?(waiting?'等待阶段':'转交'):({copy:'抄送',required:'必答',analyze:'分析',work:'执行'} as R)[rule?.mode] ?? '消息';
    edges.push({id:JSON.stringify([a.id,b.id]),type:'route',source:a.id,target:b.id,
      sourceHandle:vertical?(down?'bottom':'top'):back?'back':undefined,targetHandle:vertical?(down?'top':'bottom'):back?'back':undefined,
      markerEnd:marker,markerStart:both?marker:undefined,style:{stroke:color,strokeWidth:active?3:2,strokeDasharray:waiting?'2 5':handoff?'7 5':undefined},
      data:{active,label:tr(label),labelled:nodes.length<=5,name:tr('配置连线')+' '+a.data.member.name+' → '+b.data.member.name,
        description:switchHelp(waiting?phaseWaitHelp:handoff?handoffRouteHelp:messageRouteHelp,blocked),
        pick:()=>pick(direction),remove:editable?()=>cut(direction):undefined},
    });
  }
  function point(x:number,y:number){
    const p=graph.current?.screenToFlowPosition({x,y}) ?? {x,y};
    return {x:Math.round(p.x-width/2),y:Math.round(p.y-height/2)};
  }
  function showMenu(x:number,y:number){
    if(!add || !map.current || paletteBlocked)return;
    const r=map.current.getBoundingClientRect();
    popup({x:Math.max(8,Math.min(x-r.left,r.width-220)),y:Math.max(8,Math.min(y-r.top,r.height-375)),point:point(x,y)});
  }
  return <section ref={boardRef} className="canvas-board" aria-label={tr('协作画布')}
    style={{'--canvas-inspector-width': inspectorWidth+'px'} as React.CSSProperties} onKeyDown={e=>{
    if(e.key==='Escape'){popup(null);selectWire(null);}
    if(e.key!=='Delete'||!(e.target as HTMLElement).closest('.canvas-map')||(e.target as HTMLElement).closest('input,textarea,select'))return;
    if(wire)cut(wire);else if(selected)remove?.(selected);
  }}>
    {add && <Palette add={add} blocked={paletteBlocked}/>}
    <div ref={setMap} className={'canvas-map'+(over?' drop-ready':'')}
      onDragOver={e=>{if(add && !paletteBlocked && e.dataTransfer.types.includes(dragType)){e.preventDefault();e.dataTransfer.dropEffect='copy';hover(true);}}}
      onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as globalThis.Node|null))hover(false);}}
      onDrop={e=>{e.preventDefault();hover(false);const id=e.dataTransfer.getData(dragType);if(add && !paletteBlocked && Object.hasOwn(executors,id))add(id,point(e.clientX,e.clientY));}}>
      <div className="canvas-tools">
        <div className="canvas-switch">
          <button type="button" aria-pressed={!handoff} {...help(switchHelp(messageRouteHelp,messageBlocked))} onClick={()=>{setHandoff(false);selectWire(null);}}><MessageSquare size={15}/>{tr('消息连线')}</button>
          <button type="button" aria-pressed={handoff} {...help(switchHelp(handoffRouteHelp,handoffBlocked))} onClick={()=>{setHandoff(true);selectWire(null);}}><GitBranch size={15}/>{tr('交付连线')}</button>
        </div>
        {toolbar}
        <button type="button" className="canvas-fit" aria-label={tr('显示全部节点')} {...help('重新缩放并居中，让所有成员块进入视野。')} onClick={()=>void graph.current?.fitView({padding:.2,maxZoom:1.06})}><Crosshair size={16}/></button>
      </div>
      <ReactFlow<Node<R>,Edge<R>> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        onInit={instance=>{graph.current=instance;}} fitView fitViewOptions={{padding:.2,maxZoom:1.06}}
        minZoom={.14} maxZoom={1.7} deleteKeyCode={null} zoomOnDoubleClick={false} nodesConnectable={editable}
        autoPanOnConnect={mapBounds.width >= 420}
        onNodeClick={(_,n)=>{popup(null);select(n.id);}}
        onNodeDoubleClick={(_,n)=>select(n.id,true)}
        onNodeDrag={(_,n)=>drag({[n.id]:n.position})}
        onNodeDragStop={(_,n)=>{move(n.id,n.position);drag({});}}
        onEdgeClick={(_,edge)=>edge.data?.pick()}
        onPaneClick={e=>{popup(null);if(e.detail===2)showMenu(e.clientX,e.clientY);else select('');}}
        onPaneContextMenu={e=>{e.preventDefault();showMenu(e.clientX,e.clientY);}}
        onConnect={c=>{
          if(!editable||c.source===c.target)return;
          const w={from:c.source,to:c.target,handoff};
          if(!linked(members,w))update(connect(members,w,true));
          pick(w);
        }}>
        <Background gap={22} size={1.35}/><Controls showInteractive={false} showFitView={false}/>
      </ReactFlow>
      {!members.length && <div className="canvas-empty"><CirclePlus size={38} strokeWidth={1.45}/>
        <h2>{tr('添加第一个 Agent')}</h2><p>{tr('从左侧点击或拖入工具，同一种工具可以添加多次。')}</p>
        {add && <button type="button" className="primary" disabled={!!paletteBlocked} {...help('打开工具菜单，在画布上添加成员。',paletteBlocked)} onClick={e=>showMenu(e.clientX,e.clientY)}><Plus size={16}/>{tr('添加工具')}</button>}{empty}
      </div>}
      {menu && add && <div className="canvas-menu" style={{left:menu.x,top:menu.y}}>
        <button type="button" className="icon dismiss-menu" aria-label={tr('关闭工具菜单')} onClick={()=>popup(null)}><X size={16}/></button>
        <Palette compact blocked={paletteBlocked} add={id=>{add(id,menu.point);popup(null);}}/>
      </div>}
      <div className="canvas-caption"><MousePointer2 size={14}/><span>{members.length} {tr('个成员')} · {edges.length} {tr('条连线')}</span>
        <span>{tr(blocked ?? '右侧圆点拖到左侧圆点 · 点线编辑')}</span></div>
    </div>
    {children && <>
      <div className="canvas-divider"><ResizeHandle label="调整右侧详情宽度" value={inspectorWidth} min={244} max={inspectorLimit}
        direction={-1} onChange={setInspectorWidth} onReset={resetInspectorWidth}/></div>
      {children}
    </>}
  </section>;
}

export function WirePanel({members,wire,update,select,blocked}:{members:R[];wire:Wire;update:(rows:R[])=>void;select:(w:Wire|null)=>void;blocked?:string}){
  const a=members.find(m=>m.key===wire.from),b=members.find(m=>m.key===wire.to);
  if(!a||!b)return null;
  const other={...wire,from:b.key,to:a.key},reverse=linked(members,other);
  const owner=wire.handoff?b:a,field=wire.handoff?'inputRules':'links',key=wire.handoff?a.key:b.key;
  const editable=!blocked;
  return <div className="wire-inspector">
    <h3>{tr(wire.handoff?'交付规则':'通信规则')}</h3>
    <div className="wire-names"><strong>{a.name}</strong><ArrowRight size={17}/><strong>{b.name}</strong></div>
    {blocked && <small>{tr(blocked)}</small>}
    {!wire.handoff && <div className="wire-actions">
      {reverse && <button type="button" onClick={()=>select(other)}><ArrowRightLeft size={14}/>{tr('编辑反向')}</button>}
      {editable && !reverse && <button type="button" onClick={()=>update(connect(members,other,true))}>{tr('允许双向通信')}</button>}
      {editable && <label className="route-check"><input type="checkbox" checked={!!a.broadcast} onChange={e=>update(members.map(m=>m===a?{...m,broadcast:e.target.checked}:m))}/>{tr('允许发送者向已连接成员广播')}</label>}
    </div>}
    {wire.handoff && waitsForPhase(b,a.key) ? <p>{tr('此连线仅等待前序阶段完成。')}</p> : <>
      <small>{tr(wire.handoff?handoffRouteHelp:messageRouteHelp)}</small>
      <LinkEditor key={JSON.stringify(wire)} direct={!wire.handoff} disabled={!editable} blocked={blocked} rule={owner[field]?.[key] ?? {}}
        set={rule=>update(members.map(m=>m===owner?{...m,[field]:{...m[field],[key]:rule}}:m))}/>
    </>}
    {editable && <button type="button" className="canvas-danger" onClick={()=>{update(connect(members,wire,false));select(reverse?other:null);}}><Unplug size={16}/>{tr('删除此方向连线')}</button>}
  </div>;
}
