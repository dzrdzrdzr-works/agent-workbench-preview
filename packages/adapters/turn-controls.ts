import { applyNativeOptions, nativeOptions, nativeValues } from './native-options.ts';
import type { NativeValue } from '../contracts/calls.ts';
import { relative, isAbsolute, sep } from 'node:path';
import { realpathSync } from 'node:fs';
import type { CallSettings } from '../contracts/calls.ts';
import type { Provider } from '../contracts/executors.ts';
import type { Rpc } from './rpc.ts';
import { codexModels, nativeSkillInput } from './call-options.ts';
import { permittedModel, selectAcpModel, sessionModels, selectChoices, publicAcpModels } from './acp.ts';

export type NativeDefaults = {
  model?: string;
  effort?: string;
  serviceTier?: string | null;
  native?: Record<string, NativeValue>;
};
type Controls = { call?: CallSettings; model?: string; baseline?: NativeDefaults };
export async function codexTurnControls(rpc: Rpc, cwd: string, thread: any, control: Controls) {
  const baseline = {
    ...(control.baseline ?? {
      model: thread.model,
      effort: thread.reasoningEffort ?? undefined,
      serviceTier: thread.serviceTier ?? null,
    }),
  };
  const model = control.model || baseline.model || thread.model;
  if (typeof model !== 'string' || !permittedModel(model)) throw Error('Codex 未确定允许的模型');
  let effort = control.call?.effort || undefined;
  let serviceTier =
    control.call?.serviceTier ?? (model === baseline.model ? baseline.serviceTier : undefined) ?? null;
  if (effort || !baseline.effort || model !== thread.model || control.baseline?.effort || serviceTier) {
    const list = await codexModels(rpc);
    const m = list.find((r) => r.id === model);
    if (!m && (effort || control.model)) throw Error('Codex 当前目录没有模型 ' + model);
    baseline.effort ??= list.find((r) => r.id === baseline.model)?.defaultEffort;
    effort ??= (model === baseline.model ? baseline.effort : undefined) ?? m?.defaultEffort;
    if (control.call?.serviceTier && !m?.serviceTiers?.some((t) => t.id === serviceTier))
      throw Error('Codex 模型 ' + model + ' 不提供所选服务档位');
    if (!control.call?.serviceTier && serviceTier && !m?.serviceTiers?.some((t) => t.id === serviceTier))
      serviceTier = m?.defaultServiceTier ?? null;
    if (effort && m && !m.efforts.includes(effort))
      throw Error('Codex 模型 ' + model + ' 不支持档位 ' + effort);
  } else effort = baseline.effort;
  const skill = control.call?.skill;
  const nativeSkill = skill?.kind === 'codex' ? await nativeSkillInput(rpc, cwd, skill) : undefined;
  return { baseline, model, effort, nativeSkill, serviceTier };
}
export function effortConfig(session: any) {
  return (session?.configOptions ?? []).find(
    (c: any) =>
      c?.type === 'select' &&
      [c.category, c.id].some((k) =>
        ['thought_level', 'thinking_level', 'reasoning_effort', 'reasoning_level', 'effort'].includes(k),
      ),
  );
}
const split = (id?: string) => id?.match(/^(.+)-(low|medium|high|xhigh|max|minimal)$/i);
export async function acpTurnControls(
  rpc: Rpc,
  provider: Provider,
  native: string,
  initial: any,
  control: Controls,
) {
  if (control.call?.skill?.kind === 'codex') throw Error('此执行器不能调用 Codex 原生技能');
  const google = provider === 'google' || provider === 'gemini',
    start = sessionModels(initial),
    startEffort = effortConfig(initial);
  const baseline = control.baseline ?? {
    model: start.current,
    native: nativeValues(initial),
    effort:
      startEffort?.currentValue ?? (google ? split(initial?.models?.currentModelId)?.[2] : undefined),
  };
  let wanted = control.model || baseline.model;
  let effort = control.call?.effort || undefined;
  const suffix = google ? split(wanted) : undefined;
  const familyChoices = selectChoices(start.config?.options ?? []);
  if (suffix && familyChoices.some((o) => o.id === suffix[1])) {
    wanted = suffix[1];
    effort ??= suffix[2];
  }
  if (!effort && (!wanted || wanted === baseline.model)) effort = baseline.effort;
  if (effort && google && !startEffort) {
    const family = split(wanted)?.[1] ?? wanted ?? split(start.current)?.[1];
    const variant = start.available.find((o) => o.id === family + '-' + effort);
    if (!variant) throw Error('当前 Gemini 模型未提供所选档位 ' + effort);
    wanted = variant.id;
  }
  let current = initial;
  const model = await selectAcpModel(rpc, provider, native, initial, wanted, (update) => {
    current = { ...current, ...update };
  });
  const option = effortConfig(current);
  if (effort && option) {
    if (!selectChoices(option.options ?? []).some((o) => o.id === effort))
      throw Error('当前模型不支持档位 ' + effort);
    if (option.currentValue !== effort) {
      const next = await rpc.request('session/set_config_option', {
        sessionId: native,
        configId: option.id,
        value: effort,
      });
      if (effortConfig(next)?.currentValue !== effort) throw Error('执行器未确认所选推理档位');
      current = { ...current, ...next };
    }
  } else if (effort && !option && !(google && split(model.qualified)?.[2] === effort))
    throw Error('执行器未声明此模型的推理档位控制');
  current = await applyNativeOptions(rpc, native, current, baseline.native ?? {}, control.call?.native);
  const effectiveEffort =
    effortConfig(current)?.currentValue ?? (google ? split(model.qualified)?.[2] : undefined);
  return {
    baseline,
    model,
    effort: effectiveEffort,
    efforts: selectChoices(effortConfig(current)?.options ?? []).map((o) => o.id),
    available: publicAcpModels(provider, current),
    nativeOptions: nativeOptions(current),
  };
}

export function workspacePermissions(cwd: string, profile = ':workspace') {
  return { permissions: profile, runtimeWorkspaceRoots: [cwd] };
}
export function verifyWorkspacePolicy(cwd: string, thread: any, profile = ':workspace', write = true) {
  const root = realpathSync(cwd);
  const inside = (path: string) => {
    try {
      const rel = relative(root, realpathSync(path));
      return {
        inside: !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep),
        same: rel === '',
      };
    } catch {
      return { inside: false, same: false };
    }
  };
  const roots = thread.runtimeWorkspaceRoots,
    policy = thread.sandbox;
  if (
    thread.activePermissionProfile?.id !== profile ||
    !inside(thread.cwd).same ||
    !Array.isArray(roots) ||
    roots.length !== 1 ||
    !inside(roots[0]).same ||
    policy?.type !== (write ? 'workspaceWrite' : 'readOnly') ||
    policy.networkAccess !== false ||
    (policy.writableRoots ?? []).some((path: string) => !inside(path).inside)
  )
    throw Error('Codex 未确认所选目录的受限写入权限，模型请求未派发');
}
export function codexTurnParams(
  threadId: string,
  prompt: string,
  chosen: Awaited<ReturnType<typeof codexTurnControls>>,
  cwd: string,
  write: boolean,
  schema?: Record<string, unknown>,
  inputBlocks: Record<string, unknown>[] = [],
  profile?: string,
) {
  return {
    threadId,
    model: chosen.model,
    ...(chosen.effort ? { effort: chosen.effort } : {}),
    ...(chosen.serviceTier !== undefined ? { serviceTier: chosen.serviceTier } : {}),
    input: [
      { type: 'text', text: prompt, text_elements: [] },
      ...(chosen.nativeSkill ? [chosen.nativeSkill] : []),
      ...inputBlocks,
    ],
    ...(write || profile ? workspacePermissions(cwd, profile) : {}),
    ...(schema ? { outputSchema: schema } : {}),
  };
}
