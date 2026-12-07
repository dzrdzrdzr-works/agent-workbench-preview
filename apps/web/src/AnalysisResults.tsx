import React, { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Columns3, FileText, ArrowUpRight, CheckCheck, List, SlidersHorizontal } from 'lucide-react';
import { api, type RecordData as R } from './api.ts';
import { tr } from './locale.ts';
import { Status, ToolMark } from './Interface.tsx';

const fields: Record<string,string> = {
  agreement:'共识', disagreements:'分歧', evidence:'证据与来源', unresolved:'待核实', nextChecks:'下一项验证',
  unique:'独有发现', counterexamples:'反证条件', revisions:'修正与理由', ruledOut:'已排除',
};
function Entries({items}:{items:unknown}){
  return Array.isArray(items) && items.length
    ? <ul>{items.map((x,i)=><li key={i}>{String(x)}</li>)}</ul>
    : <small>{tr('未列出')}</small>;
}
export function AnalysisResults({members,artifacts,open}:{members:R[];artifacts:R[];open:(name:string,data?:R)=>void}){
  const [compare,setCompare]=useState(false),[phase,setPhase]=useState('*'),[topic,setTopic]=useState('*');
  const phases=[...new Set<string>(members.map(m=>m.spec.analysisPhase))];
  const final=members.find(m=>m.spec.phaseFinal)?.spec.analysisPhase ?? '证据汇总';
  const ordered=[...phases].sort((a,b)=>Number(b===final)-Number(a===final));
  const docs=members.map(m=>artifacts.filter(a=>a.run===m.id && a.name==='交付结果' && a.status==='accepted')
    .sort((a,b)=>b.version-a.version)[0]);
  const reports=useQueries({queries:docs.map((a,i)=>({queryKey:['artifact',a?.id ?? members[i].id],enabled:!!a,
    queryFn:()=>api('artifact/'+a!.id) as Promise<R>,staleTime:Infinity}))});
  const rows=members.map((m,i)=>({m,a:docs[i],data:reports[i].data,error:reports[i].error}))
    .filter(x=>phase==='*'||x.m.spec.analysisPhase===phase);
  return <div className="analysis-results">
    <div className="comparison-tools">
      <div className="tabs">
        <button className={!compare?'on':''} aria-pressed={!compare} onClick={()=>setCompare(false)}><List size={15}/>{tr('阶段报告')}</button>
        <button className={compare?'on':''} aria-pressed={compare} onClick={()=>setCompare(true)}><Columns3 size={15}/>{tr('按字段对照')}</button>
      </div>
      <select aria-label={tr('筛选分析阶段')} value={phase} onChange={e=>setPhase(e.target.value)}>
        <option value="*">{tr('所有阶段')}</option>{phases.map(p=><option key={p} value={p}>{tr(p)}</option>)}
      </select>
      {compare && <select aria-label={tr('对照内容')} value={topic} onChange={e=>setTopic(e.target.value)}>
        <option value="*">{tr('所有字段')}</option>
        {Object.entries({summary:'结论',...fields}).map(([k,label])=><option key={k} value={k}>{tr(label)}</option>)}
      </select>}
      <small><CheckCheck size={15}/>{tr('已验收')} {docs.filter(Boolean).length} / {members.length}</small>
    </div>
    <p className="comparison-note">{tr('报告保留各成员的原文。请结合引用来源核对结论。')}</p>
    {compare ? <div className="compare-table" role="region" aria-label={tr('字段对照表')} tabIndex={0}>
      <table><thead><tr><th><SlidersHorizontal size={16}/> {tr('对照内容')}</th>{rows.map(({m,a})=><th key={m.id}>
        <div className="tool-title"><ToolMark provider={m.spec.provider} small/>{m.name}</div>
        {a?<button className="plain" onClick={()=>open('artifact',a)}>v{a.version} · {tr('查看原文')}<ArrowUpRight size={13}/></button>:<Status state={m.status}/>}
      </th>)}</tr></thead><tbody>
        {Object.entries({summary:'结论',...fields}).filter(([k])=>topic==='*'||topic===k).map(([k,label])=><tr key={k}>
          <th>{tr(label)}</th>{rows.map(({m,data,error})=><td key={m.id}>{error?<span role="alert">{error.message}</span>:
            !data?<small>{tr('暂无报告')}</small>:k==='summary'?data.summary:<Entries items={data[k]}/>}</td>)}
        </tr>)}
      </tbody></table>
    </div> : ordered.filter(p=>phase==='*'||p===phase).map(p=><section key={p} className={p===final?'final-phase':''}>
      <h2>{tr(p)}<small>{rows.filter(x=>x.m.spec.analysisPhase===p).length}</small></h2>
      <div className="report-grid">{rows.filter(x=>x.m.spec.analysisPhase===p).map(({m,a,data,error})=>
        <article className="panel report" key={m.id}>
          <header><ToolMark provider={m.spec.provider}/><h3>{m.name}</h3><Status state={m.status}/></header>
          {m.reason && <small>{m.reason}</small>}{error && <p role="alert">{error.message}</p>}
          {data && <>
            <p className="report-summary">{data.summary}</p>
            <div className="report-fields">{Object.entries(fields).filter(([k])=>Array.isArray(data[k]) && data[k].length).map(([k,label])=>
              <section key={k} data-field={k}><strong>{tr(label)}</strong><Entries items={data[k]}/></section>)}</div>
          </>}
          {a && <button className="plain" onClick={()=>open('artifact',a)}><FileText size={15}/>{tr('查看原文')} · v{a.version}<ArrowUpRight size={14}/></button>}
        </article>)}</div>
    </section>)}
  </div>;
}
