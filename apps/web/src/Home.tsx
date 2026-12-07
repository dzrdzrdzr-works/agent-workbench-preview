import React from 'react';
import { ArrowRight, ArrowUpRight, CalendarDays, ChevronRight, FolderGit2, History, Plus, ShieldCheck } from 'lucide-react';
import { guidedId } from '../../../packages/contracts/calls.ts';
import { tr } from './locale.ts';
import { type RecordData as R } from './api.ts';
import { MotifArt, People, stamp, Status } from './Interface.tsx';

export function Home({state,starter,setStarter,open,go,all,project,choose}:{
  state:R;starter:string;setStarter:(v:string)=>void;open:(name:string,data?:R)=>void;go:(id:string)=>void;
  all:()=>void;project:string;choose:(id:string)=>void;
}) {
  const projects:R[]=state.projects.filter((p:R)=>!p.archived);
  const projectId=projects.find(p=>p.id===project)?.id ?? '';
  const base={initialTitle:starter.trim(),projectId:projectId || undefined};
  const recent:R[]=state.runs.filter((r:R)=>!r.parent).reverse().slice(0,5);
  const start=()=>open('task',{...base,mode:'free'});
  const options=[
    {kind:'network',title:'自由组队',detail:'连接不同工具，自定消息流向',run:()=>open('canvas-new')},
    {kind:'compare',title:'独立交叉分析',detail:'分别判断，交叉质疑，核对分歧',run:()=>open('task',{...base,mode:'analysis'})},
    {kind:'guide',title:'Gemini 指导 Codex',detail:'派单、执行与独立验收',run:()=>open('task',{...base,teamId:guidedId})},
    {kind:'chat',title:'从已有聊天开始',detail:'保留原会话，选择协作成员',run:()=>open('existing-chats',{initialGoal:starter.trim()})},
  ] as const;
  return <div className="home-screen">
    <div className="heading home-heading"><h1>{tr('工作台')}</h1>
      <span className="today"><CalendarDays size={15}/>{stamp(new Date().toISOString(),true)}</span></div>
    <section className="start-surface" aria-label={tr('操作流程')}>
      <label htmlFor="home-goal">{tr('想让团队解决什么问题？')}</label>
      <textarea id="home-goal" aria-label={tr('开始工作目标')} value={starter} rows={2}
        placeholder={tr('描述问题、已知线索和期望结果。可以先写目标，再选择协作方式。')}
        onChange={e=>setStarter(e.target.value)} onKeyDown={e=>{
          if(e.key==='Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing){e.preventDefault();start();}
        }}/>
      <div className="start-actions">
        <label className="project-chip"><FolderGit2 size={16}/><select aria-label={tr('起始项目')} value={projectId} onChange={e=>choose(e.target.value)}>
          <option value="">{tr('选择本地项目')}</option>
          {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <button className="icon" title={tr('绑定本地项目')} aria-label={tr('绑定本地项目')} onClick={()=>open('project')}><Plus size={16}/></button>
        <button className="primary start-action" title="Ctrl + Enter" onClick={start}>{tr('配置任务')}<ArrowRight size={17}/></button>
      </div>
      <small className="start-note"><ShieldCheck size={14}/>{tr('不必先创建团队。预览配置后再决定何时启动。')}</small>
    </section>
    <section className="mode-section">
      <div className="subhead"><h2>{tr('选择协作方式')}</h2></div>
      <div className="mode-grid">{options.map(o=><button key={o.kind} className="mode-card"
        aria-label={tr(o.kind==='guide'?'使用 Gemini 指导 Codex':o.title)} onClick={o.run}>
        <MotifArt kind={o.kind}/><span className="mode-copy"><strong>{tr(o.title)}<ArrowUpRight size={16}/></strong>
        <small>{tr(o.detail)}</small></span>
      </button>)}</div>
    </section>
    <section>
      <div className="subhead"><h2>{tr('继续工作')}</h2><button className="plain" onClick={all}>{tr('全部任务')}<ChevronRight size={15}/></button></div>
      <div className="recent-list">
        {recent.map(r=><button className="recent-entry" key={r.id} onClick={()=>go(r.id)}>
          <span className="recent-symbol"><History size={18}/></span>
          <span className="item-title"><strong title={r.name}>{r.name}</strong><small>{r.spec.project?.name ?? tr('独立任务目录')}</small></span>
          <People members={state.runs.filter((x:R)=>x.root===r.id && x.kind==='agent' && x.status!=='skipped')}/>
          <Status state={r.status}/><time title={tr('创建时间')}>{stamp(r.created)}</time><ChevronRight size={16}/>
        </button>)}
        {!recent.length && <div className="quiet-empty"><History size={18}/>{tr('创建第一项任务后，可以在这里继续。')}</div>}
      </div>
    </section>
  </div>;
}
