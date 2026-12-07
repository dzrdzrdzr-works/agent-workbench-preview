import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Boxes, FileText, FolderGit2, Maximize2, MessageSquare, Minimize2, Network, Plus, Search, Settings2, Square, X, type LucideIcon } from 'lucide-react';
import { tr } from './locale.ts';

const icons:Record<string,LucideIcon>={task:Plus,team:Boxes,role:Boxes,routes:Network,project:FolderGit2,
  search:Search,artifact:FileText,'existing-chats':MessageSquare,native:MessageSquare,branch:ArrowUpRight,stop:Square};
const editing=new Set(['task','team','role','routes','project','draft-config','existing-chats','account-switch','native','branch']);
export function Modal({title,kind='info',close,children}:{title:string;kind?:string;close:()=>void;children:React.ReactNode}){
  const ref=useRef<HTMLElement>(null);
  const [large,maximize]=useState(false),[sections,setSections]=useState<string[]>([]),[current,select]=useState('');
  const Icon=icons[kind] ?? Settings2;
  const targets=()=>Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-landmark]') ?? []).filter(x=>x.getClientRects().length);
  function active(){
    const dialog=ref.current;
    if(!dialog)return;
    const top=dialog.getBoundingClientRect().top+(dialog.firstElementChild?.clientHeight ?? 0)+28;
    const nodes=targets();
    const last=dialog.scrollTop>0 && dialog.scrollTop+dialog.clientHeight>=dialog.scrollHeight-3;
    const el=last?nodes.at(-1):nodes.filter(n=>n.getBoundingClientRect().top<=top).at(-1) ?? nodes[0];
    select(el?.dataset.landmark ?? '');
  }
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    const owner=dialog.parentElement!;
    const siblings=Array.from(owner.parentElement?.children ?? []).filter(x=>x!==owner && x instanceof HTMLElement) as HTMLElement[];
    const previous=siblings.map(x=>x.inert);
    siblings.forEach(x=>{x.inert=true;});
    if(!dialog.contains(document.activeElement))dialog.focus({preventScroll:true});
    const measure=()=>{
      const next=[...new Set(targets().map(x=>x.dataset.landmark!).filter(Boolean))];
      setSections(old=>old.join('|')===next.join('|')?old:next);
      active();
    };
    measure();
    const observer=new MutationObserver(measure);
    observer.observe(dialog,{childList:true,subtree:true,attributes:true,attributeFilter:['open','data-landmark']});
    return ()=>{observer.disconnect();siblings.forEach((x,i)=>{x.inert=previous[i];});};
  },[]);
  useEffect(()=>{active();},[large,sections]);
  function jump(name:string){
    const node=targets().find(n=>n.dataset.landmark===name);
    if(!node)return;
    node.scrollIntoView({block:'start'});
    node.focus({preventScroll:true});
    select(name);
  }
  return <div className="modalback" onMouseDown={e=>{if(e.target===e.currentTarget && !editing.has(kind))close();}}>
    <section ref={ref} tabIndex={-1} className={'modal dialog-'+kind+(large?' maximized':'')+(sections.length>1?' indexed':'')}
      role="dialog" aria-label={title} aria-modal="true" onScroll={active}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return;
        if(e.key==='Escape' && !e.defaultPrevented){e.stopPropagation();close();}
        if(e.key!=='Tab')return;
        const nodes=Array.from(ref.current!.querySelectorAll<HTMLElement>('button,input,textarea,select,summary,a[href],[tabindex="0"]'))
          .filter(el=>!el.matches(':disabled,[hidden]') && el.getClientRects().length && el.tabIndex>=0);
        const first=nodes[0],last=nodes.at(-1);
        if(e.shiftKey && (document.activeElement===first || document.activeElement===ref.current)){e.preventDefault();last?.focus();}
        else if(!e.shiftKey && document.activeElement===last){e.preventDefault();first?.focus();}
      }}>
      <header className="dialog-bar">
        <div className="dialog-title"><span className="dialog-symbol"><Icon size={18}/></span><h2>{title}</h2>
          <button type="button" className="icon" aria-label={tr(large?'还原窗口':'放大窗口')} title={tr(large?'还原窗口':'放大窗口')} onClick={()=>maximize(!large)}>
            {large?<Minimize2 size={16}/>:<Maximize2 size={16}/>}
          </button>
          <button className="icon" aria-label={tr('关闭')} title={tr('关闭')} onClick={close}><X size={19}/></button>
        </div>
        {sections.length>1 && <nav className="dialog-jump" aria-label={tr('配置分区')}>{sections.map((name,i)=>
          <button type="button" key={name} aria-current={current===name?'location':undefined} onClick={()=>jump(name)}>
            <span>{i+1}</span>{tr(name)}
          </button>)}</nav>}
      </header>
      {children}
    </section>
  </div>;
}
