import type { CapabilitySnapshot, Feature } from '../contracts/capabilities.ts';
import { safeError } from './process.ts';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Rpc } from './rpc.ts';
import { openCli, type Provider, type Launch } from './process.ts';
import { acpArgs, initializeAcp, resumeMethod, authDescription } from './acp.ts';
import { codexModels, codexPermissions, codexSkills } from './call-options.ts';

export async function handshake(provider: Provider, launch: Launch) {
  const args = provider === 'codex' ? ['app-server'] : await acpArgs(provider, launch);
  const cwd = mkdtempSync(join(tmpdir(), 'aw-diagnostic-'));
  // Capability inspection needs the installed DSH server, without loading or changing saved account state.
  const isolatedProfile=provider==='dsh';
  const rpc=new Rpc(openCli(launch,args,cwd,isolatedProfile?{DSH_HOME:join(cwd,'dsh-profile'),DEEPSEEK_API_KEY:undefined}:{}));
  try {
    if (provider === 'codex') {
      await rpc.request('initialize', {
        clientInfo: { name: 'agent_workbench', title: 'Agent Workbench', version: '0.2.0' },
        capabilities: { experimentalApi: true },
      });
      rpc.send({ method: 'initialized', params: {} });
      const [account, [models, skills, profiles]] = await Promise.all([
        rpc.request('account/read', { refreshToken: false }),
        Promise.allSettled([codexModels(rpc), codexSkills(rpc, cwd), codexPermissions(rpc, cwd)]),
      ]);
      const catalog = models.status === 'fulfilled' ? models.value : undefined;
      const observed = (id: string, offered: boolean | undefined, source: string): Feature => ({
        id,
        state: offered === undefined ? 'unknown' : offered ? 'ready' : 'missing',
        source,
      });

      const usable: Feature[] = [
        'create',
        'list',
        'resume',
        'fork',
        'cancel',
        'steer',
        'text',
        'mcpStdio',
        'policyRead',
        'policyWrite',
      ].map((id) => ({ id, state: 'declared', source: 'Codex app-server v2' }));
      const evidence: CapabilitySnapshot = {
        protocol: 'Codex app-server v2',
        features: [
          ...usable,
          ...['image', 'audio'].map((id) =>
            observed(
              id,
              catalog?.some((m) => m.inputModalities?.includes(id)),
              'model/list.inputModalities',
            ),
          ),
          observed('models', catalog && catalog.length > 0, 'model/list'),
          observed(
            'reasoning',
            catalog?.some((m) => m.efforts.length > 0),
            'model/list.supportedReasoningEfforts',
          ),
          observed(
            'serviceTiers',
            catalog?.some((m) => !!m.serviceTiers?.length),
            'model/list.serviceTiers',
          ),
          observed(
            'skills',
            skills.status === 'fulfilled' ? skills.value.length > 0 : undefined,
            'skills/list · 临时检测目录',
          ),
          observed(
            'permissionProfiles',
            profiles.status === 'fulfilled' ? profiles.value.some((p) => p.allowed) : undefined,
            'permissionProfile/list',
          ),
        ],
        authMethods: [],
      };
      return {
        evidence,
        initialized: true,
        auth:
          account.account?.type === 'chatgpt'
            ? '官方 CLI · ChatGPT 登录'
            : account.account
              ? '官方 CLI · ' + account.account.type
              : '需要登录',
        models: catalog?.map((model) => model.id) ?? [],
        resume: 'thread/resume',
        list: true,
        serverVersion: undefined as string | undefined,
      };
    }
    const init = await initializeAcp(rpc);

    const caps = init.agentCapabilities ?? {},
      session = caps.sessionCapabilities ?? {},
      input = caps.promptCapabilities ?? {},
      mcp = caps.mcpCapabilities ?? {};
    const from = (id: string, has: unknown, source: string): Feature => ({
      id,
      state: has ? 'declared' : 'missing',
      source,
    });
    const evidence: CapabilitySnapshot = {
      protocol: 'ACP ' + init.protocolVersion,
      ...(isolatedProfile?{scope:'本机 DSH 隔离配置握手'}:{}),
      features: [
        ...['create', 'cancel', 'mcpStdio', 'text'].map((id) => from(id, true, 'ACP v1 必备接口')),
        ...Object.entries({
          list: session.list,
          resume: resumeMethod(caps),
          fork: session.fork,
          close: session.close,
          additionalDirectories: session.additionalDirectories,
          optionBoolean: session.configOptions?.boolean,
        }).map(([id, v]) => from(id, v, 'initialize.sessionCapabilities')),
        ...Object.entries({
          image: input.image,
          audio: input.audio,
          embeddedContext: input.embeddedContext,
        }).map(([id, v]) => from(id, v, 'initialize.promptCapabilities')),
        from('mcpHttp', mcp.http, 'initialize.mcpCapabilities'),
        from('mcpSse', mcp.sse, 'initialize.mcpCapabilities'),
      ],
      authMethods: (Array.isArray(init.authMethods) ? init.authMethods : [])
        .filter((m: any) => typeof m?.id === 'string')
        .map((m: any) => ({ id: safeError(m.id), name: safeError(m.name ?? m.id) })),
    };
    return {
      evidence,
      initialized: true,
      auth: isolatedProfile?'本机 DSH 协议已核对 · 正式账户和模型选项待会话确认':authDescription(provider)+' · 已握手，推理待验证',
      models: [] as string[],
      resume: resumeMethod(init.agentCapabilities),
      list: !!init.agentCapabilities?.sessionCapabilities?.list,
      serverVersion: init.agentInfo?.version as string | undefined,
    };
  } finally {
    rpc.close();
    try {
      rmdirSync(cwd);
    } catch {
      /* CLI-owned diagnostic files may retain the directory. */
    }
  }
}
