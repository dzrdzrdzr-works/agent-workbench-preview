import React from 'react';
import {
  Activity, Bot, Box, Boxes, Braces, CodeXml, FileCheck2, FolderGit2, GitBranch,
  Hexagon, Layers3, MessagesSquare, Network, Search, Sparkles, SquareTerminal,
  Triangle, Waves, type LucideIcon,
} from 'lucide-react';
import { statusText, type RecordData as R } from './api.ts';
import { language, tr } from './locale.ts';

export function WorkbenchMark() {
  return <svg viewBox="0 0 36 36" width="34" height="34" aria-hidden="true" className="wb-mark">
    <rect width="36" height="36" rx="10" className="wb-mark-fill"/>
    <path d="M7 12l6 13 5-11 5 11 6-13M7 12l11-5 11 5" stroke="white" strokeWidth="2.1" strokeLinejoin="round" fill="none"/>
    {[[7,12],[13,25],[18,14],[23,25],[29,12],[18,7]].map(([x,y])=><circle key={x+'-'+y} cx={x} cy={y} r="2.35" fill="white"/>)}
  </svg>;
}
const toolIcons:Record<string,LucideIcon>={codex:SquareTerminal,google:Triangle,gemini:Sparkles,dsh:Waves,
  opencode:Box,copilot:Bot,qwen:Hexagon,kimi:Braces,team:Network,project:FolderGit2,role:Layers3};
export function ToolMark({provider,small=false}:{provider?:string;small?:boolean}) {
  const Icon=toolIcons[provider ?? 'team'] ?? CodeXml;
  return <span className={'tool-mark'+(small?' sm':'')} data-tool={provider ?? 'team'} aria-hidden="true"><Icon size={small?14:18} strokeWidth={1.85}/></span>;
}
export function People({members}:{members:R[]}) {
  if(!members.length)return null;
  return <span className="member-stack" title={members.map(m=>m.name).join(' · ')}>
    {members.slice(0,4).map((m,i)=><ToolMark key={m.id ?? i} provider={m.spec?.provider ?? m.provider} small/>)}
    {members.length>4 && <small>+{members.length-4}</small>}
  </span>;
}
export function Status({state}:{state:string}) {
  return <span className={'pill state-pill '+state}><i aria-hidden="true"/>{tr(statusText[state] ?? state)}</span>;
}
export function MemberResponsibility({ goal, name, version }: { goal?: string; name?: string; version?: number }) {
  const paragraphs = (goal?.trim() || tr('沿用团队目标')).split(/\r?\n[ \t]*\r?\n/);
  const rubric = ['负责的工作', '使用的输入', '应交付', '验收条件'];
  return <div className="member-responsibility">
    {name && <small>{tr('职责模板')} · {name}{version === undefined ? '' : ' · v' + version}</small>}
    {paragraphs.map((paragraph, i) => {
      const [label, ...lines] = paragraph.split(/\r?\n/);
      if (i === 0 && lines.length === 0 && label.startsWith('职责 ')) return <strong className="responsibility-title" key={i}>{label}</strong>;
      if (rubric.includes(label) && lines.length && lines.every(line => line.startsWith('- '))) {
        return <section className="responsibility-section" key={i}>
          <strong>{tr(label)}</strong><ul>{lines.map((line,j) => <li key={j}>{line.slice(2)}</li>)}</ul>
        </section>;
      }
      return <p className="wrapped" key={i}>{paragraph}</p>;
    })}
  </div>;
}
export function PageTitle({title,description,children}:{title:string;description:string;children?:React.ReactNode}) {
  return <div className="heading section-heading"><div><h1>{tr(title)}</h1><p>{tr(description)}</p></div>
    {children && <div className="actions">{children}</div>}</div>;
}
export function FilterBox({label,value,set}:{label:string;value:string;set:(v:string)=>void}) {
  return <label className="filter-box"><Search size={16}/><input type="search" aria-label={tr(label)} placeholder={tr(label)}
    value={value} onChange={e=>set(e.target.value)}/></label>;
}
export function stamp(input?:string,day=false) {
  if(!input || Number.isNaN(Date.parse(input)))return '—';
  return new Intl.DateTimeFormat(language==='en'?'en-GB':'zh-CN',day
    ? {month:'long',day:'numeric',weekday:'long'} : {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(input));
}
export function Blank({icon:Icon=Boxes,title,hint,children}:{icon?:LucideIcon;title:string;hint:string;children?:React.ReactNode}){
  return <div className="empty wb-blank"><span className="blank-glyph"><Icon size={27} strokeWidth={1.6}/></span>
    <h2>{tr(title)}</h2><p>{tr(hint)}</p>{children}</div>;
}

type Motif='network'|'compare'|'guide'|'chat';
const symbols:Record<Motif,LucideIcon>={network:Network,compare:GitBranch,guide:FileCheck2,chat:MessagesSquare};
// The four diagrams describe different collaboration patterns. They are illustrations, never live status.
export function MotifArt({kind}:{kind:Motif}) {
  const Icon=symbols[kind] ?? Activity;
  const tile=(x:number,y:number,active=false,scale=1)=>(
    <g transform={'translate('+x+' '+y+') scale('+scale+')'}>
      <path d="M-20 0v6l20 11 20-11V0" fill={active?'var(--art-side)':'var(--art-edge)'} stroke="currentColor" strokeLinejoin="round"/>
      <path d="M0-11 20 0 0 11-20 0Z" fill={active?'currentColor':'var(--art-face)'} stroke="currentColor" strokeLinejoin="round"/>
      <path d="M0 11v6" stroke="currentColor"/>
      <path d="M-6 0 0-3.3 6 0 0 3.3Z" fill={active?'white':'currentColor'}/>
    </g>);
  return <div className={'motif motif-'+kind} aria-hidden="true">
    <svg viewBox="0 0 210 88" fill="none" strokeWidth="1.55">
      {kind==='network' && <>
        <path d="M42 42 103 11 168 42 104 75ZM42 42h126M104 11v64" stroke="currentColor" strokeDasharray="4 4" opacity=".78"/>
        {tile(44,39,false,.81)}{tile(104,14,false,.68)}{tile(165,39,false,.81)}{tile(104,69,false,.68)}{tile(104,38,true,1.13)}
      </>}
      {kind==='compare' && <>
        <path d="M27 43h19l43-23h28l44 23h22M46 43l43 24h28l44-24M46 43h115" stroke="currentColor" strokeLinejoin="round"/>
        {tile(27,40,true,.7)}{tile(104,16,false,.78)}{tile(104,40,false,.78)}{tile(104,64,false,.78)}{tile(182,40,true,.7)}
      </>}
      {kind==='guide' && <>
        <path d="M55 49H152M56 38V17H154V38" stroke="currentColor" strokeDasharray="4 4"/>
        <path d="m107 43 8 6-8 6M103 12l-7 5 7 5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"/>
        {tile(55,53,false,1.12)}{tile(55,43,true,1.12)}{tile(154,53,false,1.12)}{tile(154,43,false,1.12)}
      </>}
      {kind==='chat' && <>
        <path d="M53 34v25h94V43" stroke="currentColor" strokeDasharray="4 4"/>
        {[[43,12,false],[97,32,true]].map(([x,y,on],i)=><g key={i} transform={'translate('+x+' '+y+')'}>
          <path d="M5 5h59q6 0 6 6v21q0 6-6 6H32L18 48V38H5Z" fill="var(--art-edge)"/>
          <path d="M5 0h55q5 0 5 5v23q0 5-5 5H26L13 43V33H5q-5 0-5-5V5q0-5 5-5Z" fill={on?'currentColor':'var(--art-face)'} stroke="currentColor"/>
          <path d="M13 12h38M13 20h24" stroke={on?'white':'currentColor'} strokeWidth="2.4" strokeLinecap="round"/>
        </g>)}
      </>}
    </svg>
    <Icon className="motif-compact" size={23}/>
  </div>;
}
