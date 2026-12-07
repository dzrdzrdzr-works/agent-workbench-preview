import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type RecordData as R } from './api.ts';
import { selectFields } from '../../../packages/contracts/communication.ts';
import { Fields } from './LinkEditor.tsx';
import { tr } from './locale.ts';

function SelectedReport({item,set}:{item:R;set:(fields?:string[])=>void}){
  const report=useQuery<R>({queryKey:['artifact',item.id],queryFn:()=>api('artifact/'+item.id)});
  return <div className="link-fields">
    <Fields fields={item.fields} set={set}/>
    {report.data && <pre>{JSON.stringify(selectFields(report.data,item.fields),null,2)}</pre>}
    {report.error && <small role="alert">{report.error.message}</small>}
  </div>;
}
export function MaterialPicker({messages,turns,reports,selected,set,label}:{
  messages:R[];turns:R[];reports:R[];selected:R[];set:(x:R[])=>void;label:(id:string)=>string;
}){
  function row(key:string,title:string,ref:R,preview?:string){
    const chosen=selected.find(x=>x.key===key);
    return <div key={key}>
      <label className="route-check"><input type="checkbox" checked={!!chosen}
        onChange={e=>set(e.target.checked?[...selected,{...ref,key}]:selected.filter(x=>x.key!==key))}/>{title}</label>
      {chosen && preview && <pre>{preview}</pre>}
      {chosen && ref.kind==='report' && <SelectedReport item={chosen} set={fields=>set(selected.map(x=>x.key===key?{...x,fields}:x))}/>}
    </div>;
  }
  return <details className="material-picker"><summary>{tr('选择共享材料')} · {selected.length}</summary>
    <small>{tr('仅选择本次要附带的公开记录。已有会话记忆和原生目录权限不会因此改变。')}</small>
    <button type="button" onClick={()=>{
      const all=[{key:'question',kind:'question'},...messages.map(m=>({key:m.id,kind:'message',id:m.message})),
        ...turns.filter(t=>t.state==='completed' && t.reply).map(t=>({key:t.id,kind:'reply',id:t.id}))];
      set([...selected,...all.filter(a=>!selected.some(x=>x.key===a.key))]);
    }}>{tr('选入本任务全部公开对话文字')}</button>
    {row('question',tr('原始问题'),{kind:'question'})}
    <details><summary>{tr('成员交付与证据字段')}</summary>
      {reports.filter(a=>['accepted','published'].includes(a.status)).map(a=>row(a.id,label(a.run)+' · '+a.name+' v'+a.version,{kind:'report',id:a.id,hash:a.hash}))}
    </details>
    <details><summary>{tr('历史消息与附件')}</summary>
      {messages.map(m=><div key={m.id}>{row(m.id,label(m.sender)+' → '+label(m.recipient)+' · '+m.body.slice(0,70),{kind:'message',id:m.message},m.body)}
        {m.attachments?.map((f:R,i:number)=>row(m.id+'-'+i,f.name,{kind:'file',id:m.message,digest:f.digest,name:f.name}))}</div>)}
    </details>
    <details><summary>{tr('已完成回合的公开回复')}</summary>
      {turns.filter(t=>t.state==='completed' && t.reply).map(t=>row(t.id,t.reply.slice(0,85),{kind:'reply',id:t.id},t.reply))}
    </details>
    {selected.length>0 && <button type="button" onClick={()=>set([])}>{tr('取消本次材料选择')}</button>}
  </details>;
}
