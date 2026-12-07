import React from 'react';
import { conditions, deliveryModes, reportFields, type LinkRule } from '../../../packages/contracts/communication.ts';
import { help } from './ControlHints.tsx';
import { tr } from './locale.ts';

export const messageRouteHelp = '连上 A → B 后，允许 A 主动给 B 发消息。点击连线可设置抄送、必答与共享范围。';
export const handoffRouteHelp = '连上 A → B 后，B 等待 A 的交付，再按规则接收结果并继续。';

export const splitNames=(v:string)=>[...new Set(v.split(/[,，\s]+/).filter(Boolean))];
export function ChoiceMode({value,set,label='接收方式'}:{value:string;set:(v:keyof typeof deliveryModes)=>void;label?:string}) {
  return <label>{tr(label)}<select {...help('直接发送、抄送、要求答复、请对方分析或派发工作。')} value={value} onChange={e=>set(e.target.value as keyof typeof deliveryModes)}>
    {Object.entries(deliveryModes).map(([k,name])=><option key={k} value={k}>{tr(name)}</option>)}
  </select></label>;
}
export function Fields({fields,set,direct=false}:{fields?:string[];set:(v?:string[])=>void;direct?:boolean}){
  const known=Object.keys(reportFields),other=fields?.filter(k=>!known.includes(k)) ?? [];
  return <>
    <label>{tr('共享范围')}<select {...help(direct?'选择共享消息正文，或只从已发布产物提取指定字段。':'选择交付完整结果，或只传递选中的报告字段。')}
      value={fields?'pick':'all'} onChange={e=>set(e.target.value==='pick'?['evidence']:undefined)}>
      <option value="all">{tr(direct?'本条消息正文':'完整交付')}</option>
      <option value="pick">{tr('只发选定字段')}</option>
    </select></label>
    {fields && <>
      <div className="field-options">{Object.entries(reportFields).map(([k,label])=>
        <label key={k} className="route-check"><input type="checkbox" checked={fields.includes(k)}
          onChange={e=>set(e.target.checked?[...fields,k]:fields.filter(x=>x!==k))}/>{tr(label)}</label>)}</div>
      <label>{tr('其他字段，逗号分隔')}<input defaultValue={other.join(',')} onBlur={e=>set([...fields.filter(k=>known.includes(k)),...splitNames(e.target.value)])}/></label>
      {!fields.length && <small role="alert">{tr('至少选择一个字段')}</small>}
      <small>{tr(direct?'只从发送者已发布或验收的产物取值。自由消息正文不会传出。':'仅传入所选顶层字段。请确认字段本身没有夹带其他内容。')}</small>
    </>}
  </>;
}
export function LinkEditor({rule,set,direct=false,disabled=false,blocked}:{rule:LinkRule;set:(r:LinkRule)=>void;direct?:boolean;disabled?:boolean;blocked?:string}){
  const patch=(v:LinkRule)=>set({...rule,...v});
  return <fieldset disabled={disabled} data-disabled-reason={disabled ? tr(blocked ?? '当前连线只能查看。') : undefined} className="link-fields">
    {direct && <>
      <ChoiceMode value={rule.mode ?? 'direct'} set={mode=>patch({mode})}/>
      {['analyze','required'].includes(rule.mode ?? '') && <small>{tr('授权这一次答复。成员可明确回复，或由系统回传本次已验收的摘要。')}</small>}
      <div className="twocol">
        <label>{tr('频道')}<input {...help('为这条连线的消息指定频道，方便在对话中筛选。')} maxLength={60} value={rule.channel ?? ''} placeholder={tr('默认')} onChange={e=>patch({channel:e.target.value})}/></label>
        <label>{tr('单向消息上限')}<input type="number" min={1} max={10000} disabled={rule.once} placeholder={tr('随团队预算')}
          {...help('限制这个方向可以发送的消息次数。留空时随团队预算。',rule.once ? '已开启只允许发一次，单向上限固定为 1。' : undefined)}
          value={rule.once?1:rule.limit ?? ''} onChange={e=>patch({limit:e.target.value?Number(e.target.value):undefined})}/></label>
      </div>
      <label className="route-check"><input type="checkbox" checked={!!rule.once} onChange={e=>patch({once:e.target.checked})}/>{tr('本次授权只允许发一次')}</label>
      <label className="route-check"><input type="checkbox" checked={!!rule.nextTurnOnly} onChange={e=>patch({nextTurnOnly:e.target.checked})}/>{tr('只在配置生效后的第一个模型回合开放')}</label>
    </>}
    <label>{tr('何时转交')}<select {...help(direct?'设置来源产物满足什么条件时，才允许从这条线发送。':'设置前置任务满足什么条件时，才会交付材料。')}
      value={rule.condition ?? 'always'} onChange={e=>patch({condition:e.target.value as LinkRule['condition'],equals:rule.equals ?? true})}>
      {Object.entries(conditions).map(([k,name])=><option key={k} value={k}>{tr(name)}</option>)}
    </select></label>
    {rule.condition==='equals' && <div className="twocol">
      <label>{tr('字段名')}<input value={rule.field ?? ''} onChange={e=>patch({field:e.target.value})}/></label>
      <label>{tr('目标值')}<input defaultValue={JSON.stringify(rule.equals ?? true)} onBlur={e=>{
        const v=e.target.value; try {patch({equals:JSON.parse(v)});} catch {patch({equals:v});}
      }}/></label>
    </div>}
    {rule.condition && rule.condition!=='always' && <small>{tr('条件检查结构化产物。检查未通过匹配 passed 或 verified 为 false，或 status 为 failed。')}</small>}
    {!direct && rule.condition==='failed' && <small>{tr('前置任务实际失败也会触发。可共享 status、passed、reason，原任务保留失败状态。')}</small>}
    <Fields fields={rule.fields} set={fields=>patch({fields})} direct={direct}/>
  </fieldset>;
}
