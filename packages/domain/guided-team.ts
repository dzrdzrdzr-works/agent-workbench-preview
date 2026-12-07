import { guidedId } from '../contracts/calls.ts';
import { Store } from '../storage/store.ts';
import { publishDefinition } from './definitions.ts';
export const guidedTeam = {
  name: 'Gemini 指导 Codex',
  strategy: 'coordinator',
  trigger: 'manual',
  limits: { slots: 1, turns: 5, messages: 10, tools: 20, hops: 5, rework: 1 },
  members: [
    {
      key: 'gemini',
      name: 'Gemini · 指导与验收',
      provider: 'google',
      model: 'gemini-4-neon',
      goal: '作为协调者指导 Codex。以用户的实际任务目标为准，先派单，之后只对实际收到的候选版本作验收。',
      reviewOnDelivery: true,
      targets: ['codex'],
      messageTypes: ['request'],
      tools: ['workbench_request_work', 'workbench_submit_task', 'workbench_report_progress'],
      callDefaults: { effort: 'high' },
      callRules: {
        assignment: {
          skill: { kind: 'guide', id: 'plan' },
          goal: '将当前任务拆成一份含交付物和验收标准的工作单。调用 workbench_request_work 发给 codex，得到回执后结束本回合。',
        },
        review: {
          skill: { kind: 'guide', id: 'review' },
          goal: '检查 Codex 的候选与自测证据。使用 workbench_submit_task 提交 summary 和 review，原样引用本次 artifactId、hash，填写 approved 与 reason。',
        },
      },
      schema: {
        type: 'object',
        required: ['summary', 'review'],
        properties: {
          summary: { type: 'string', minLength: 1 },
          review: {
            type: 'object',
            required: ['artifactId', 'hash', 'approved', 'reason'],
            properties: {
              artifactId: { type: 'string' },
              hash: { type: 'string' },
              approved: { type: 'boolean' },
              reason: { type: 'string', minLength: 1 },
            },
          },
        },
      },
    },
    {
      key: 'codex',
      name: 'Codex · 执行',
      provider: 'codex',
      model: 'gpt-6.2-sol',
      reviewer: 'gemini',
      workspaceAccess: 'task-write',
      goal: '处理 Gemini 交付的工作单，在指定工作目录内完成任务，然后以 workbench_submit_task 提交实际改动和检查证据。候选交给 Gemini 独立验收。',
      targets: [],
      tools: ['workbench_publish_artifact', 'workbench_report_progress', 'workbench_submit_task'],
      callDefaults: { effort: 'medium' },
      callRules: {
        request: {
          skill: { kind: 'guide', id: 'implement' },
          goal: '落实本次派单。提交 summary、changes 和 checks；适当记录文件、测试结果、限制，非代码任务可提交结构化结论。',
        },
        rework: {
          skill: { kind: 'guide', id: 'implement' },
          goal: '只修正本次验收意见指出的问题，复查并提交新版本以及实际证据。',
        },
      },
      schema: {
        type: 'object',
        required: ['summary', 'changes', 'checks'],
        properties: {
          summary: { type: 'string', minLength: 1 },
          changes: { type: 'array', items: { type: 'string' } },
          checks: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  ],
};
export function ensureGuidedTeam(s: Store) {
  return s.tx(() => {
    const existing = s.one(
      'SELECT version FROM definitions WHERE id=? ORDER BY version DESC LIMIT 1',
      guidedId,
    );
    if (existing) return { id: guidedId, version: existing.version };
    return publishDefinition(s, { id: guidedId, kind: 'team', body: guidedTeam });
  });
}
