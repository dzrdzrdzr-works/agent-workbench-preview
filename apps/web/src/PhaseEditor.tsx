import React, { useState } from 'react';
import { defaultPhases, type Phase } from '../../../packages/contracts/communication.ts';
import { type RecordData as R } from './api.ts';
import { RoutingBoard } from './RoutingBoard.tsx';
import { LinkEditor } from './LinkEditor.tsx';
import { tr } from './locale.ts';

export function syncPhases(phases:Phase[], keys:string[]) {
  const active=phases.map(p=>p.members.filter(k=>keys.includes(k)));
  return phases.map((p,i)=>({...p,members:active[i],
    routes:Object.fromEntries(Object.entries(p.routes).filter(([k])=>active[i].includes(k))
      .map(([k,v])=>[k,{...v,targets:v.targets.filter(t=>active[i].includes(t))}])),
    inputs:p.inputs.filter(x=>active[i].includes(x.to) && active[x.phase]?.includes(x.from)),
  }));
}
export function PhaseEditor({members,lead,phases,set}:{members:R[];lead:string;phases?:Phase[];set:(v?:Phase[])=>void}){
  const [index,select]=useState(0), [member,choose]=useState(0);
  const keys=members.map(m=>m.key);
  const toggle=<label className="route-check"><input type="checkbox" checked={!!phases}
    onChange={e=>{select(0);choose(0);set(e.target.checked?defaultPhases(keys,lead):undefined);}}/>{tr('自定义阶段、通信关系与可见材料')}</label>;
  if(!phases)return toggle;
  const i=Math.min(index,phases.length-1), p=phases[i];
  const patch=(v:Partial<Phase>)=>set(phases.map((x,j)=>j===i?{...x,...v}:x));
  const name=(key:string)=>members.find(m=>m.key===key)?.name ?? key;
  const rows:R[]=members.filter(m=>p.members.includes(m.key)).map(m=>({...m,links:{},broadcast:false,...(p.routes[m.key] ?? {targets:[]})}));
  const target=rows[Math.min(member,rows.length-1)]?.key;
  function remove(){
    const next=phases!.filter((_,j)=>j!==i).map(x=>({...x,inputs:x.inputs.filter(v=>v.phase!==i)
      .map(v=>({...v,phase:v.phase>i?v.phase-1:v.phase}))}));
    set(next);select(Math.max(0,i-1));choose(0);
  }
  const count=phases.reduce((n,x)=>n+x.members.length,0);
  return <section className="phase-editor grid" data-landmark="阶段编排" tabIndex={-1}>
    {toggle}
    <p>{tr('每阶段使用新会话。上一阶段全部完成后才进入下一阶段。只有勾选的材料会传入。最后一个阶段负责汇总。')}</p>
    <div className="route-modes">{phases.map((x,j)=><button type="button" key={j} aria-pressed={i===j}
      onClick={()=>{select(j);choose(0);}}>{j+1} · {x.name} ({x.members.length})</button>)}
      <button type="button" onClick={()=>{
        const at=i+1,next=phases.map(x=>({...x,inputs:x.inputs.map(v=>({...v,phase:v.phase>=at?v.phase+1:v.phase}))}));
        next.splice(at,0,{name:'新阶段',goal:'',members:[lead],routes:{},inputs:[]});
        set(next);select(at);choose(0);
      }}>{tr('在后面增加阶段')}</button>
    </div>
    <small>{count} / 32 {tr('个阶段任务')} · {tr('汇总者')} {phases.at(-1)!.members.map(name).join('、')}</small>
    <div className="twocol">
      <label>{tr('阶段名称')}<input required value={p.name} onChange={e=>patch({name:e.target.value})}/></label>
      <label>{tr('本阶段任务')}<textarea value={p.goal} rows={2} onChange={e=>patch({goal:e.target.value})}/></label>
    </div>
    <strong>{tr('参与本阶段的成员')}</strong>
    <div className="actions">{members.map(m=><label className="route-check" key={m.key}>
      <input type="checkbox" checked={p.members.includes(m.key)} onChange={e=>{
        const list=e.target.checked?[...p.members,m.key]:p.members.filter(k=>k!==m.key);
        set(syncPhases(phases.map((x,j)=>j===i?{...x,members:list}:x),keys));choose(0);
      }}/>{m.name}</label>)}</div>
    {!rows.length && <p role="alert">{tr('请至少选择一名成员')}</p>}
    <RoutingBoard phase key={i} members={rows} selected={member} select={choose} update={next=>patch({
      routes:Object.fromEntries(next.map(m=>[m.key,{targets:m.targets,broadcast:m.broadcast,links:m.links,position:m.position}]))
    })}/>
    {i>0 && target && <section data-landmark="可见材料" tabIndex={-1} className="phase-inputs" key={i+target}>
      <h3>{tr('传给')} {name(target)} · {tr('选择前面阶段的材料')}</h3>
      <small>{tr('切换图中的成员可分别配置。未勾选的报告不会进入该成员的输入。')}</small>
      {phases.slice(0,i).map((source,j)=><div key={j}><strong>{j+1} · {source.name}</strong>
        {source.members.map(from=>{
          const entry=p.inputs.find(v=>v.phase===j && v.from===from && v.to===target);
          return <div key={from}>
            <label className="route-check"><input type="checkbox" checked={!!entry} onChange={e=>patch({
              inputs:e.target.checked?[...p.inputs,{phase:j,from,to:target,rule:{}}]:p.inputs.filter(v=>v!==entry)
            })}/>{name(from)} → {name(target)} {entry?.rule.fields && ' · '+entry.rule.fields.join(' / ')}</label>
            {entry && <details><summary>{tr('转交条件与共享字段')}</summary>
              <LinkEditor rule={entry.rule} set={rule=>patch({inputs:p.inputs.map(v=>v===entry?{...v,rule}:v)})}/></details>}
          </div>;
        })}</div>)}
      <label className="route-check"><input type="checkbox" checked={!!p.skipWhenEmpty} onChange={e=>patch({skipWhenEmpty:e.target.checked})}/>{tr('没有符合条件的材料时跳过对应成员')}</label>
    </section>}
    <label className="route-check"><input type="checkbox" checked={!!p.pauseOnDispute} onChange={e=>patch({pauseOnDispute:e.target.checked})}/>{tr('报告存在分歧时等我审批')}</label>
    <label className="route-check"><input type="checkbox" checked={!!p.pauseWithoutEvidence} onChange={e=>patch({pauseWithoutEvidence:e.target.checked})}/>{tr('未给出新证据时等我审批（按证据文字比较）')}</label>
    <button type="button" disabled={phases.length<=2} data-disabled-reason={tr('自定义交叉分析至少需要两个阶段。')} onClick={remove}>{tr('移除此阶段及相关连线')}</button>
  </section>;
}
