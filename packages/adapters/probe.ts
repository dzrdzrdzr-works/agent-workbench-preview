import type { CapabilitySnapshot } from '../contracts/capabilities.ts';
import { resolveCli, cliText, type Provider } from './process.ts';
import { handshake } from './handshake.ts';
import { executors, providerIds } from '../contracts/executors.ts';
export const providers = providerIds;
export async function probe(provider: Provider) {
  const entry = executors[provider],
    launch = resolveCli(provider);
  const result = {
    provider,
    executor: entry.executor,
    company: entry.publisher,
    checked: new Date().toISOString(),
    installed: !!launch,
    evidence: undefined as CapabilitySnapshot | undefined,
    version: '',
    auth: launch ? '未验证' : '未安装',
    protocol: false,
    models: [] as string[],
    capabilities: {} as Record<string, any>,
  };
  if (!launch) return result;
  try {
    const version = await cliText(launch, ['--version'], 25000);
    result.version = version.match(/\d+\.\d+\.\d+(?:[-.][\w.]+)*/)?.[0] ?? '未知';
  } catch {
    result.version = '未知';
  }
  let observed: Awaited<ReturnType<typeof handshake>> | undefined;
  try {
    observed = await handshake(provider, launch);
    result.protocol = observed.initialized;
    result.evidence = observed.evidence;
    result.models = observed.models;
    result.auth = observed.auth;
    if (result.version === '未知' && observed.serverVersion) result.version = observed.serverVersion;
  } catch (err) {
    const why = err instanceof Error ? err.message : '';
    result.auth =
      provider === 'gemini' && why.includes('企业许可')
        ? '旧版 Gemini CLI 仅适用于企业许可或付费 API'
        : provider === 'dsh' && result.version === '0.1.0-rc.6'
          ? '此版本未附带 ACP profile，请选择官方带 ACP 的安装'
          : /auth|login|credential|sign.in/i.test(why)
            ? '需要在原版 CLI 登录'
            : '已发现程序，结构化协议握手失败';
  }
  for (const key of [
    'sessions',
    'listSessions',
    'resume',
    'fork',
    'streamingEvents',
    'coordinationTools',
    'perToolControl',
    'filesystemScope',
    'networkScope',
    'structuredOutput',
    'usage',
    'steer',
    'interrupt',
    'effectReceipts',
  ]) {
    const runtime = [
      'coordinationTools',
      'perToolControl',
      'structuredOutput',
      'effectReceipts',
    ].includes(key);
    const advertised =
      result.protocol &&
      (['sessions', 'streamingEvents', 'interrupt'].includes(key) ||
        (key === 'resume' && !!observed?.resume) ||
        (key === 'listSessions' && !!observed?.list) ||
        (key === 'fork' &&
          observed?.evidence.features.some((f) => f.id === 'fork' && f.state === 'declared')) ||
        (provider === 'codex' && key === 'steer'));
    result.capabilities[key] = {
      availability:
        runtime && ['perToolControl', 'structuredOutput'].includes(key)
          ? 'verified'
          : runtime || advertised
            ? 'conditional'
            : 'unknown',
      enforcement: runtime ? 'runtime' : advertised ? 'provider' : 'none',
      ...(key === 'resume' && observed?.resume ? { evidence: observed.resume } : {}),
      ...(key === 'perToolControl' ? { limitation: '仅限工作台代理工具' } : {}),
    };
  }
  return result;
}
export async function probeMany(selection: Provider[] = providers) {
  const checks: Awaited<ReturnType<typeof probe>>[] = [];
  for (let i = 0; i < selection.length; i += 2)
    checks.push(...(await Promise.all(selection.slice(i, i + 2).map(probe))));
  return checks;
}
