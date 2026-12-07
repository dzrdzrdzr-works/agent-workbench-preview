import type { NativeChoice, NativeOption, NativeValue } from '../contracts/calls.ts';
import { safeError } from './process.ts';
import type { Rpc } from './rpc.ts';

const clean = (s: unknown) => (typeof s === 'string' ? safeError(s).slice(0, 320) : undefined);
export function isEffort(option: any) {
  return (
    option?.type === 'select' &&
    [option.category, option.id].some((k) =>
      ['thought_level', 'thinking_level', 'reasoning_effort', 'reasoning_level', 'effort'].includes(k),
    )
  );
}
export function restrictedOption(
  option: Pick<NativeOption, 'id' | 'category'>,
  value: NativeValue,
  label = '',
) {
  if (!/mode|approval|permission|sandbox|trust/i.test(option.id + ' ' + (option.category ?? '')))
    return false;
  const name = String(value) + ' ' + label;
  return (
    /(?:^|[\s_:/-])(yolo|bypass|unrestricted|allow[_ -]?all|dangerously|full[_ -]?access|skip[_ -]?permissions|auto[_ -]?approve[_ -]?all)(?=$|[\s_:/-])/i.test(
      name,
    ) || /免审批|无限制|绕过权限|全权限/.test(name)
  );
}
function choices(list: any[], meta: Pick<NativeOption, 'id' | 'category'>): NativeChoice[] {
  return list.flatMap((v) =>
    Array.isArray(v?.options)
      ? choices(v.options, meta)
      : typeof v?.value === 'string' && v.value.length <= 384
        ? [
            {
              id: v.value,
              name: clean(v.name) ?? v.value,
              description: clean(v.description),
              ...(restrictedOption(meta, v.value, v.name) ? { disabled: true } : {}),
            },
          ]
        : [],
  );
}
export function nativeOptions(session: any): NativeOption[] {
  const out: NativeOption[] = [],
    keys = new Set<string>();
  for (const c of Array.isArray(session?.configOptions) ? session.configOptions : []) {
    if (
      typeof c?.id !== 'string' ||
      !c.id ||
      keys.has(c.id) ||
      c.category === 'model' ||
      c.id === 'model' ||
      isEffort(c)
    )
      continue;
    if (!/^[a-zA-Z][a-zA-Z0-9_./:-]{0,99}$/.test(c.id) || Object.hasOwn(Object.prototype, c.id))
      continue;
    if (
      (c.type === 'select' && typeof c.currentValue === 'string') ||
      (c.type === 'boolean' && typeof c.currentValue === 'boolean')
    ) {
      const meta = { id: c.id, category: clean(c.category) };
      out.push({
        ...meta,
        name: clean(c.name) ?? c.id,
        description: clean(c.description),
        type: c.type,
        current: c.currentValue,
        choices: c.type === 'select' ? choices(Array.isArray(c.options) ? c.options : [], meta) : [],
        method: 'session/set_config_option',
      });
      keys.add(c.id);
    }
  }
  if (
    !out.some((c) => c.category === 'mode' || c.id === 'mode') &&
    typeof session?.modes?.currentModeId === 'string'
  ) {
    const meta = { id: 'mode', category: 'mode' };
    out.push({
      ...meta,
      name: '会话模式',
      type: 'select',
      current: session.modes.currentModeId,
      method: 'session/set_mode',
      choices: choices(
        (session.modes.availableModes ?? []).map((m: any) => ({
          value: m.id,
          name: m.name,
          description: m.description,
        })),
        meta,
      ),
    });
  }
  return out;
}
export function nativeValues(session: any) {
  return Object.fromEntries(nativeOptions(session).map((x) => [x.id, x.current]));
}
export async function setNativeOption(
  rpc: Rpc,
  id: string,
  session: any,
  key: string,
  value: NativeValue,
  requested = true,
) {
  const option = nativeOptions(session).find((c) => c.id === key);
  if (!option) {
    if (!requested) return session;
    throw Error('执行器当前没有原生选项 ' + key);
  }
  const offered = option.choices.find((choice) => choice.id === value);
  const available =
    option.type === 'boolean' ? typeof value === 'boolean' : !!offered && !offered.disabled;
  if (!available || restrictedOption(option, value, offered?.name)) {
    if (!requested) return session;
    throw Error('当前会话不可选 ' + option.name + ' · ' + String(value));
  }
  if (value === option.current) return session;
  if (option.method === 'session/set_mode') {
    await rpc.request('session/set_mode', { sessionId: id, modeId: value }, 12000);
    return { ...session, modes: { ...session.modes, currentModeId: value } };
  }
  const updated = await rpc.request(
    'session/set_config_option',
    { sessionId: id, configId: key, value, ...(option.type === 'boolean' ? { type: 'boolean' } : {}) },
    12000,
  );
  const config = { ...session, ...updated };
  if (nativeOptions(config).find((c) => c.id === key)?.current !== value)
    throw Error('执行器未确认 ' + option.name);
  return config;
}
export async function applyNativeOptions(
  rpc: Rpc,
  id: string,
  session: any,
  defaults: Record<string, NativeValue>,
  overrides: Record<string, NativeValue | null> = {},
) {
  for (const [key, defaultValue] of Object.entries(defaults)) {
    if (Object.hasOwn(overrides, key) && overrides[key] !== null) continue;
    session = await setNativeOption(rpc, id, session, key, defaultValue, false);
  }
  for (const [key, value] of Object.entries(overrides))
    if (value !== null) session = await setNativeOption(rpc, id, session, key, value);
  return session;
}
