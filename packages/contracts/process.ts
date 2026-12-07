export const checkpointKinds = ['before_dispatch', 'before_tool', 'before_delivery'] as const;
export type CheckpointKind = (typeof checkpointKinds)[number];
export const checkpointLabels: Record<CheckpointKind, string> = {
  before_dispatch: '模型请求派发前',
  before_tool: '工作台工具执行前',
  before_delivery: '候选提交前',
};
export type ProcessStep = {
  id: string; kind: string; title: string; state: string; source: string;
  run: string; turn?: string; event?: string; generation: number;
  seq: number; started?: string; ended?: string; summary?: string; details: Record<string, any>;
};
export type ProcessLink = { source: string; target: string; kind: string };
export function redactProcessText(value: string, secrets: string[] = [], limit = 6000, streaming = false) {
  let text = value;
  if (streaming) {
    let withheld = 0;
    for (const secret of secrets.filter(s => s.length >= 8)) {
      for (let n = Math.min(secret.length - 1, text.length); n > withheld; n--)
        if (text.endsWith(secret.slice(0, n))) { withheld = n; break; }
    }
    if (withheld) text = text.slice(0, -withheld);
    text = text.replace(/(?:Bearer\s+|sk-|gh[pousr]_)[\w.-]*$/gi, '');
  }
  for (const secret of [...secrets].filter(s => s.length >= 8).sort((a, b) => b.length - a.length))
    text = text.split(secret).join('[凭据已隐藏]');
  text = text
    .replace(/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z ]+ )?PRIVATE KEY-----|$)/g, '[私钥已隐藏]')
    .replace(/\b(?:gh[pousr]_[\w]{8,}|github_pat_[\w]{8,}|sk-(?:proj-)?[\w-]{8,}|AIza[\w-]{20,})\b/g, '[凭据已隐藏]')
    .replace(/Bearer\s+[^\s"'<>]+/gi, 'Bearer [凭据已隐藏]')
    .replace(/(--?(?:api[-_]?key|password|token|secret|authorization)[=\s]+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi, '$1[凭据已隐藏]')
    .replace(/(https?:\/\/)[^\s/:@]+:[^\s/@]+@/gi, '$1[凭据已隐藏]@')
    .replace(/([?&](?:access_token|token|api_key|signature|secret)=)[^\s&#"']+/gi, '$1[凭据已隐藏]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, '[凭据已隐藏]');
  return text.length > limit ? text.slice(0, limit) + '…（已截断）' : text;
}
export function redactProcessData(value: any, secrets: string[] = [], depth = 0): any {
  if (depth > 8) return '[内容过深]';
  if (typeof value === 'string') return redactProcessText(value, secrets);
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 80).map(v => redactProcessData(v, secrets, depth + 1));
  if (!value || typeof value !== 'object') return null;
  const out: Record<string, any> = {};
  for (const [key, field] of Object.entries(value).slice(0, 60)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) continue;
    if (/^(?:env|environment|password|passwd|authorization|cookie|credentials?|api[_-]?key|access[_-]?token|refresh[_-]?token|token|client[_-]?secret|private[_-]?key)$/i.test(key))
      out[key] = '[凭据字段已隐藏]';
    else out[key] = redactProcessData(field, secrets, depth + 1);
  }
  return out;
}
