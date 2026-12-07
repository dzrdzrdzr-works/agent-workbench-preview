export const deliveryModes = {
  direct: '普通消息', copy: '仅抄送，不唤醒', analyze: '立即分析，异步回传',
  required: '必须答复，等待收齐', work: '执行即可，无需回复',
} as const;
export type DeliveryMode = keyof typeof deliveryModes;
export const reportFields = {
  summary: '结论', evidence: '证据与数据', unresolved: '未解决问题', disagreements: '分歧',
  counterexamples: '反证', revisions: '修正理由', nextChecks: '下一项检查', attachments: '交付附件引用',
} as const;
export const conditions = { always: '始终', dispute: '有分歧', unresolved: '有待验证项', failed: '检查未通过', equals: '字段等于指定值' } as const;
export type LinkRule = {
  mode?: DeliveryMode;
  channel?: string;
  limit?: number;
  once?: boolean;
  nextTurnOnly?: boolean;
  fields?: string[];
  condition?: keyof typeof conditions;
  field?: string;
  equals?: string | number | boolean | null;
};
export type Phase = {
  name: string;
  goal: string;
  members: string[];
  routes: Record<string, {targets: string[]; broadcast?: boolean; links?: Record<string,LinkRule>}>;
  inputs: { phase:number; from:string; to:string; rule:LinkRule }[];
  pauseOnDispute?: boolean;
  pauseWithoutEvidence?: boolean;
  skipWhenEmpty?: boolean;
  final?: boolean;
};
export function defaultPhases(keys:string[],lead:string): Phase[] {
  const phases:Phase[]=[];
  function add(name:string,goal:string,members:string[],sources:number[]) {
    const inputs=sources.flatMap(phase=>phases[phase].members.flatMap(from=>members.map(to=>({phase,from,to,rule:{} as LinkRule}))));
    phases.push({name,goal,members,inputs,routes:{}});
  }
  add('独立分析','各自提出假设，给出证据和能推翻判断的条件。',keys,[]);
  add('交叉质疑','对照首轮原文，找出反例、不同前提和重复证据。把具体争议写入 disagreements。',keys,[0]);
  add('验证分歧','只核查收到的争议。提供实际检查结果及来源，未能验证的内容继续列为待核实。',keys,[1]);
  phases[2].skipWhenEmpty=true;
  phases[2].inputs.forEach(x=>{x.rule={condition:'dispute',fields:['disagreements','evidence','unresolved']};});
  add('证据汇总','综合各阶段原文和核查结果，列出共识、分歧、已排除的解释和下一项验证。证据不足时保留分歧。',[lead],[0,1,2]);
  return phases;
}
export function conditionMatches(rule: LinkRule | undefined, value: Record<string,unknown>) {
  const nonempty = (v: unknown) => Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? !!v.trim() : v === true;
  switch (rule?.condition) {
    case 'dispute': return nonempty(value.disagreements);
    case 'unresolved': return nonempty(value.unresolved);
    case 'failed': return value.passed === false || value.status === 'failed' || value.verified === false;
    case 'equals': return !!rule.field && Object.hasOwn(value,rule.field) && value[rule.field] === rule.equals;
    default: return true;
  }
}
export function selectFields(value: Record<string,unknown>, fields?: string[]) {
  return fields === undefined ? value : Object.fromEntries(fields.filter(k => Object.hasOwn(value,k)).map(k => [k,value[k]]));
}
