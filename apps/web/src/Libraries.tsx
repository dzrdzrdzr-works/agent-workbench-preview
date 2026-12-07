import React, { useState } from 'react';
import { ArrowRight, Boxes, ChevronRight, Columns3, FlaskConical, GitBranch, List, ListChecks, MessagesSquare, Pencil, Plus, Route } from 'lucide-react';
import { demoSpec } from '../../../packages/domain/demo.ts';
import { guidedId } from '../../../packages/contracts/calls.ts';
import { ActivityView } from './Activity.tsx';
import { Blank, FilterBox, PageTitle, People, stamp, Status, ToolMark } from './Interface.tsx';
import { executors, statusText, strategies, type RecordData as R } from './api.ts';
import { tr } from './locale.ts';

type Props={state:R;open:(name:string,data?:R)=>void;go:(id:string)=>void;root?:R};
const match=(query:string,...values:unknown[])=>values.join(' ').toLowerCase().includes(query.trim().toLowerCase());
const roster=(state:R,id:string):R[]=>state.runs.filter((r:R)=>r.root===id && r.kind==='agent' && r.status!=='skipped');
const project=(r:R)=>r.spec.project?.name ?? tr('独立任务目录');

export function Tasks({state,open,go,root,view,setView}:Props&{view:string;setView:(v:string)=>void}){
  const [query,search]=useState(''),[status,filter]=useState('');
  const tasks:R[]=state.runs.filter((r:R)=>!r.parent).reverse();
  const matches=tasks.filter(r=>(!status || r.status===status) && match(query,r.name,project(r)));
  const statuses=[...new Set(tasks.map(r=>r.status))];
  return <>
    <PageTitle title="任务" description="查看各项目的进度、待处理事项和任务依赖。">
      <button onClick={()=>open('task',{preset:demoSpec('WB-'+crypto.randomUUID().slice(0,8))})}><FlaskConical size={16}/>{tr('跨模型示例')}</button>
      <button className="primary" onClick={()=>open('canvas-new')}><Plus size={16}/>{tr('新建任务')}</button>
    </PageTitle>
    <div className="library-bar">
      <div className="tabs">{([['list','列表',List],['board','看板',Columns3],['deps','依赖',GitBranch]] as const).map(([id,label,Icon])=>
        <button key={id} aria-pressed={view===id} className={view===id?'on':''} onClick={()=>setView(id)}><Icon size={15}/>{tr(label)}</button>)}</div>
      {view!=='deps' && <div className="actions">
        <FilterBox label="搜索任务或项目" value={query} set={search}/>
        <select aria-label={tr('按状态筛选')} value={status} onChange={e=>filter(e.target.value)}>
          <option value="">{tr('全部状态')}</option>
          {statuses.map(x=><option value={x} key={x}>{tr(statusText[x] ?? x)}</option>)}
        </select>
      </div>}
    </div>
    {view==='deps'?<ActivityView key={root?.id} state={state} root={root} initial="plan"/>:
      !matches.length?<Blank icon={ListChecks} title={tasks.length?'没有匹配的任务':'暂无任务'} hint={tasks.length?'调整关键词或状态筛选。':'创建任务后，可以在这里查看进度和交付。'}/>:
      view==='list'?<div className="data-list task-list">
        <div className="data-head"><span>{tr('任务与项目')}</span><span>{tr('成员')}</span><span>{tr('状态')}</span><span>{tr('创建时间')}</span><span/></div>
        {matches.map(r=><button className="data-entry" key={r.id} onClick={()=>go(r.id)}>
          <span className="item-title"><strong title={r.name}>{r.name}</strong><small>{project(r)} · {tr(strategies[r.spec.strategy] ?? '独立任务')}</small></span>
          <People members={roster(state,r.id)}/><Status state={r.status}/><time>{stamp(r.created)}</time><ChevronRight size={17}/>
        </button>)}
      </div>:<div className="kanban">{[...new Set(matches.map(r=>r.status))].map(s=>{
        const items=matches.filter(r=>r.status===s);
        return <section key={s}><div className="subhead"><Status state={s}/><small>{items.length}</small></div>
          {items.map(r=><button key={r.id} onClick={()=>go(r.id)}><small>{project(r)}</small><strong>{r.name}</strong>
            <span className="subhead"><People members={roster(state,r.id)}/><time>{stamp(r.created)}</time></span></button>)}
        </section>;
      })}</div>}
  </>;
}

export function Teams({state,open}:Pick<Props,'state'|'open'>){
  const [query,search]=useState(''),[type,filter]=useState('');
  const defs:R[]=[...state.definitions].sort((a,b)=>Number(b.id===guidedId)-Number(a.id===guidedId));
  const rows=defs.filter(d=>(!type || (d.kind==='team'?'team':'role')===type) && match(query,d.body.name,d.body.goal,...(d.body.members ?? []).map((m:R)=>m.name)));
  return <>
    <PageTitle title="团队与职责" description="把常用成员、通信规则和验收方式保存为可复用的配置。">
      <button onClick={()=>open('role')}><Plus size={16}/>{tr('新建职责')}</button>
      <button className="primary" onClick={()=>open('team')}><Plus size={16}/>{tr('新建团队')}</button>
    </PageTitle>
    <div className="library-bar"><div className="tabs">{[['','全部'],['team','团队模板'],['role','职责']].map(([v,label])=>
      <button key={v} className={type===v?'on':''} aria-pressed={type===v} onClick={()=>filter(v)}>{tr(label)}</button>)}</div>
      <FilterBox label="搜索团队、成员或职责" value={query} set={search}/></div>
    {rows.length?<div className="team-library">{rows.map(d=>{
      const team=d.kind==='team', members:R[]=d.body.members ?? [];
      return <article key={d.id} className="panel team-template">
        <div className="subhead"><span className="tool-title"><ToolMark provider={team?'team':'role'}/><small>{tr(team?'团队模板':'职责')}</small></span><span className="version-tag">v{d.version}</span></div>
        <h2>{d.body.name}</h2>
        {team?<><div className="template-roster">{members.map(m=><span key={m.key}><ToolMark small provider={m.teamId?'team':m.provider}/>{m.name}</span>)}</div>
          <small><Route size={15}/> {tr(strategies[d.body.strategy] ?? '并行分工')} · {members.length} {tr('名成员')}
            {d.body.phases && ' · '+d.body.phases.length+' '+tr('个阶段')}</small>
          {d.id===guidedId && <p>{tr('先派单，执行后由 Gemini 复核同一份产物。')}</p>}
          {d.body.defaultProject && <small>{tr('团队默认项目')} · {state.projects.find((p:R)=>p.id===d.body.defaultProject.projectId)?.name ?? tr('项目不可用')}</small>}
        </>:<p>{d.body.goal}</p>}
        <footer><button onClick={()=>open(team?'team':'role',d)}><Pencil size={15}/>{tr(team?'编辑团队':'编辑职责')}</button>
          {team && d.id!==guidedId && !d.body.phases && members.every(m=>!m.teamId&&!m.embedded) && <button onClick={()=>open('canvas-use',d)}>{tr('在画布组建')}</button>}
          {team && <button className="primary" onClick={()=>open('task',{teamId:d.id})}>{tr('使用此团队')}<ArrowRight size={15}/></button>}</footer>
      </article>;
    })}</div>:<Blank icon={Boxes} title={defs.length?'没有匹配的配置':'还没有团队模板'} hint="保存成员职责、通信目标和协作方式，供下一项任务复用。"/>}
  </>;
}

export function Sessions({state,open,go}:Props){
  const [query,search]=useState(''),[provider,filter]=useState('');
  const runs=new Map<string,R>(state.runs.map((r:R)=>[r.id,r]));
  const sessions:R[]=[...state.sessions].reverse().filter((s:R)=>{
    const r=runs.get(s.run);
    return r && (!provider || s.provider===provider) && match(query,r.name,runs.get(r.root)?.name,s.model,executors[s.provider]);
  });
  return <>
    <PageTitle title="会话" description="按工具和任务查找成员，查看原生会话及其交付记录。">
      <button onClick={()=>open('native')}>{tr('连接原生会话')}</button>
      <button className="primary" onClick={()=>open('existing-chats')}><MessagesSquare size={16}/>{tr('读取已有聊天并组队')}</button>
    </PageTitle>
    <div className="library-bar"><FilterBox label="搜索会话、任务或模型" value={query} set={search}/>
      <select aria-label={tr('按工具筛选')} value={provider} onChange={e=>filter(e.target.value)}><option value="">{tr('全部工具')}</option>
        {Object.entries(executors).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></div>
    {sessions.length?<div className="data-list session-list">
      <div className="data-head"><span>{tr('成员与模型')}</span><span>{tr('所属任务')}</span><span>{tr('会话状态')}</span><span/></div>
      {sessions.map(s=>{
        const r=runs.get(s.run)!;
        return <div className="data-entry" key={s.id}>
          <span className="tool-title"><ToolMark provider={s.provider}/><span className="item-title"><strong>{r.name}</strong><small>{executors[s.provider]} · {s.model ?? tr('执行器默认')}</small></span></span>
          <button className="plain session-task" onClick={()=>go(r.root)}>{runs.get(r.root)?.name}</button>
          <small>{tr(!s.active?'历史会话':s.native?'已建立原生会话':'等待首次调用')}</small>
          <button onClick={()=>open('member',r)}>{tr('查看会话')}<ChevronRight size={14}/></button>
        </div>;
      })}
    </div>:<Blank icon={MessagesSquare} title={state.sessions.length?'没有匹配的会话':'暂无会话'} hint="创建任务后，在这里查看各成员的独立历史。"/>}
  </>;
}
