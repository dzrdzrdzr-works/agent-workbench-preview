export const stages = {
  assignment: '首次派发',
  request: '接到工作请求',
  review: '收到待审产物',
  rework: '收到返工意见',
  reply: '收到成员回复',
  human: '用户消息',
  message: '成员消息',
  approved_fields: '授权字段',
  team_forward: '团队转交',
  team_result: '子团队结果',
} as const;
export type Stage = keyof typeof stages;
export const guides = {
  plan: {
    name: '拆解与派单',
    text: '提取用户目标、约束与交付标准。给执行成员发送一份可独立执行的工作请求，写清输入、范围、步骤、验收方式。收到真实工具回执后结束本回合，等待候选产物。',
  },
  implement: {
    name: '执行与自检',
    text: '按实际收到的派单处理任务。在授权范围内完成改动并做适用的检查。提交结果时列出具体改动、实测证据与尚未验证之处。没有执行的检查要明确标明。',
  },
  review: {
    name: '按证据验收',
    text: '逐条对照派单的验收条件与候选版本。只根据可见证据作判断。通过时说明依据，退回时说明具体缺口与可执行修改。复核必须绑定本次收到的产物 ID 和摘要。',
  },
} as const;
export type SkillChoice =
  | { kind: 'guide'; id: keyof typeof guides }
  | { kind: 'text'; name: string; text: string }
  | { kind: 'codex'; id: string; name: string };
export interface CallSettings {
  model?: string | null;
  effort?: string | null;
  skill?: SkillChoice | null;
  goal?: string | null;
  serviceTier?: string | null;
  native?: Record<string, NativeValue | null>;
  toolTransport?: 'stdio' | 'http' | 'sse' | null;
  permissionMode?: 'workbench' | 'ask' | null;
}
export type NativeValue = string | boolean;
export type NativeChoice = { id: string; name: string; description?: string; disabled?: boolean };
export type NativeOption = {
  id: string;
  name: string;
  category?: string;
  description?: string;
  type: 'select' | 'boolean';
  current: NativeValue;
  choices: NativeChoice[];
  method: 'session/set_config_option' | 'session/set_mode';
};
export type CallRules = Partial<Record<Stage, CallSettings>>;
export interface CallProfile {
  defaults: CallSettings;
  rules: CallRules;
}
export type CatalogModel = {
  id: string;
  name: string;
  efforts: string[];
  effortsKnown?: boolean;
  defaultEffort?: string;
  isDefault?: boolean;
  serviceTiers?: NativeChoice[];
  defaultServiceTier?: string;
  inputModalities?: string[];
};
export type CallCatalog = {
  models: CatalogModel[];
  skills: { id: string; name: string }[];
  source: string;
  checked: string;
  warning?: string;
  nativeOptions?: NativeOption[];
  permissionProfiles?: { id: string; description?: string; allowed: boolean }[];
  optionSession?: string;
  currentModel?: string;
};
export const guidedId = 'preset-gemini-guides-codex';
export function memberProfile(m: {
  model?: string;
  callDefaults?: CallSettings;
  callRules?: CallRules;
}): CallProfile {
  return {
    defaults: { ...(m.model ? { model: m.model } : {}), ...m.callDefaults },
    rules: m.callRules ?? {},
  };
}
export function skillName(s: SkillChoice | null | undefined) {
  return !s ? '无' : s.kind === 'guide' ? guides[s.id].name : s.name;
}
export function profileFor(
  profile: CallProfile,
  kind: string,
  override: CallSettings = {},
): CallSettings {
  const stage = profile.rules[kind as Stage];
  const native = { ...profile.defaults.native, ...stage?.native, ...override.native };
  return {
    ...profile.defaults,
    ...stage,
    ...override,
    ...(Object.keys(native).length ? { native } : {}),
  };
}
