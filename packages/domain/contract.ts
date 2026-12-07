import { requireThat, hash, type Row } from '../storage/store.ts';
import { defaultLimits, defaultSchema, toolSpecs } from '../contracts/tools.ts';
import { isProvider, excludedModel } from '../contracts/executors.ts';
import { baselineHash } from '../tools/validation.ts';
import { settings, rules } from './call-settings.ts';
import { workspaceModes } from '../contracts/projects.ts';
import { checkpointKinds } from '../contracts/process.ts';
import { validateCommunication } from './communication.ts';
export const strategies = [
  'manual',
  'sequence',
  'parallel',
  'dependency',
  'coordinator',
  'review',
] as const;
export const triggers = ['manual', 'task', 'message', 'dependency', 'time'] as const;
export function word(value: unknown, label: string, max = 4000): string {
  requireThat(
    typeof value === 'string' && value.trim().length > 0 && value.length <= max,
    'INVALID',
    label + ' 为空或过长',
  );
  return value.trim();
}
export function limits(...parts: Row[]) {
  const out = { ...defaultLimits } as Row;
  for (const key of Object.keys(out)) {
    const provided = parts.map((p) => p?.[key]).filter((v) => v !== undefined);
    requireThat(
      provided.every((v) => Number.isSafeInteger(v) && v >= (key === 'rework' ? 0 : 1) && v <= 10000),
      'LIMIT',
      '预算必须是有效整数',
    );
    if (provided.length) out[key] = Math.min(...provided);
  }
  return out;
}
export function freezeMember(member: Row, ancestor: Row = {}, task: Row = {}) {
  validateCommunication(member);
  requireThat(member.accountProfile === undefined || typeof member.accountProfile === 'string' && member.accountProfile.length <= 100, 'INVALID_ACCOUNT', '成员账号环境无效');
  requireThat(member.checkpoints === undefined || (Array.isArray(member.checkpoints) && member.checkpoints.every((k: any) => checkpointKinds.includes(k))), 'INVALID_CHECKPOINT', '成员检查点配置无效');
  const key = word(member.key, '成员标识', 80);
  requireThat(/^[\p{L}\p{N}_-]+$/u.test(key), 'INVALID', '成员标识仅支持文字、数字、短横线和下划线');
  const provider = member.provider ?? 'codex';
  requireThat(isProvider(provider), 'INVALID', '未知执行器');
  if (member.workspaceChoice !== undefined) {
    const choice = member.workspaceChoice;
    requireThat(
      choice && typeof choice === 'object' && workspaceModes.includes(choice.mode),
      'INVALID_PROJECT',
      '请选择成员工作目录方式',
    );
    requireThat(
      (provider === 'codex' && choice.mode !== 'native') ||
        (provider !== 'codex' && !['read', 'write'].includes(choice.mode)),
      'UNSUPPORTED',
      '该执行器无法使用所选目录权限方式',
    );
    requireThat(
      choice.mode !== 'write' || ancestor.workspaceAccess !== 'read-only',
      'UNSUPPORTED_HARD_LIMIT',
      '上层合同仅允许读取',
    );
  }
  const callDefaults = settings(member.callDefaults, provider),
    callRules = rules(member.callRules, provider);
  requireThat(
    !member.workspaceAccess ||
      member.workspaceAccess === 'read-only' ||
      (member.workspaceAccess === 'task-write' && provider === 'codex'),
    'UNSUPPORTED',
    '此执行器未接入受控工作目录写入',
  );
  requireThat(
    member.workspaceAccess !== 'task-write' ||
      (ancestor.workspaceAccess !== 'read-only' && task.workspaceAccess !== 'read-only'),
    'UNSUPPORTED_HARD_LIMIT',
    '上层合同只允许读取',
  );
  requireThat(
    !member.model || (typeof member.model === 'string' && !excludedModel(member.model)),
    'UNSUPPORTED_MODEL',
    '所选模型不在工作台支持范围',
  );
  const allowed = toolSpecs.map((t) => t.name);
  const intersection = (values: string[], sets: any[]) =>
    sets.reduce((v: string[], a) => (Array.isArray(a) ? v.filter((k) => a.includes(k)) : v), values);
  const tools = intersection(allowed, [ancestor.tools, member.tools, task.tools]);
  requireThat(member.broadcast === undefined || typeof member.broadcast === 'boolean', 'INVALID', '广播权限必须明确开启或关闭');
  const hard = [...(ancestor.hard ?? []), ...(member.hard ?? []), ...(task.hard ?? [])];
  requireThat(
    hard.every((k) => ['routing', 'schema', 'brokerTools', 'budget', 'explicitInputs'].includes(k)),
    'UNSUPPORTED_HARD_LIMIT',
    '当前执行器未证明可强制此限制，请选择支持的限制或改为指导',
  );
  const spec = {
    ...member,
    key,
    provider,
    name: member.name ?? key,
    goal: member.goal ?? '',
    model: Object.hasOwn(callDefaults, 'model')
      ? callDefaults.model || undefined
      : member.model || undefined,
    callDefaults,
    callRules,
    tools,
    inputKeys: intersection(member.inputKeys ?? [], [ancestor.inputKeys, task.inputKeys]),
    targets: intersection(member.targets ?? [], [ancestor.targets, task.targets]),
    broadcast: member.broadcast === true && ancestor.broadcast !== false && task.broadcast !== false,
    hard,
    limits: limits(ancestor.limits ?? {}, member.limits ?? {}, task.limits ?? {}),
    schema: member.schema ?? defaultSchema,
  };
  requireThat(
    !member.validator ||
      member.validator === 'sum-module-v1' ||
      /^local:[a-z][a-z0-9_-]{0,63}$/.test(member.validator),
    'VALIDATOR',
    '无对应可信验证器',
  );
  const frozen = {
    ...spec,
    validatorHash: member.validator === 'sum-module-v1' ? baselineHash : member.validatorHash,
  };
  return { ...frozen, contractHash: hash(JSON.stringify(frozen)) };
}
export function acyclic(keys: string[], edges: [string, string][]) {
  requireThat(new Set(keys).size === keys.length, 'DUPLICATE', '成员标识重复');
  const done = new Set<string>(),
    active = new Set<string>();
  function visit(k: string) {
    requireThat(keys.includes(k), 'DEPENDENCY', '依赖目标不存在');
    if (done.has(k)) return;
    requireThat(!active.has(k), 'CYCLE', '依赖或团队引用形成环');
    active.add(k);
    for (const [target, source] of edges) if (target === k) visit(source);
    active.delete(k);
    done.add(k);
  }
  keys.forEach(visit);
}
