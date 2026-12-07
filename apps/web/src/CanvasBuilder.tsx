import React, { useState } from 'react';
import { ArrowRight, Check, Copy, FolderGit2, GitBranch, Layers3, Network, Plus, Radio, Save, Settings2, Trash2, Undo2, X } from 'lucide-react';
import { CanvasBoard, connect, linked, vacant, type Point, type Wire, WirePanel } from './CanvasBoard.tsx';
import { newMember, removeMember } from './FreeTeam.tsx';
import { CallEditor, MemberCalls, ModelPicker } from './CallEditor.tsx';
import { MemberWorkspace, memberDirectory, ProjectSelector } from './Projects.tsx';
import { ToolMark } from './Interface.tsx';
import { help } from './ControlHints.tsx';
import { splitNames } from './LinkEditor.tsx';
import { memberProfile, type CallSettings } from '../../../packages/contracts/calls.ts';
import type { ProjectChoice } from '../../../packages/contracts/projects.ts';
import { api, executors, strategies, type RecordData as R } from './api.ts';
import type { Act } from './Forms.tsx';
import { tr } from './locale.ts';

type Snapshot={members:R[];selected:string;entry:string};
export type BoardDraft=Snapshot & {
  title:string;project:ProjectChoice|null;strategy:string;history:Snapshot[];template?:R;
  handoff:boolean;wire:Wire|null;
};
export function emptyBoard(template?:R):BoardDraft {
  const members:R[]=template?.body.members ?? [];
  return {title:template?.body.name ?? '',project:template?.body.defaultProject ?? null,strategy:template?.body.strategy ?? 'dependency',
    template,members,selected:members[0]?.key ?? '',entry:members[0]?.key ?? '',history:[],handoff:false,wire:null};
}

export function changedBoard(draft: BoardDraft) {
  const initial = emptyBoard(draft.template);
  return draft.title !== initial.title || draft.strategy !== initial.strategy || draft.entry !== initial.entry ||
    JSON.stringify(draft.project) !== JSON.stringify(initial.project) ||
    JSON.stringify(draft.members) !== JSON.stringify(initial.members);
}

export function Contacts({members,current,update,selectWire,blocked}:{
  members:R[];current:R;update:(rows:R[])=>void;selectWire:(w:Wire)=>void;blocked?:string;
}){
  const patch=(p:R)=>update(members.map(m=>m===current?{...m,...p}:m));
  const peers=members.filter(m=>m!==current);
  return <section className="block-contacts">
    <h3><Network size={16}/>{tr('允许发给')}</h3>
    {!peers.length && <small>{tr('再加一个 Agent 就能连线。')}</small>}
    {peers.map(m=>{
      const wire={from:current.key,to:m.key,handoff:false},on=linked(members,wire);
      return <div className="peer-choice" key={m.key}>
        <label className="route-check"><input type="checkbox" disabled={!!blocked} checked={on}
          {...help('允许当前成员向此成员主动发送消息。',blocked)}
          onChange={e=>update(connect(members,wire,e.target.checked))}/>{m.name}</label>
        {on && <button type="button" className="icon" {...help('查看这条线的接收方式、频道和共享范围。')} aria-label={tr('编辑连线')+' '+current.name+' → '+m.name}
          onClick={()=>selectWire(wire)}><Settings2 size={16}/></button>}
      </div>;
    })}
    <label className="route-check"><input type="checkbox" checked={!!current.broadcast} disabled={!!blocked||!current.targets?.length}
      {...help('让此成员可一次发给多个已连线成员。',blocked ?? '先添加至少一条从当前成员发出的消息连线。')}
      onChange={e=>patch({broadcast:e.target.checked})}/>{tr('允许向已连线成员广播')}</label>
    <button type="button" disabled={!!blocked||!peers.length} {...help('为当前成员建立指向组内其他成员的消息连线，并开启广播。',blocked ?? '再加一个 Agent 就能连线。')}
      onClick={()=>patch({targets:peers.map(m=>m.key),broadcast:true})}>
      <Radio size={15}/>{tr('连到全组并允许广播')}</button>
    <details><summary {...help('为成员设置可定向发送的组，或限制成员主动发送和回传。')}>{tr('分组与禁言')}</summary>
      <label>{tr('所属组，逗号分隔')}<input disabled={!!blocked} {...help('输入一个或多个组名。发送消息时可按组选择收件人。',blocked)} defaultValue={current.groups?.join(', ')} onBlur={e=>patch({groups:splitNames(e.target.value)})}/></label>
      <label className="route-check"><input type="checkbox" disabled={!!blocked} {...help('暂停此成员主动发消息和回传答复。',blocked)} checked={!!current.muted} onChange={e=>patch({muted:e.target.checked})}/>{tr('禁言，暂停主动发送和回传')}</label>
    </details>
  </section>;
}

type Props={state:R;draft:BoardDraft;set:React.Dispatch<React.SetStateAction<BoardDraft>>;team:boolean;act:Act;
  open:(name:string,data?:R)=>void;done:(id?:string)=>void;overview:()=>void};
export function CanvasBuilder({state,draft:d,set,team,act,open,done,overview}:Props){
  const [busy,saving]=useState(false),[error,fail]=useState(''),[preview,show]=useState<R|null>(null);
  const [modelPicker,showModelPicker]=useState(false);
  const {members,selected,wire,history,project}=d;
  const current=members.find(m=>m.key===selected);
  const update=(p:Partial<BoardDraft>)=>{show(null);fail('');set(old=>({...old,...p}));};
  function change(rows:R[],key=selected,edge:Wire|null=wire,remember=true){
    const prev={members,selected,entry:d.entry};
    update({members:rows,selected:key,entry:rows.some(m=>m.key===d.entry)?d.entry:rows[0]?.key ?? '',
      wire:edge && linked(rows,edge)?edge:null,history:remember?[...history.slice(-39),prev]:history});
  }
  function select(key:string){update({selected:key,wire:null});}
  function add(provider:string,position?:Point,copy?:R){
    if(members.length>=32 || busy)return;
    const fresh=newMember(members,provider);
    const shortName:Record<string,string>={google:'Gemini',dsh:'DeepSeek',copilot:'Copilot',gemini:'Gemini CLI'};
    const m={...fresh,name:shortName[provider]?shortName[provider]+' '+fresh.key:fresh.name,...(copy?{name:copy.name+' · '+fresh.key,model:copy.model,callDefaults:copy.callDefaults,callRules:copy.callRules,
      workspaceChoice:copy.workspaceChoice,goal:copy.goal}:{}),position:vacant(members,position)};
    change([...members,m],fresh.key,null);
  }
  function remove(key:string){
    const i=members.findIndex(m=>m.key===key);
    if(i<0)return;
    const next=removeMember(members,i);
    change(next,next[Math.min(i,next.length-1)]?.key ?? '',null);
  }
  function undo(){
    if(busy)return;
    const last=history.at(-1);
    if(last)update({...last,wire:null,history:history.slice(0,-1)});
  }
  const patch=(p:R)=>change(members.map(m=>m===current?{...m,...p}:m),selected,null,false);
  const setModel=(defaults:CallSettings)=>patch({model:defaults.model ?? undefined,callDefaults:defaults});
  const ordered=[...members].sort((a,b)=>Number(b.key===d.entry)-Number(a.key===d.entry));
  const busyReason=busy?'正在处理画布配置，请稍候。':undefined;
  const saveBlocked=busyReason ?? (!d.title.trim()?(team?'请先填写团队名称。':'请先填写任务目标。'):
    !members.length?'请先添加至少一个成员。':members.some(m=>!m.name.trim())?'请补全所有成员名称。':undefined);
  const teamBody={...d.template?.body,name:d.title.trim(),members:ordered,strategy:d.strategy,
    trigger:d.template?.body.trigger ?? 'manual',defaultProject:project};
  const task={...(team?{}:d.template?.body),title:d.title.trim(),strategy:d.strategy,trigger:'manual',project,
    members:ordered.map(m=>({...m,workspaceChoice:m.workspaceChoice ?? (project?{mode:m.provider==='codex'?'read':'native'}:undefined)}))};
  async function save(){
    if(saveBlocked)return;
    saving(true);fail('');
    try{
      if(team){
        const res=await act('publish',{kind:'team',id:d.template?.id,version:d.template?.version,body:teamBody});
        if(res)done();
      }else if(!preview){
        show(await api('preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(task)}));
      }else{
        const res=await act('create',task);
        if(res)done(res.id);
      }
    }catch(err){fail((err as Error).message);}finally{saving(false);}
  }
  const workspace=current && (current.workspaceChoice ?? (project?{mode:current.provider==='codex'?'read':'native'}:undefined));
  const selectWire=(v:Wire|null)=>set(old=>({...old,selected:v?.from ?? old.selected,wire:v,handoff:v?.handoff ?? old.handoff}));
  return <section className="board-builder" aria-label={tr('组队面板')} onKeyDown={e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z' && !(e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')){
      e.preventDefault();undo();
    }
  }}>
    <div className="board-heading">
      <h1>{tr(team?'组建团队':'工作台')}</h1>
      <div className="actions">
        {team ? <button {...help('返回团队库，查看和使用已保存的模板。')} onClick={overview}>{tr('返回团队库')}</button> :
          <button {...help('打开已有团队、项目或聊天等任务入口。')} onClick={overview}><Layers3 size={16}/>{tr('启动选项')}</button>}
        {!team && <button {...help('按阶段让成员独立分析，再选择哪些结果进入下一阶段。')} onClick={()=>open('task',{mode:'analysis',initialTitle:d.title,projectId:project?.projectId,
          board:members.length?{...task,members:ordered}:undefined})}>{tr('独立交叉分析')}</button>}
        {!team && members.length>0 && <button {...help('把画布成员和协作规则保存为可复用的团队。')} onClick={()=>open('canvas-save-team',{body:teamBody})}><Plus size={15}/>{tr('另存为团队')}</button>}
        <button {...help('设置启动条件、运行预算与成员的详细权限。')} onClick={()=>open(team?'team':'task',team?{...d.template,advanced:true,body:teamBody}:{mode:members.length?'free':undefined,initialTitle:d.title,
          projectId:project?.projectId,board:members.length?{...task,members:ordered}:undefined})}><Settings2 size={16}/>{tr('高级配置')}</button>
        <button className="primary" disabled={!!saveBlocked} {...help(team?'保存为可复用的团队版本。':preview?'保存草稿，等待手动启动。':'先核对成员、模型与启动顺序，再保存草稿。',saveBlocked)} onClick={save}>{team?<Save size={16}/>:<ArrowRight size={16}/>}{tr(team?'保存团队版本':preview?'创建草稿':'预览并创建')}</button>
      </div>
    </div>
    <div className="board-goal">
      {team?<input aria-label={tr('团队名称')} placeholder={tr('为这个团队命名')} value={d.title} onChange={e=>update({title:e.target.value})}/>:
        <textarea aria-label={tr('开始工作目标')} rows={1} placeholder={tr('写下整个团队要解决的问题…')} value={d.title} onChange={e=>update({title:e.target.value})}/>}
      <button {...help('打开团队设置，选择工作项目、协作方式与入口成员。')} onClick={()=>select('')}><FolderGit2 size={16}/>
        {state.projects.find((p:R)=>p.id===project?.projectId)?.name ?? tr('项目与启动')}</button>
    </div>
    {error && <div role="alert" className="notice">{error}</div>}
    <CanvasBoard members={members} selected={selected} wire={wire} handoff={d.handoff}
      setHandoff={handoff=>update({handoff,wire:null})} select={select} selectWire={selectWire}
      pickModel={key=>{select(key);showModelPicker(true);}}
      messageBlocked={busyReason} handoffBlocked={busyReason} addBlocked={busyReason} update={rows=>change(rows)} add={add} remove={remove}
      move={(key,position)=>change(members.map(m=>m.key===key?{...m,position}:m))}
      toolbar={<button type="button" disabled={busy||!history.length} {...help('撤销最近一次增删、移动或连线操作。快捷键 Ctrl+Z。',busyReason ?? '当前没有可撤销的画布操作。')} aria-label={tr('撤销画布操作')} onClick={undo}><Undo2 size={16}/></button>}>
      <aside className="canvas-inspector" aria-label={tr('画布设置')}>
        <div className="canvas-inspector-head"><strong>{tr(preview?'启动预览':wire?'连线设置':current?'Agent 设置':'团队设置')}</strong>
          {(current||wire||preview) && <button className="icon" aria-label={tr('返回团队设置')} onClick={()=>{show(null);select('');}}><X size={16}/></button>}
        </div>
        <div className="canvas-scroll" key={preview?'preview':wire?JSON.stringify(wire):selected}>
          {preview?<><h3>{d.title}</h3><p>{tr('创建后保留画布。点击启动才会调用模型。')}</p>
            {preview.nodes.map((m:R)=><div className="canvas-preview" key={m.key}><ToolMark provider={m.provider}/>
              <div><strong>{m.name}</strong><small>{m.model ?? tr('执行器默认模型')} · {tr(m.reason)}</small>
                {!!m.targets?.length && <small>{tr('可发给')} → {m.targets.map((k:string)=>members.find(x=>x.key===k)?.name).join('、')}</small>}
                {!!m.needs?.length && <small>{tr('等待交付')} · {m.needs.join('、')}</small>}
                {m.workspace?.binding && <small>{m.workspace.binding.directory}</small>}
              </div></div>)}
            <button className="primary" disabled={!!saveBlocked} {...help('确认配置并保存草稿，之后可从任务画布启动。',saveBlocked)} onClick={save}><Check size={16}/>{tr('确认保存草稿')}</button>
            <button onClick={()=>show(null)}>{tr('继续编辑')}</button></>:
          wire?<WirePanel members={members} wire={wire} blocked={busyReason} update={rows=>change(rows)} select={selectWire}/>:
          current?<><div className="tool-title"><ToolMark provider={current.provider}/><strong>{executors[current.provider]}</strong></div>
            <label>{tr('成员名称')}<input value={current.name} onChange={e=>patch({name:e.target.value})}/></label>
            <CallEditor quick provider={current.provider} value={memberProfile(current).defaults} accountProfile={current.accountProfile}
              workspace={memberDirectory(state.projects,workspace,project,false)}
              blocked={busyReason} set={setModel}/>
            <label>{tr('这个成员负责什么')}<textarea rows={2} value={current.goal ?? ''} placeholder={tr('留空沿用团队目标')} onChange={e=>patch({goal:e.target.value})}/></label>
            <Contacts members={members} current={current} update={rows=>change(rows)} selectWire={selectWire} blocked={busyReason}/>
            <details><summary {...help('按调用阶段设置推理档位、技能与模型，或调整成员目录。')}>{tr('更多模型设置与工作目录')}</summary>
              <MemberCalls member={current} profile={memberProfile(current)} workspace={memberDirectory(state.projects,workspace,project,false)}
                onChange={p=>patch({model:p.defaults.model ?? undefined,callDefaults:p.defaults,callRules:p.rules})}/>
              <MemberWorkspace provider={current.provider} projects={state.projects} taskProject={project} act={act} value={workspace}
                set={v=>patch({workspaceChoice:v ?? {mode:'isolated'}})}/>
            </details>
            <div className="actions"><button disabled={busy||members.length>=32} {...help('复制当前成员的执行器、设置和职责。',busyReason ?? '画布最多可添加 32 个成员。')} onClick={()=>add(current.provider,undefined,current)}><Copy size={15}/>{tr('复制成员')}</button>
              <button className="canvas-danger" onClick={()=>remove(current.key)}><Trash2 size={15}/>{tr('移除成员')}</button></div>
          </>:<>
            <div className="canvas-note" role="region" aria-label={tr('操作流程')}><strong>{tr('添加 → 连线 → 启动')}</strong>
              <p>{tr('不必先创建团队。点击工具添加成员，从一个块的右侧拖到另一个块的左侧。点击块选模型，点击线设规则。')}</p></div>
            <ProjectSelector projects={state.projects} value={project} set={p=>update({project:p})} act={act}/>
            <label>{tr('启动后怎样协作')}<select value={d.strategy} onChange={e=>update({strategy:e.target.value})}>
              {Object.entries(strategies).map(([k,v])=><option key={k} value={k}>{tr(v)}</option>)}
            </select></label>
            {!!members.length && <label>{tr('团队入口')}<select value={d.entry} onChange={e=>update({entry:e.target.value})}>
              {members.map(m=><option key={m.key} value={m.key}>{m.name}</option>)}</select></label>}
            <small><GitBranch size={15}/> {tr('消息连线决定谁能联系谁。交付连线决定谁先完成，结果交给谁。')}</small>
            {!team && <button onClick={()=>open('existing-chats',{initialGoal:d.title})}>{tr('从已有聊天开始')}</button>}
          </>}
        </div>
      </aside>
    </CanvasBoard>
    <div className="board-foot">{tr(team?'保存模板不会调用模型。':'还未派发。创建草稿后可以继续编辑。')}</div>
    {modelPicker && current?.provider && <ModelPicker member={current.name} caption="用于启动及后续未单独指定模型的调用。"
      provider={current.provider} value={memberProfile(current).defaults} accountProfile={current.accountProfile}
      workspace={memberDirectory(state.projects,workspace,project,false)} blocked={busyReason}
      close={()=>showModelPicker(false)} choose={defaults=>{setModel(defaults);return true;}}/>}
  </section>;
}
