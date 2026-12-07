import { acpInputBlocks, codexInputBlocks, type InputFile } from '../tools/inputs.ts';
import { codexModels, codexPermissions } from './call-options.ts';
import { nativeOptions } from './native-options.ts';
import { resolveCli, openCli, cliText, type Provider } from './process.ts';
import { Rpc } from './rpc.ts';
import { toolSpecs, type ToolDefinition } from '../contracts/tools.ts';
import { configurationMcpName } from '../contracts/configuration.ts';
import type { ToolCall, Broker } from '../tools/broker.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { executors, excludedModel } from '../contracts/executors.ts';
import type { PermissionOutcome } from '../tools/native-permissions.ts';
import type { CallSettings } from '../contracts/calls.ts';
import {
  acpTurnControls,
  codexTurnControls,
  codexTurnParams,
  workspacePermissions,
  verifyWorkspacePolicy,
  type NativeDefaults,
} from './turn-controls.ts';
import { acpArgs, initializeAcp, resumeMethod, authDescription } from './acp.ts';
import { NativeProcessEvents } from './process-events.ts';
import { codexApproval } from './codex-approval.ts';
import type { NativeIdentity } from './account-check.ts';
import { collaborationConfig, verifyCollaboration } from './codex-collaboration.ts';
export type TurnSpec = {
  account?: { id: string; name: string; isolated: boolean };
  accountIdentity?: (identity: NativeIdentity) => Record<string, any>;
  nativeMcpTools?: boolean;
  resetUnusedNative?: () => void;
  provider: Provider;
  cwd: string;
  native: string | null;
  forkFrom?: string;
  outputSchema?: Record<string, unknown>;
  toolDefinitions?: ToolDefinition[];
  model?: string;
  call?: CallSettings;
  baseModel?: string;
  baseline?: NativeDefaults;
  workspaceWrite?: boolean;
  workspaceRead?: boolean;
  workspacePermissionProfile?: string;
  attachments?: InputFile[];
  output?: (delta: string) => void;
  beforeDispatch?: () => Promise<void>;
  beforeTool?: (key: string, name: string, args: Record<string, any>) => Promise<void>;
  additionalDirectories?: string[];
  approveNative?: (request: Record<string, any>) => Promise<PermissionOutcome>;
  prompt: string;
  signal: AbortSignal;
  session: (id: string, model?: string) => void;
  dispatch: () => void;
  accepted: (id: string) => void;
  tool: ToolCall;
  broker: Broker;
  notice: (type: string, data: Record<string, unknown>) => void;
  control?: (action: 'steer', send: (text: string) => Promise<unknown>) => void;
};
export type TurnResult = { text: string; usage?: unknown };
export type Execute = (spec: TurnSpec) => Promise<TurnResult>;
export function permission(params: any, definitions: ToolDefinition[] = toolSpecs) {
  const title = String(params.toolCall?.title ?? '')
    .trim()
    .replace(/^(?:Run|Call|Use|调用|执行)\s+/i, '');
  const name = title.replace(/^(?:mcp__workbench__|mcp_workbench_|workbench[./:]\s*)/, '');
  const allow =
    definitions.some((t) => t.name === name) && !Object.hasOwn(params.toolCall?.rawInput ?? {}, 'command');
  const option = params.options?.find((o: any) => o.kind === (allow ? 'allow_once' : 'reject_once'));
  return {
    outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' },
  };
}
export const execute: Execute = async (s) => {
  let dispatched = false,
    sessionOpened = false;
  const observed = {
    ...s,
    dispatch: () => {
      s.dispatch();
      dispatched = true;
    },
    session: (n: string, m?: string) => {
      s.session(n, m);
      sessionOpened = true;
    },
  };
  try {
    return await executeOnce(observed);
  } catch (error) {
    const e = error as Error & { confirmed?: boolean };
    if (
      s.provider !== 'google' ||
      s.native ||
      dispatched ||
      sessionOpened ||
      !e.confirmed ||
      !e.message.includes('Failed to start Antigravity conversation')
    )
      throw error;
    s.notice('session.open.retry', { reason: '执行器在模型派发前明确拒绝建会话，重新握手一次' });
    await delay(1600, undefined, { signal: s.signal });
    return executeOnce(observed);
  }
};
const executeOnce: Execute = async (s) => {
  const definitions = s.toolDefinitions ?? toolSpecs;
  const launch = resolveCli(s.provider);
  if (!launch) throw Error('EXECUTOR_MISSING ' + s.provider);
  const flags = s.provider === 'codex' ? ['app-server'] : await acpArgs(s.provider, launch);
  const rpc = new Rpc(openCli(launch, flags, s.cwd, { WORKBENCH_MANAGED_AGENT: '1' }));
  s.notice('provider.process.started', { pid: rpc.child.pid ?? null, provider: s.provider, account: s.account?.id ?? null });
  const trace = new NativeProcessEvents(s.notice);
  let native = '',
    turnId = '',
    text = '',
    usage: unknown,
    cancelTimer: NodeJS.Timeout | undefined;
  const acp = s.provider !== 'codex';
  let canCloseSession = false;
  let toolServer: Awaited<ReturnType<Broker['bind']>> | undefined;
  const abort = () => {
    s.notice('provider.cancel.requested', { scope: '当前原生回合', mechanism: acp ? 'session/cancel' : 'turn/interrupt' });
    if (!acp && native && turnId)
      void rpc.request('turn/interrupt', { threadId: native, turnId }, 2500).catch(() => {});
    else if (acp && native) rpc.send({ method: 'session/cancel', params: { sessionId: native } });
    if (!cancelTimer) cancelTimer = setTimeout(() => rpc.close(), 2500);
  };
  s.signal.addEventListener('abort', abort, { once: true });
  let deadline = setTimeout(() => rpc.close(), 150000), humanWaits = 0, modelSent = false;
  const humanWait = async <T>(perform: () => Promise<T>) => {
    humanWaits++;
    clearTimeout(deadline);
    const resume = rpc.holdRequests(['session/prompt', 'turn/start']);
    let onClose: (reason: string) => void = () => {};
    const closed = new Promise<never>((_resolve, reject) => {
      onClose = reason => reject(Object.assign(Error(reason), { confirmed: !modelSent }));
      rpc.once('closed', onClose);
      if (rpc.closed) onClose('执行器在等待期间关闭');
    });
    try { return await Promise.race([perform(), closed]); }
    finally { rpc.removeListener('closed', onClose); resume(); if (--humanWaits === 0 && !rpc.closed) deadline = setTimeout(() => rpc.close(), 150000); }
  };
  try {
    s.signal.throwIfAborted();
    if (!acp) {
      await rpc.request('initialize', {
        clientInfo: { name: 'agent_workbench', title: 'Agent Workbench', version: '0.1.0' },
        capabilities: { experimentalApi: true },
      });
      rpc.send({ method: 'initialized', params: {} });
      s.notice('provider.connection', { state: 'connected', protocol: 'Codex app-server v2', account: s.account?.id ?? null });
      if (
        s.workspacePermissionProfile &&
        !(await codexPermissions(rpc, s.cwd)).some(
          (p) => p.id === s.workspacePermissionProfile && p.allowed,
        )
      )
        throw Error('Codex 当前工作目录未允许所选权限配置');
      if (s.nativeMcpTools) toolServer = await s.broker.bind(s.tool, s.beforeTool ? (key, name, args) => humanWait(() => s.beforeTool!(key, name, args)) : undefined, s.toolDefinitions);
      const common = {
        config: {
          // The operator's external MCP server belongs to their own CLI, not a managed member.
          ['mcp_servers.' + configurationMcpName]: { command: process.execPath, enabled: false },
          ...(toolServer ? collaborationConfig(toolServer) : {}),
        },
        cwd: s.cwd,
        approvalPolicy: s.call?.permissionMode === 'ask' ? 'on-request' : 'never',
        ...(s.workspaceWrite || s.workspacePermissionProfile
          ? workspacePermissions(s.cwd, s.workspacePermissionProfile)
          : { sandbox: 'read-only' }),
        ...((s.baseModel ?? (s.call ? undefined : s.model)) ? { model: s.baseModel ?? s.model } : {}),
      };
      const account = await rpc.request('account/read', { refreshToken: false });
      s.accountIdentity?.({ type: account.account?.type ?? 'unknown', email: account.account?.email, authenticated: !!account.account });
      const version = (await cliText(launch, ['--version'])).match(/\d+\.\d+\.\d+/)?.[0] ?? 'unknown';
      s.notice('provider.identity', {
        provider: 'OpenAI',
        executor: 'Codex app-server',
        version,
        authSource: account.account?.type ?? 'unknown',
        protocol: 'app-server v2',
      });
      const start = () => rpc.request('thread/start', {
              ...common,
              ...(!s.nativeMcpTools ? { dynamicTools: definitions.map((t) => ({ ...t, type: 'function', deferLoading: false })) } : {}),
              developerInstructions:
                (s.workspaceWrite
                  ? 'Perform the assigned work in the authorized coding workspace and verify changes with native tools. '
                  : 'Use only the supplied workbench collaboration tools. ') +
                'All deliveries need workbench tool receipts. Explicit task inputs are provided in the turn manifest.',
            });
      let thread;
      try { thread = s.native ? await rpc.request('thread/resume', { threadId: s.native, ...common }) : s.forkFrom ? await rpc.request('thread/fork', { threadId: s.forkFrom, ...common }) : await start(); }
      catch (error) {
        if (!s.native || !s.resetUnusedNative || !/no rollout found for thread/i.test((error as Error).message)) throw error;
        s.resetUnusedNative(); thread = await start();
      }
      native = thread.thread.id;
      let chosen: Awaited<ReturnType<typeof codexTurnControls>>;
      try {
        if (
          s.workspaceRead &&
          (thread.sandbox?.type !== 'readOnly' || thread.sandbox?.networkAccess !== false)
        )
          throw Error('Codex 未确认当前工作目录的只读权限');
        if (s.workspaceWrite || s.workspacePermissionProfile)
          verifyWorkspacePolicy(s.cwd, thread, s.workspacePermissionProfile, s.workspaceWrite === true);
        chosen = await codexTurnControls(rpc, s.cwd, thread, s);
      } catch (error) {
        s.session(native, thread.model);
        throw error;
      }
      if (!s.baseline) s.notice('provider.call.baseline', chosen.baseline);
      s.session(native, chosen.model);
      if (s.nativeMcpTools) s.notice('provider.collaboration.bound', await verifyCollaboration(rpc, native, s.signal, definitions));
      s.notice('process.coverage', { protocol: 'Codex app-server v2', observable: ['回合', '公开输出', '原生命令/文件变更/工具通知（提供方上报时）'], limitations: ['内部上下文不可观测', '工作台不能保证拦截每个原生工具'], nativeApproval: s.call?.permissionMode === 'ask' ? '仅本次命令／限定工作区内的已知文件变更；拒绝扩权和持久授权' : '默认不授权额外权限' });
      const completed = new Promise<void>((ok, no) => {
        rpc.once('closed', (why) => no(Error(why)));
        rpc.on('notice', (method, p) => {
          if (p.threadId !== native) return;
          trace.codex(method, p);
          if (method === 'turn/started') {
            turnId = p.turn.id;
            s.accepted(turnId);
          }
          if (method === 'item/agentMessage/delta' && typeof p.delta === 'string') s.output?.(p.delta);
          if (method === 'item/completed' && p.item?.type === 'agentMessage')
            text += (text ? '\n' : '') + p.item.text;
          if (method === 'thread/tokenUsage/updated') usage = p.tokenUsage?.last;
          if (method === 'turn/completed') {
            if (p.turn.status === 'completed') ok();
            else no(Error(p.turn.error?.message ?? p.turn.status));
          }
        });
      });
      completed.catch(() => {});
      rpc.serverRequest = async (method, p) => {
        if (method === 'item/tool/call' && p.threadId === native) {
          turnId = p.turnId;
          s.accepted(turnId);
          if (s.beforeTool) await humanWait(() => s.beforeTool!(p.callId, p.tool, p.arguments));
          const r = s.tool(p.callId, p.tool, p.arguments);
          return {
            contentItems: [{ type: 'inputText', text: JSON.stringify(r) }],
            success: r.ok !== false,
          };
        }
        if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' };
        if (method.includes('requestApproval')) return humanWait(() => codexApproval(method, p, { native, turn: turnId, cwd: s.cwd, writable: !!s.workspaceWrite, scoped: !!(s.workspaceWrite || s.workspaceRead || s.workspacePermissionProfile), ask: s.call?.permissionMode === 'ask', paths: id => trace.paths(id), approve: s.approveNative, notice: body => s.notice('provider.permission', body) }));
        throw Error('UNSUPPORTED');
      };
      const modalities = s.attachments?.some((a) => a.mimeType !== 'text/plain')
        ? ((await codexModels(rpc)).find((m) => m.id === chosen.model)?.inputModalities ?? [])
        : [];
      const inputs = codexInputBlocks(s.attachments ?? [], modalities);
      s.signal.throwIfAborted();
      if (s.beforeDispatch) await humanWait(s.beforeDispatch);
      s.signal.throwIfAborted();
      if (rpc.closed) throw Object.assign(Error('执行器在检查点等待期间关闭，模型请求未派发'), { confirmed: true });
      s.dispatch();
      modelSent = true;
      const r = await rpc.request(
        'turn/start',
        codexTurnParams(
          native,
          s.prompt,
          chosen,
          s.cwd,
          !!s.workspaceWrite,
          s.outputSchema,
          inputs,
          s.workspacePermissionProfile,
        ),
        60000,
      );
      turnId = r.turn.id;
      s.notice('provider.call.applied', {
        provider: 'codex',
        model: chosen.model,
        effort: chosen.effort ?? null,
        skill: s.call?.skill?.kind ?? null,
        nativeSkill: chosen.nativeSkill?.name ?? null,
        sandbox: thread.sandbox?.type,
        permissionProfile: thread.activePermissionProfile?.id ?? null,
        serviceTier: chosen.serviceTier,
        receipt: 'turn/start',
        nativeTurn: turnId,
      });
      s.accepted(turnId);
      s.control?.('steer', (msg) =>
        rpc.request('turn/steer', {
          threadId: native,
          expectedTurnId: turnId,
          input: [{ type: 'text', text: msg, text_elements: [] }],
        }),
      );
      await completed;
      return { text, usage };
    }
    const init = await initializeAcp(rpc);
    s.notice('provider.connection', { state: 'connected', protocol: 'ACP ' + init.protocolVersion, account: s.account?.id ?? null });
    if (s.call?.toolTransport === 'http' && !init.agentCapabilities?.mcpCapabilities?.http)
      throw Error('执行器本次握手未声明 MCP HTTP');
    if (s.call?.toolTransport === 'sse' && !init.agentCapabilities?.mcpCapabilities?.sse)
      throw Error('执行器本次握手未声明 MCP SSE');
    if (
      s.additionalDirectories?.length &&
      !init.agentCapabilities?.sessionCapabilities?.additionalDirectories
    )
      throw Error('执行器本次握手未声明额外工作目录');
    canCloseSession = !!init.agentCapabilities?.sessionCapabilities?.close;
    toolServer = await s.broker.bind(s.tool, s.beforeTool ? (key, name, args) => humanWait(() => s.beforeTool!(key, name, args)) : undefined, s.toolDefinitions);
    s.notice('process.coverage', { protocol: 'ACP ' + init.protocolVersion, observable: ['公开回复', 'tool_call / tool_call_update（执行器上报时）', '原生审批请求（执行器提出时）'], limitations: ['执行器内部上下文未观测', '没有发起审批的内部动作不能逐项拦截', 'ACP 原生权限不等于工作台文件／网络硬隔离'], nativeApproval: s.call?.permissionMode === 'ask' ? '逐次确认，原生执行效果另看回执' : '按既有策略处理' });
    rpc.serverRequest = async (method, p) => {
      if (method === 'session/request_permission') {
        const automatic = permission(p, definitions);
        const optionId =
          automatic.outcome.outcome === 'selected' ? automatic.outcome.optionId : undefined;
        const allows =
          optionId && p.options?.some((x: any) => x.optionId === optionId && x.kind === 'allow_once');
        const answer =
          allows || s.call?.permissionMode !== 'ask' || !s.approveNative
            ? automatic
            : await humanWait(() => s.approveNative!(p));
        s.notice('provider.permission', { tool: p.toolCall?.title, decision: answer.outcome.outcome });
        return answer;
      }
      throw Error('UNSUPPORTED');
    };
    const params = {
      cwd: s.cwd,
      mcpServers: [
        s.call?.toolTransport === 'http'
          ? toolServer.http
          : s.call?.toolTransport === 'sse'
            ? toolServer.sse
            : toolServer.server,
      ],
      ...(s.additionalDirectories?.length ? { additionalDirectories: s.additionalDirectories } : {}),
    };
    const resume = resumeMethod(
      init.agentCapabilities,
      s.provider !== 'google' && s.provider !== 'gemini',
    );
    if (s.native && !resume) throw Error('UNSUPPORTED：该执行器未声明原生会话恢复能力');
    if (s.forkFrom && !init.agentCapabilities?.sessionCapabilities?.fork)
      throw Error('UNSUPPORTED：该执行器未声明原生会话分支');
    s.signal.throwIfAborted();
    const session = s.native
      ? await rpc.request(resume!, { ...params, sessionId: s.native }, 50000)
      : s.forkFrom
        ? await rpc.request('session/fork', { ...params, sessionId: s.forkFrom }, 50000)
        : await rpc.request('session/new', params, 50000);
    native = s.native ?? session.sessionId;
    s.accountIdentity?.({ type: 'ACP 会话已建立，原生身份未上报', authenticated: false, transportReady: typeof native === 'string' && !!native });
    if (typeof native !== 'string' || !native || (session.sessionId && session.sessionId !== native))
      throw Error('ACP 未返回预期的原生会话编号');
    let controls: Awaited<ReturnType<typeof acpTurnControls>>;
    try {
      controls = await acpTurnControls(rpc, s.provider, native, session, s);
    } catch (error) {
      s.session(native);
      throw error;
    }
    const { model } = controls;
    if (!s.baseline) s.notice('provider.call.baseline', controls.baseline);
    s.notice('provider.call.applied', {
      provider: s.provider,
      model: model.qualified,
      effort: controls.effort ?? null,
      skill: s.call?.skill?.kind ?? null,
      receipt: 'ACP session configuration',
      availableEfforts: controls.efforts,
      nativeOptions: controls.nativeOptions,
      availableModels: controls.available
        .filter((o) => !excludedModel(o.id) && !excludedModel(o.name))
        .map((o) => o.id),
    });
    const entry = executors[s.provider];
    const cliVersion = (await cliText(launch, ['--version'], 18000).catch(() => '')).match(
      /\d+\.\d+\.\d+(?:[-.][\w.]+)*/,
    )?.[0];
    s.notice('provider.identity', {
      provider:
        s.provider === 'google' || s.provider === 'gemini' ? 'Google' : (model.vendor ?? '未上报'),
      executor: entry.executor,
      executorPublisher: entry.publisher,
      version: cliVersion ?? 'unknown',
      serverVersion: init.agentInfo?.version ?? null,
      model: model.model,
      modelProvider:
        model.vendor ?? (s.provider === 'google' || s.provider === 'gemini' ? 'Google' : null),
      authSource: authDescription(s.provider),
      protocol: 'ACP ' + init.protocolVersion,
    });
    s.session(native, model.qualified);
    const requestId = rpc.serial + 1;
    turnId = 'acp:' + native + ':' + requestId;
    let seen = false;
    rpc.on('notice', (method, p) => {
      if (method !== 'session/update' || p.sessionId !== native) return;
      const u = p.update;
      trace.acp(u);
      if (
        !seen &&
        ['agent_message_chunk', 'tool_call', 'agent_thought_chunk', 'tool_call_update'].includes(
          u?.sessionUpdate,
        )
      ) {
        seen = true;
        s.accepted(turnId);
      }
      if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
        text += u.content.text;
        s.output?.(u.content.text);
      }
      if (u?.sessionUpdate === 'config_option_update')
        s.notice('provider.options.changed', { provider: s.provider, nativeOptions: nativeOptions(u) });
      if (u?.sessionUpdate === 'usage_update') usage = { used: u.used, size: u.size };
    });
    const blocks = acpInputBlocks(s.prompt, s.attachments ?? [], init.agentCapabilities);
    s.signal.throwIfAborted();
    if (s.beforeDispatch) await humanWait(s.beforeDispatch);
    s.signal.throwIfAborted();
    if (rpc.closed) throw Object.assign(Error('执行器在检查点等待期间关闭，模型请求未派发'), { confirmed: true });
    s.dispatch();
    modelSent = true;
    const end = await rpc.request('session/prompt', { sessionId: native, prompt: blocks }, 140000);
    s.accepted(turnId);
    if (end.stopReason !== 'end_turn')
      throw Object.assign(Error('ACP ' + end.stopReason), { confirmed: true });
    return { text, usage: end.usage ?? usage };
  } finally {
    clearTimeout(deadline);
    clearTimeout(cancelTimer);
    s.signal.removeEventListener('abort', abort);
    if (acp && native && canCloseSession && !rpc.closed) {
      try {
        await rpc.request('session/close', { sessionId: native }, 2500);
      } catch {
        s.notice('provider.close.unconfirmed', { session: native });
      }
    }
    toolServer?.release();
    const stopped = rpc.close();
    s.notice('provider.process.closed', { confirmed: stopped, scope: '本机受管进程', remoteSideEffects: '未自动撤销' });
    if (!stopped) throw Object.assign(Error('执行器停止未确认，需核对状态'), { stopUnknown: true });
  }
};
