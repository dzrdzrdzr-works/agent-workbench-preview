import { conditions, deliveryModes, type LinkRule } from '../contracts/communication.ts';
import { requireThat, type Row } from '../storage/store.ts';

export function validateLink(rule: LinkRule) {
  requireThat(rule && typeof rule === 'object' && !Array.isArray(rule), 'INVALID_ROUTE', '连线配置无效');
  requireThat(Object.hasOwn(deliveryModes,rule.mode ?? 'direct') && Object.hasOwn(conditions,rule.condition ?? 'always'),
    'INVALID_ROUTE','未知的接收方式或转交条件');
  requireThat(rule.limit === undefined || Number.isSafeInteger(rule.limit) && rule.limit >= 1 && rule.limit <= 10000,
    'INVALID_ROUTE','单线消息上限应为 1 到 10000');
  requireThat(rule.once === undefined || typeof rule.once === 'boolean','INVALID_ROUTE','临时授权无效');
  requireThat(rule.nextTurnOnly === undefined || typeof rule.nextTurnOnly === 'boolean','INVALID_ROUTE','回合授权无效');
  requireThat(rule.channel === undefined || typeof rule.channel === 'string' && rule.channel.length <= 60,
    'INVALID_ROUTE','频道名称过长');
  requireThat(rule.fields === undefined || Array.isArray(rule.fields) && rule.fields.length > 0 && rule.fields.length <= 64 &&
    rule.fields.every(validField),'INVALID_ROUTE','请选择至少一个允许共享的字段');
  requireThat(rule.condition !== 'equals' || validField(rule.field) && (rule.equals === null ||
    ['string','boolean','number'].includes(typeof rule.equals)), 'INVALID_ROUTE','请指定有效的比较字段和条件值');
}
function validField(v: unknown): v is string {
  return typeof v === 'string' && /^[\p{L}\p{N}_-]{1,80}$/u.test(v) && !['__proto__','constructor','prototype'].includes(v);
}
export function validateCommunication(m: Row) {
  requireThat(m.groups === undefined || Array.isArray(m.groups) && m.groups.length <= 32 && m.groups.every(validField),
    'INVALID_ROUTE','组名可使用文字、数字、短横线和下划线');
  requireThat(m.muted === undefined || typeof m.muted === 'boolean','INVALID_ROUTE','禁言设置无效');
  for (const rules of [m.links, m.inputRules]) {
    if (rules === undefined) continue;
    requireThat(rules && typeof rules === 'object' && !Array.isArray(rules), 'INVALID_ROUTE','连线配置无效');
    for (const rule of Object.values(rules)) validateLink(rule as LinkRule);
  }
}
export function linkRule(rules: Row | undefined, key: string): LinkRule {
  return rules && Object.hasOwn(rules,key) ? rules[key] : {};
}
