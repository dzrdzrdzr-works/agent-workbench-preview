import { excludedModel, type Provider } from '../contracts/executors.ts';
import {
  guides,
  stages,
  memberProfile,
  profileFor,
  type CallSettings,
  type CallRules,
  type SkillChoice,
  type Stage,
} from '../contracts/calls.ts';
import { hash, requireThat, type Row } from '../storage/store.ts';
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
function value(v: unknown, max: number, label: string) {
  requireThat(
    typeof v === 'string' && v.trim().length > 0 && v.length <= max,
    'INVALID_CALL',
    label + ' 为空或过长',
  );
  return v.trim();
}
function skill(input: unknown, provider: Provider): SkillChoice {
  requireThat(object(input), 'INVALID_CALL', '技能格式无效');
  if (input.kind === 'guide') {
    requireThat(Object.hasOwn(guides, input.id), 'INVALID_CALL', '未知指导技能');
    return { kind: 'guide', id: input.id };
  }
  if (input.kind === 'text')
    return {
      kind: 'text',
      name: value(input.name, 120, '技能名称'),
      text: value(input.text, 24000, '技能说明'),
    };
  requireThat(
    input.kind === 'codex' &&
      provider === 'codex' &&
      typeof input.id === 'string' &&
      /^[a-f0-9]{64}$/.test(input.id),
    'INVALID_CALL',
    '需要此执行器可用的原生技能',
  );
  return { kind: 'codex', id: input.id, name: value(input.name, 200, '原生技能名称') };
}
export function settings(raw: unknown, provider: Provider): CallSettings {
  if (raw === undefined) return {};
  requireThat(
    object(raw) &&
      Object.keys(raw).every((k) =>
        [
          'model',
          'effort',
          'skill',
          'goal',
          'serviceTier',
          'native',
          'toolTransport',
          'permissionMode',
        ].includes(k),
      ),
    'INVALID_CALL',
    '未知调用设置',
  );
  const out: CallSettings = {};
  for (const key of ['model', 'effort', 'goal'] as const)
    if (Object.hasOwn(raw, key)) {
      out[key] =
        raw[key] === null
          ? null
          : value(raw[key], key === 'goal' ? 4000 : key === 'model' ? 240 : 64, key);
    }
  requireThat(!out.model || !excludedModel(out.model), 'UNSUPPORTED_MODEL', '模型不在支持范围');
  if (Object.hasOwn(raw, 'skill')) out.skill = raw.skill === null ? null : skill(raw.skill, provider);
  if (Object.hasOwn(raw, 'serviceTier')) {
    requireThat(provider === 'codex', 'UNSUPPORTED', '此执行器不使用 Codex 服务档位');
    out.serviceTier = raw.serviceTier === null ? null : value(raw.serviceTier, 100, '服务档位');
  }
  if (Object.hasOwn(raw, 'native')) {
    requireThat(
      provider !== 'codex' && object(raw.native) && Object.keys(raw.native).length <= 32,
      'INVALID_CALL',
      '原生会话选项无效',
    );
    out.native = Object.fromEntries(
      Object.entries(raw.native).map(([key, v]) => {
        requireThat(
          /^[a-zA-Z][a-zA-Z0-9_./:-]{0,99}$/.test(key) && !Object.hasOwn(Object.prototype, key),
          'INVALID_CALL',
          '原生选项编号无效',
        );
        return [key, v === null || typeof v === 'boolean' ? v : value(v, 384, '原生选项值')];
      }),
    );
  }
  if (Object.hasOwn(raw, 'toolTransport')) {
    requireThat(
      (raw.toolTransport === null || ['stdio', 'http', 'sse'].includes(raw.toolTransport)) &&
        provider !== 'codex',
      'UNSUPPORTED',
      '此执行器不使用 ACP 工具传输',
    );
    out.toolTransport = raw.toolTransport;
  }
  if (Object.hasOwn(raw, 'permissionMode')) {
    requireThat(
      (raw.permissionMode === null || ['workbench', 'ask'].includes(raw.permissionMode)) &&
        provider !== 'codex',
      'UNSUPPORTED',
      '此执行器不使用 ACP 逐项确认',
    );
    out.permissionMode = raw.permissionMode;
  }
  return out;
}
export function rules(raw: unknown, provider: Provider): CallRules {
  if (raw === undefined) return {};
  requireThat(object(raw), 'INVALID_CALL', '阶段设置格式无效');
  const out: CallRules = {};
  for (const [key, config] of Object.entries(raw)) {
    requireThat(Object.hasOwn(stages, key), 'INVALID_CALL', '未知回合阶段');
    out[key as Stage] = settings(config, provider);
  }
  return out;
}
export function bindCall(member: Row, kind: string, raw?: unknown) {
  const choice = profileFor(memberProfile(member), kind, settings(raw, member.provider));
  const guide =
    choice.skill?.kind === 'guide'
      ? guides[choice.skill.id].text
      : choice.skill?.kind === 'text'
        ? choice.skill.text
        : undefined;
  return {
    ...choice,
    ...(guide ? { skillHash: hash(guide) } : {}),
    ...(choice.skill?.kind === 'guide' ? { guidance: guide } : {}),
  };
}
export function applyTaskProfiles(members: Row[], patches: unknown) {
  requireThat(Array.isArray(members), 'INVALID', '团队成员列表无效');
  if (patches === undefined) return members;
  requireThat(object(patches), 'INVALID_CALL', '任务成员设置格式无效');
  for (const key of Object.keys(patches))
    requireThat(
      members.some((m) => m.key === key && !m.teamId && !m.embedded),
      'INVALID_CALL',
      '调用设置的目标成员不存在',
    );
  return members.map((m) => {
    if (!Object.hasOwn(patches, m.key)) return m;
    const p = patches[m.key];
    requireThat(
      object(p) && Object.keys(p).every((k) => ['defaults', 'rules', 'workspace'].includes(k)),
      'INVALID_CALL',
      '成员覆盖只接受默认调用及阶段规则',
    );
    const def =
      p.defaults === undefined ? memberProfile(m).defaults : settings(p.defaults, m.provider ?? 'codex');
    return {
      ...m,
      model: def.model ?? undefined,
      callDefaults: def,
      callRules: p.rules === undefined ? m.callRules : rules(p.rules, m.provider ?? 'codex'),
      ...(Object.hasOwn(p, 'workspace') ? { workspaceChoice: p.workspace } : {}),
    };
  });
}
