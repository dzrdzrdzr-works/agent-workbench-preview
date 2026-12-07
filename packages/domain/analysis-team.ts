import { validateLink } from './communication.ts';
import type { Phase, LinkRule } from '../contracts/communication.ts';
import { requireThat, type Row } from '../storage/store.ts';

const text = { type: 'string', minLength: 1 };
const list = { type: 'array', items: text };
function report(fields: Row) {
  return { type: 'object', required: ['summary', ...Object.keys(fields)], properties: { summary: text, ...fields } };
}

// Use ordinary dependency scheduling so a review sees only completed first opinions.
// Each stage gets its own session. No direct messaging or native chat history is inherited.
export function analysisTeam(members: Row[], lead: string, phases?:Phase[]) {
  const chair = members.find(m => m.key === lead);
  requireThat(chair && members.length >= 2 && (phases || members.length * 2 + 1 <= 32) &&
    new Set(members.map(m => m.key)).size === members.length, 'INVALID', '请选定汇总者和 2–15 名不同成员');
  const stage = (m: Row, key: string, phase: string, goal: string, needs: string[], fields: Row) => {
    requireThat(!m.teamId && !m.embedded && !m.resumeFrom && !m.forkFrom, 'INVALID', '请使用新成员独立分析');
    return {
      key, name: phase + ' · ' + m.name, analysisPhase: phase, provider: m.provider,
      model: m.model, callDefaults: m.callDefaults, callRules: m.callRules, accountProfile: m.accountProfile,
      workspaceChoice: m.workspaceChoice?.mode === 'write' ? { ...m.workspaceChoice, mode: 'read' } : m.workspaceChoice,
      inputKeys: m.inputKeys, needs, targets: [], broadcast: false,
      tools: ['workbench_submit_task', 'workbench_report_progress'],
      goal: [goal, m.goal, '只分析当前问题，不改项目。列出可追溯的文件、数据或检查结果。未做的验证标明未验证，缺乏证据时保留分歧，不凭票数下结论。无内容的列表填空数组。'].filter(Boolean).join('\n'),
      schema: report(fields),
    };
  };
  if (phases) {
    requireThat(Array.isArray(phases) && phases.length >= 2 && phases.length <= 32,'INVALID','请至少设置两个阶段');
    const id=(index:number,key:string)=>'p'+(index+1)+'_'+key;
    return phases.flatMap((phase,i)=>{
      requireThat(typeof phase.name==='string' && phase.name.trim() && typeof phase.goal==='string' &&
        Array.isArray(phase.members) && phase.members.length && new Set(phase.members).size===phase.members.length &&
        Array.isArray(phase.inputs),'INVALID','请填写阶段名称并选择成员');
      const previous=i ? phases[i-1].members.map(k=>id(i-1,k)) : [];
      for (const input of phase.inputs) {
        requireThat(Number.isInteger(input.phase) && input.phase>=0 && input.phase<i &&
          phases[input.phase].members.includes(input.from) && phase.members.includes(input.to),
          'INVALID','阶段输入只能来自已选择的更早阶段成员');
        validateLink(input.rule);
      }
      return phase.members.map(key=>{
        const m=members.find(x=>x.key===key);
        requireThat(m,'INVALID','阶段成员已改变，请检查参与名单');
        const routes=phase.routes?.[key] ?? {targets:[]};
        requireThat(Array.isArray(routes.targets) && routes.targets.every(k=>k!==key && phase.members.includes(k)),
          'INVALID','通信对象必须在本阶段内');
        const inputRules:Record<string,LinkRule>={};
        for (const input of phase.inputs.filter(x=>x.to===key)) inputRules[id(input.phase,input.from)]=input.rule;
        const needs=[...new Set([...previous,...Object.keys(inputRules)])];
        const final=i===phases.length-1;
        const fields={evidence:list,disagreements:list,unresolved:list,...(final?{agreement:list,unique:list,ruledOut:list,nextChecks:list}:{counterexamples:list,revisions:list})};
        return {
          ...stage(m,id(i,key),phase.name,phase.goal,needs,fields),
          phaseIndex:i, phaseFinal:final, inputRules, groups:m.groups, muted:m.muted,
          skipWhenEmpty:i>0 && !!phase.skipWhenEmpty, pauseOnDispute:!!phase.pauseOnDispute,
          pauseWithoutEvidence:!!phase.pauseWithoutEvidence,
          targets:routes.targets.map(k=>id(i,k)),broadcast:!!routes.broadcast,
          links:Object.fromEntries(routes.targets.map(k=>[id(i,k),routes.links?.[k] ?? {}])),
          tools:['workbench_submit_task','workbench_report_progress','workbench_publish_artifact',
            'workbench_send_message','workbench_request_work','workbench_reply'],
        };
      });
    });
  }
  const first = members.map((m, i) => stage(m, 'initial_' + (i + 1), '独立分析',
    '独立提出解释。列出支持证据 evidence、能推翻判断的条件 counterexamples 和待核查问题 unresolved。',
    [], { evidence: list, counterexamples: list, unresolved: list }));
  const reviews = members.map((m, i) => stage(m, 'review_' + (i + 1), '交叉质疑',
    '逐项对照首轮原文，优先质疑其他解释。列出分歧 disagreements、核对结果 evidence、修正理由 revisions 和待验证项 unresolved。区分独立证据和重复来源。',
    first.map(x => x.key), { disagreements: list, evidence: list, revisions: list, unresolved: list }));
  const all = [...first, ...reviews];
  return [...all, stage(chair, 'conclusion', '证据汇总',
    '结合原文和质疑，核对最能区分各解释的证据。输出结论、共识 agreement、分歧 disagreements、独有发现 unique、实际证据 evidence、已排除 ruledOut、未解决 unresolved 和下一项验证 nextChecks。保留来源和改变判断的原因。',
    all.map(x => x.key), { agreement: list, disagreements: list, unique: list, evidence: list, ruledOut: list, unresolved: list, nextChecks: list })];
}
