import { executors, excludedModel, type Provider } from '../contracts/executors.ts';
import { cliText, type Launch } from './process.ts';
import type { Rpc } from './rpc.ts';

export async function acpArgs(provider: Provider, launch: Launch) {
  if (provider === 'codex') throw Error('Codex 使用 app-server');
  if (provider !== 'gemini') return [...executors[provider].args];
  if (
    !process.env.GEMINI_API_KEY &&
    !process.env.GOOGLE_API_KEY &&
    process.env.WORKBENCH_GEMINI_ENTERPRISE !== '1'
  ) {
    throw Error('旧版 Gemini CLI 需要企业许可确认或已配置的付费 API');
  }
  const help = await cliText(launch, ['--help']);
  const flag = ['--acp', '--experimental-acp'].find((f) =>
    new RegExp('(?:^|\\s)' + f + '(?:\\s|,|$)', 'm').test(help),
  );
  if (!flag) throw Error('当前 Gemini CLI 未提供 ACP 入口');
  return [flag];
}
export async function initializeAcp(rpc: Rpc) {
  const init = await rpc.request(
    'initialize',
    {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        session: { configOptions: { boolean: {} } },
      },
      clientInfo: { name: 'agent-workbench', version: '0.2.0' },
    },
    65000,
  );
  if (init?.protocolVersion !== 1) throw Error('执行器未协商 ACP v1');
  return init;
}
export function resumeMethod(
  caps: any,
  preferResume = true,
): 'session/resume' | 'session/load' | undefined {
  if (preferResume && caps?.sessionCapabilities?.resume) return 'session/resume';
  if (caps?.loadSession) return 'session/load';
  if (caps?.sessionCapabilities?.resume) return 'session/resume';
}
type ModelChoice = { id: string; label: string };
function modelConfig(session: any) {
  const configs = Array.isArray(session?.configOptions) ? session.configOptions : [];
  return (
    configs.find((c: any) => c?.category === 'model' && c.type === 'select') ??
    configs.find((c: any) => c?.id === 'model' && c.type === 'select')
  );
}
export function selectChoices(options: any[]): ModelChoice[] {
  return options.flatMap((o) =>
    Array.isArray(o?.options)
      ? selectChoices(o.options)
      : typeof o?.value === 'string'
        ? [{ id: o.value, label: String(o.name ?? o.value) }]
        : [],
  );
}
export function sessionModels(session: any) {
  const cfg = modelConfig(session);
  const legacy: ModelChoice[] = (session?.models?.availableModels ?? [])
    .filter((o: any) => typeof o?.modelId === 'string')
    .map((o: any) => ({ id: o.modelId, label: String(o.name ?? o.modelId) }));
  const available = [...legacy, ...selectChoices(cfg?.options ?? [])];
  const current = cfg?.currentValue ?? session?.models?.currentModelId;
  return { config: cfg, available, current: typeof current === 'string' ? current : undefined };
}
export function permittedModel(id: string, label = id) {
  return (
    !!id.trim() &&
    !excludedModel(id) &&
    !excludedModel(label) &&
    !/(?:^|[/:])(auto(?:matic)?|default|recommended|inherit)$/i.test(id.trim())
  );
}
function route(provider: Provider, wire: string) {
  if (provider === 'dsh' && wire.startsWith('[')) {
    try {
      const pair = JSON.parse(wire);
      if (
        Array.isArray(pair) &&
        pair.length === 2 &&
        pair.every((x) => typeof x === 'string' && x.length)
      )
        return { wire, qualified: pair.join('/'), model: String(pair[1]), vendor: String(pair[0]) };
    } catch {
      /* Unknown selectors retain their advertised wire value. */
    }
  }
  return { wire, qualified: wire, model: wire, vendor: wire.includes('/') ? wire.split('/')[0] : null };
}
export function publicAcpModels(provider: Provider, session: any) {
  const { available, current } = sessionModels(session);
  const items = new Map<string, { id: string; name: string }>();
  for (const option of [
    ...available,
    ...(current && !available.some((o) => o.id === current) ? [{ id: current, label: current }] : []),
  ]) {
    const r = route(provider, option.id);
    if (
      permittedModel(r.qualified, option.label) &&
      permittedModel(r.model) &&
      (!(provider === 'google' || provider === 'gemini') ||
        /(^|[/:.-])gemini([/:.-]|$)/i.test(r.qualified))
    )
      items.set(r.qualified, {
        id: r.qualified,
        name: option.label === option.id ? r.qualified : option.label,
      });
  }
  return [...items.values()];
}
export async function selectAcpModel(
  rpc: Rpc,
  provider: Provider,
  native: string,
  session: any,
  requested?: string,
  onUpdate?: (updated: any) => void,
) {
  const { config, available, current } = sessionModels(session);
  const desired = requested?.trim() || current;
  if (!desired) throw Error('执行器未报告默认模型，请填写具体模型');
  const opts = available.map((m) => ({ ...route(provider, m.id), label: m.label }));
  let hit = opts.find((o) => o.wire === desired || o.qualified === desired);
  if (!hit && requested) {
    const byName = opts.filter((o) => o.model === desired || o.label === desired);
    if (byName.length > 1) throw Error('模型名称对应多个提供方，请输入完整的 provider/model');
    hit = byName[0];
  }
  const selected = hit ?? route(provider, desired);
  if (!permittedModel(selected.qualified, hit?.label) || !permittedModel(selected.model))
    throw Error('请选择执行器报告的具体非 Claude 模型；自动路由未获启用');
  if (
    (provider === 'google' || provider === 'gemini') &&
    !/(^|[/:.-])gemini([/:.-]|$)/i.test(selected.qualified)
  )
    throw Error('Google 执行器需要可核验的 Gemini 模型');
  if (requested && selected.wire !== current) {
    if (available.length && !hit) throw Error('所选模型不在执行器当前返回的模型列表中');
    if (config) {
      const result = await rpc.request('session/set_config_option', {
        sessionId: native,
        configId: config.id,
        value: selected.wire,
      });
      const acknowledged = sessionModels(result).current;
      if (acknowledged !== selected.wire) throw Error('执行器返回的模型与所选模型不一致');
      onUpdate?.(result);
    } else {
      const result = await rpc.request('session/set_model', {
        sessionId: native,
        modelId: selected.wire,
      });
      const acknowledged = sessionModels(result).current;
      if (acknowledged && acknowledged !== selected.wire)
        throw Error('执行器返回的模型与所选模型不一致');
      onUpdate?.({
        ...result,
        models: { ...session?.models, ...result?.models, currentModelId: selected.wire },
      });
    }
  }
  return selected;
}
export function authDescription(provider: Provider) {
  if (provider === 'dsh' && process.env.DEEPSEEK_API_KEY)
    return '原版 CLI · 已配置 DEEPSEEK_API_KEY，认证由执行器确认';
  return '原版 CLI · 认证方式由执行器管理';
}
