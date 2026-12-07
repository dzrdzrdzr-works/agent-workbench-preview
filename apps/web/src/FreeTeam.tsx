import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { memberProfile } from '../../../packages/contracts/calls.ts';
import type { ProjectChoice } from '../../../packages/contracts/projects.ts';
import { executors, type RecordData as R } from './api.ts';
import { tr } from './locale.ts';
import type { Phase } from '../../../packages/contracts/communication.ts';
import type { Act } from './Forms.tsx';
import { CallEditor, MemberCalls } from './CallEditor.tsx';
import { MemberWorkspace, memberDirectory } from './Projects.tsx';
import { RoutingBoard, ToolShelf } from './RoutingBoard.tsx';

export function newMember(members: R[], provider: string) {
  let i = 0;
  const next = () => i < 26 ? String.fromCharCode(65 + i++) : 'M' + (++i);
  let key = next();
  while (members.some(m => m.key === key)) key = next();
  return { key, provider, name: executors[provider] + ' ' + key, goal: '', targets: [], needs: [], inputKeys: [] };
}
export function removeMember(rows: R[], index: number): R[] {
  const key = rows[index].key;
  return rows.filter((_, i) => i !== index).map(m => {
    const targets = (m.targets ?? []).filter((k: string) => k !== key);
    return { ...m, targets, broadcast: targets.length > 0 && !!m.broadcast,
      links:Object.fromEntries(Object.entries(m.links ?? {}).filter(([k])=>k!==key)),
      inputRules:Object.fromEntries(Object.entries(m.inputRules ?? {}).filter(([k])=>k!==key)),
      needs: (m.needs ?? []).filter((k: string) => k !== key),
      reviewer: m.reviewer === key ? undefined : m.reviewer, when: m.when?.member === key ? undefined : m.when };
  });
}
export function FreeTeam({ state, act, project, members, update, analysis, setAnalysis, lead, setLead, phases, phaseEditor }: {
  state: R; act: Act; project: ProjectChoice | null; members: R[]; update: (value: R[]) => void;
  phases?:Phase[]; phaseEditor?:React.ReactNode; analysis: boolean; setAnalysis: (on: boolean) => void; lead: string; setLead: (key: string) => void;
}) {
  const [index, choose] = useState(0);
  const i = Math.min(index, members.length - 1), m = members[i];
  const patch = (fields: R) => update(members.map((x, j) => j === i ? { ...x, ...fields } : x));
  const workspace = m.workspaceChoice ?? (project ? { mode: m.provider === 'codex' ? 'read' : 'native' } : undefined);
  return <div className="free-team grid">
    <div className="route-modes">
      <button type="button" aria-pressed={!analysis} onClick={() => setAnalysis(false)}>{tr('自由通信')}</button>
      <button type="button" aria-pressed={analysis} onClick={() => setAnalysis(true)}>{tr('独立交叉分析')}</button>
    </div>
    <ToolShelf disabled={members.length >= (analysis ? 15 : 32)} add={provider => {
      update([...members, newMember(members, provider)]); choose(members.length);
    }} />
    {analysis && !phases && <div className="analysis-plan">
      <strong>{tr('独立分析 → 交换原文并质疑 → 核对证据与分歧')}</strong>
      <p>{tr('每一步使用新会话。首轮不互发，后续按阶段传递交付。自由通信设置暂不生效。仅要求分析，原生工具权限以各执行器为准。')}</p>
      <label>{tr('由谁汇总')}<select value={lead} onChange={e => setLead(e.target.value)}>
        {members.map(x => <option value={x.key} key={x.key}>{x.name}</option>)}
      </select></label>
      <small>{members.length} × 2 + 1 = {members.length * 2 + 1} {tr('个阶段任务，实际调用以回执为准')}</small>
    </div>}
    {phaseEditor}
    <RoutingBoard removeNode={members.length>1?index=>{const next=removeMember(members,index);if(lead===members[index].key)setLead(next[0].key);update(next);choose(0);}:undefined} members={members} update={update} selected={i} select={choose} independent={analysis} handoffs="edit"
      picker={<CallEditor quick key={m.key + m.provider} provider={m.provider} value={m.callDefaults ?? {}}
        workspace={memberDirectory(state.projects, workspace, project, false)}
        set={defaults => patch({ model: defaults.model ?? undefined, callDefaults: defaults })} />} />
    <section data-landmark="成员设置" tabIndex={-1} className="member-setup grid" key={m.key}>
      <div className="actions push"><h3>{m.name} · {tr('成员设置')}</h3>
        <button type="button" disabled={members.length === 1} data-disabled-reason={tr('团队至少保留一名成员。')} onClick={() => {
          const next = removeMember(members, i);
          if (lead === m.key) setLead(next[0].key);
          update(next); choose(Math.max(0, i - 1));
        }}><Trash2 size={14} />{tr('移除成员')}</button>
      </div>
      <div className="twocol">
        <label>{tr('显示名称')}<input required value={m.name} onChange={e => patch({ name: e.target.value })} /></label>
        <label>{tr('执行工具')}<select value={m.provider} onChange={e => {
          const provider = e.target.value;
          patch({ provider, name: m.name === executors[m.provider] + ' ' + m.key ? executors[provider] + ' ' + m.key : m.name,
            model: undefined, callDefaults: undefined, callRules: undefined, workspaceChoice: undefined });
        }}>{Object.entries(executors).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </div>
      {!analysis && <>
        <label className="route-check"><input type="checkbox" checked={!!m.standby} onChange={e=>patch({standby:e.target.checked})}/>{tr('待邀请，收到授权成员或用户的任务再开始')}</label>
        <label className="route-check"><input type="checkbox" checked={!!m.pauseOnDispute} onChange={e=>patch({pauseOnDispute:e.target.checked})}/>{tr('报告存在分歧时等我审批')}</label>
        <label className="route-check"><input type="checkbox" checked={!!m.pauseWithoutEvidence} onChange={e=>patch({pauseWithoutEvidence:e.target.checked})}/>{tr('未给出新证据时等我审批（按证据文字比较）')}</label>
      </>}
      <MemberCalls key={m.provider} member={m} profile={memberProfile(m)}
        workspace={memberDirectory(state.projects, workspace, project, false)}
        onChange={p => patch({ model: p.defaults.model ?? undefined, callDefaults: p.defaults, callRules: p.rules })} />
      <label>{tr('这个成员负责什么')}<textarea rows={2} value={m.goal} placeholder={tr('留空沿用任务目标。可说明要核对的证据、是否发给其他成员。')}
        onChange={e => patch({ goal: e.target.value })} /></label>
      <details><summary>{tr('工作目录与权限')}</summary>
        <MemberWorkspace provider={m.provider} projects={state.projects} taskProject={project} act={act}
          value={workspace} set={x => patch({ workspaceChoice: x ?? { mode: 'isolated' } })} />
      </details>
    </section>
  </div>;
}
