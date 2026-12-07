import React from 'react';
import { tr } from './locale.ts';

const labels:Record<string,string>={
  summary:'摘要',goal:'目标',task:'任务',name:'名称',member:'成员',provider:'执行器',model:'模型',effort:'推理档位',
  message:'消息',body:'正文',kind:'类型',status:'状态',state:'状态',reply:'回复',reason:'原因',source:'来源',
  input:'输入',inputs:'输入',output:'输出',results:'结果',result:'结果',value:'内容',evidence:'证据与来源',
  unresolved:'待核实',disagreements:'分歧',agreement:'共识',nextChecks:'下一项验证',ruledOut:'已排除',
  revisions:'修正与理由',unique:'独有发现',counterexamples:'反证条件',changes:'改动',checks:'检查',
  targets:'允许发给',tools:'可用工具',allowedTools:'可用工具',allowedRecipients:'允许发给',attachments:'附件',
  dependencies:'前置交付',project:'项目',stage:'阶段',channel:'频道',mode:'方式',delivery:'投递',call:'调用设置',
  errors:'错误',error:'错误',ok:'是否成功',approved:'是否批准',version:'版本',hash:'SHA-256',artifactId:'产物标识',
  run:'任务标识',turn:'回合标识',generation:'世代',session:'会话标识',instructions:'说明',created:'创建时间',
};
function Part({value,depth=0}:{value:unknown;depth?:number}){
  if(value===undefined || value===null || value==='')return <small>—</small>;
  if(typeof value==='boolean')return <span>{tr(value?'是':'否')}</span>;
  if(typeof value!=='object')return <span className="record-text">{String(value)}</span>;
  const entries=Object.entries(value);
  if(!entries.length)return <small>{tr('无')}</small>;
  if(depth>=3)return <pre>{JSON.stringify(value,null,2)}</pre>;
  if(Array.isArray(value) && value.every(x=>typeof x==='string'))return <ul>{value.map((v,i)=><li key={i}>{v}</li>)}</ul>;
  return <dl>{entries.map(([k,v])=>{
    const title=Array.isArray(value)?String(Number(k)+1):tr(labels[k] ?? k);
    const nested=v!==null && typeof v==='object' && Object.keys(v).length>0 && !(Array.isArray(v) && v.length<=5 && v.every(x=>typeof x==='string'));
    return <div key={k}>{nested?
      <><dt className="sr-label">{title}</dt><dd><details><summary>{title} · {Object.keys(v).length}</summary><Part value={v} depth={depth+1}/></details></dd></>:
      <><dt title={k}>{title}</dt><dd><Part value={v} depth={depth+1}/></dd></>}</div>;
  })}</dl>;
}
export function RecordView({value}:{value:unknown}){
  return <div className="record-view"><Part value={value}/>
    {value!==null && typeof value==='object' && <details className="raw-record"><summary>{tr('查看原始 JSON')}</summary><pre>{JSON.stringify(value,null,2)}</pre></details>}
  </div>;
}
