import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, FileText, Inbox, Paperclip, UserRound } from 'lucide-react';
import { deliveryModes, type DeliveryMode } from '../../../packages/contracts/communication.ts';
import { formatTime, type RecordData as R } from './api.ts';
import { Status, ToolMark } from './Interface.tsx';
import { tr } from './locale.ts';
import type { Act } from './Forms.tsx';

const systemNames:Record<string,string>={assignment:'工作台派单',review:'工作台复核请求',rework:'工作台返工请求',
  team_forward:'团队转交',team_result:'团队交付',mail_return:'答复汇总',approved_fields:'用户授权共享'};
const responseLabels:Record<string,string>={open:'等待答复',copied:'已存入收件箱',seen:'已带入后续回合',answered:'已答复，等待汇总',returned:'已回传',waived:'已解除等待',blocked:'回传受阻',sent:'已入队'};
type Props={state:R;root:R;messages:R[];turns:R[];artifacts:R[];channel:string;act:Act;open:(name:string,data?:R)=>void};
export function Conversation({state,root,messages,turns,artifacts,channel,act,open,expanded}:Props & {expanded?:boolean}){
  const [view,setView]=useState('all'),[below,setBelow]=useState(false);
  const log=useRef<HTMLDivElement>(null),follow=useRef(true);
  const events=new Map<string,R>(state.events.filter((e:R)=>e.root===root.id).map((e:R)=>[e.id,e]));
  const runs=new Map<string,R>(state.runs.filter((r:R)=>r.root===root.id).map((r:R)=>[r.id,r]));
  const sessions=new Map<string,string>(state.sessions.map((s:R)=>[s.id,s.run]));
  const topics=new Map(messages.map(m=>[m.message,m.channel ?? '']));
  function matches(id:string){return channel==='*'||topics.has(id) && '#'+topics.get(id)===channel;}
  const pending=(m:R)=>m.response==='open'||m.response==='blocked';
  const rows=[
    ...messages.filter(m=>matches(m.message) && (view==='all'||view==='waiting'&&pending(m))).map(m=>({type:'message',item:m})),
    ...turns.filter(t=>view==='all' && t.reply && matches(t.manifest?.message?.id)).map(t=>({type:'turn',item:t})),
    ...artifacts.filter(a=>view!=='waiting' && (channel==='*'||matches(turns.find(t=>t.id===a.turn)?.manifest?.message?.id))).map(a=>({type:'artifact',item:a})),
  ].sort((a,b)=>(events.get(a.item.event)?.seq ?? 0)-(events.get(b.item.event)?.seq ?? 0));
  const latest=rows.at(-1)?.item;
  function bottom(){
    if(log.current)log.current.scrollTop=log.current.scrollHeight;
    follow.current=true;setBelow(false);
  }
  useLayoutEffect(()=>{bottom();},[root.id,view,channel]);
  useLayoutEffect(()=>{
    if(follow.current)bottom();else setBelow(true);
  },[latest?.id,latest?.reply,rows.length]);
  return <>
    <div className="thread-tools">
      {([['all','全部记录'],['waiting','待答复'],['files','交付与产物']] as const).map(([k,label])=>
        <button key={k} className="plain" aria-pressed={view===k} onClick={()=>setView(k)}>{tr(label)}</button>)}
      {below && <button className="plain latest" onClick={bottom}><ArrowDown size={14}/>{tr('跳到最新')}</button>}
    </div>
    <div className="chatlog" ref={log} onScroll={e=>{
      const n=e.currentTarget;follow.current=n.scrollHeight-n.clientHeight-n.scrollTop<28;
      setBelow(!follow.current);
    }}>
      {!rows.length && <div className="empty task-empty">
        <span className="empty-symbol"><Inbox size={24}/></span>
        <h2>{tr(view==='waiting'?'没有待答复的消息':view==='files'?'暂无交付产物':channel!=='*'?'此频道暂无记录':root.status==='draft'?'准备好后，启动团队':'这里记录实际协作')}</h2>
        <p>{tr(view==='all'?'消息、公开回复和交付按事件顺序排列。':'可以切回全部记录查看其他内容。')}</p>
      </div>}
      {rows.map(({type,item:m})=>{
        const event=events.get(m.event);
        const time=event?.observed?<time title={event.observed}>{formatTime(event.observed)}</time>:null;
        if(type==='artifact')return <button key={m.id} className="file artifact-card" onClick={()=>open('artifact',m)}>
          <FileText size={18}/><span className="item-title"><strong>{m.name} · v{m.version}</strong><small>{runs.get(m.run)?.name}</small></span>
          <Status state={m.status}/>{time}<ArrowRight size={15}/>
        </button>;
        if(type==='turn'){
          const author=runs.get(sessions.get(m.session) ?? '');
          return <details key={m.id} className="turn-output" open={expanded || m.state==='processing'||m.state==='dispatching'?true:undefined}>
            <summary>{author?.name} · {tr('回合输出')} {time}</summary><p className="wrapped">{m.reply}</p>
          </details>;
        }
        const author=runs.get(m.sender),human=m.kind==='human' && !author;
        const name=author?.name ?? (human?tr('用户'):tr(systemNames[m.kind] ?? '工作台'));
        return <article className={'msg '+(human?'from-user':author?'from-member':'from-workbench')} key={m.id}>
          <header>
            <div className="message-identity">
              {human?<span className="message-avatar"><UserRound size={17}/></span>:<ToolMark provider={author?.spec.provider}/>}
              <div><b>{name}</b><small>{m.batch?tr('群发')+' · ':''}→ {runs.get(m.recipient)?.name ?? tr('未记录')}</small></div>
            </div>
            {time}<Status state={m.state}/>
          </header>
          {m.mode && <small>{m.channel && '#'+m.channel+' · '}{tr(deliveryModes[m.mode as DeliveryMode])} · {tr(responseLabels[m.response] ?? m.response)}</small>}
          <p>{m.body}</p>
          {m.attachments?.map((a:R,i:number)=><small className="attachment-line" key={i}><Paperclip size={13}/>{a.name}</small>)}
          {m.answer && <p className="mail-answer">{tr('答复')} · {m.answer}</p>}
          {pending(m) && <button onClick={()=>act('waive_reply',{id:root.id,message:m.message})}>{tr('解除等待，不代替答复')}</button>}
        </article>;
      })}
    </div>
  </>;
}
