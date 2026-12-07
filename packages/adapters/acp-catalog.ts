import { mkdtempSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { CallCatalog, CallSettings } from '../contracts/calls.ts';
import type { Provider } from '../contracts/executors.ts';
import { Rpc } from './rpc.ts';
import { resolveCli, openCli } from './process.ts';
import {
  initializeAcp,
  acpArgs,
  publicAcpModels,
  selectAcpModel,
  selectChoices,
  sessionModels,
} from './acp.ts';
import { effortConfig } from './turn-controls.ts';
import { nativeOptions, setNativeOption } from './native-options.ts';
import { requireThat } from '../storage/store.ts';
import { currentAccount } from './account-context.ts';

type ConfigSession = {
  handle: string;
  provider: Provider;
  account: string;
  scope: string;
  cwd: string;
  temporary: boolean;
  rpc: Rpc;
  native?: string;
  defaultModel?: string;
  canClose: boolean;
  config: any;
  timer?: ReturnType<typeof setTimeout>;
  pending: Promise<unknown>;
};

// These connections only exchange ACP configuration. They never send session/prompt.
export class OptionSessions {
  private sessions = new Map<string, ConfigSession>();
  private opening = new Set<string>();
  private closing = false;
  private release(item: ConfigSession) {
    clearTimeout(item.timer);
    this.sessions.delete(item.handle);
    if (item.temporary)
      try {
        rmdirSync(item.cwd);
      } catch {
        /* The vendor may retain the directory in its session history. */
      }
  }
  private keep(item: ConfigSession) {
    if (this.closing || !this.sessions.has(item.handle)) return;
    clearTimeout(item.timer);
    item.timer = setTimeout(() => void this.close(item.handle), 120000);
    item.timer.unref();
  }
  private snapshot(item: ConfigSession): CallCatalog {
    const { current } = sessionModels(item.config),
      available = publicAcpModels(item.provider, item.config);
    const active =
      available.find((m) => m.id === current) ??
      (current && available.length ? this.matchRoute(item.provider, current, available) : undefined);
    const effort = effortConfig(item.config);
    return {
      source: '原生选项会话（0 次推理）',
      checked: new Date().toISOString(),
      optionSession: item.handle,
      currentModel: active?.id,
      models: available.map((m) => ({
        ...m,
        isDefault: m.id === item.defaultModel,
        effortsKnown: m.id === active?.id,
        efforts: m.id === active?.id ? selectChoices(effort?.options ?? []).map((o) => o.id) : [],
        defaultEffort: m.id === active?.id ? effort?.currentValue : undefined,
      })),
      skills: [],
      nativeOptions: nativeOptions(item.config),
    };
  }
  private matchRoute(provider: Provider, id: string, list: { id: string; name: string }[]) {
    if (provider !== 'dsh') return;
    try {
      const parts = JSON.parse(id);
      if (Array.isArray(parts)) return list.find((m) => m.id === parts.join('/'));
    } catch {
      /* The current model can also be a plain identifier. */
    }
  }
  async inspect(
    provider: Provider,
    workspace: string | undefined,
    open: boolean,
    handle?: string,
    update?: CallSettings,
  ) {
    requireThat(!this.closing, 'CLOSED', '工作台服务正在关闭');
    const scope = workspace ?? '';
    const account = currentAccount()?.id ?? 'default:' + provider;
    let item = handle ? this.sessions.get(handle) : undefined;
    if (handle)
      requireThat(
        item && item.scope === scope && item.provider === provider && item.account === account,
        'OPTIONS_EXPIRED',
        '选项会话已过期或目录有变，请重新读取',
      );
    if (!item && open) {
      item = [...this.sessions.values()].find((v) => v.scope === scope && v.provider === provider && v.account === account);
      requireThat(!item || item.native, 'OPTIONS_BUSY', '该目录的选项会话正在连接，请稍候');
    }
    let created = false;
    if (!item) {
      requireThat(open, 'OPTIONS_REQUIRED', '先读取原生选项');
      const key = JSON.stringify([provider, scope, account]);
      requireThat(!this.opening.has(key), 'OPTIONS_BUSY', '该目录的选项会话正在连接，请稍候');
      requireThat(
        this.sessions.size + this.opening.size < 6,
        'OPTIONS_BUSY',
        '已有六个选项会话，可以先关闭不再使用的会话',
      );
      const launch = resolveCli(provider);
      requireThat(launch, 'EXECUTOR_MISSING', '未找到执行器');
      let args: string[];
      this.opening.add(key);
      try {
        args = await acpArgs(provider, launch);
      } finally {
        this.opening.delete(key);
      }
      requireThat(!this.closing, 'CLOSED', '工作台服务正在关闭');
      const cwd = workspace ?? mkdtempSync(join(tmpdir(), 'aw-options-'));
      const rpc = new Rpc(openCli(launch, args, cwd));
      const fresh: ConfigSession = {
        handle: randomUUID(),
        provider,
        account,
        scope,
        cwd,
        temporary: !workspace,
        rpc,
        canClose: false,
        config: {},
        pending: Promise.resolve(),
      };
      this.sessions.set(fresh.handle, fresh);
      rpc.on('notice', (method, p) => {
        if (method !== 'session/update' || (fresh.native && p.sessionId !== fresh.native)) return;
        const u = p.update;
        if (u?.sessionUpdate === 'config_option_update' && Array.isArray(u.configOptions))
          fresh.config = { ...fresh.config, configOptions: u.configOptions };
        if (u?.sessionUpdate === 'current_mode_update' && fresh.config.modes)
          fresh.config = {
            ...fresh.config,
            modes: { ...fresh.config.modes, currentModeId: u.currentModeId },
          };
      });
      rpc.once('closed', () => this.release(fresh));
      try {
        const init = await initializeAcp(rpc);
        fresh.canClose = !!init.agentCapabilities?.sessionCapabilities?.close;
        const opened = await rpc.request('session/new', { cwd, mcpServers: [] }, 40000);
        requireThat(typeof opened?.sessionId === 'string', 'NO_NATIVE_SESSION', '执行器未返回会话 ID');
        fresh.native = opened.sessionId;
        fresh.config = { ...fresh.config, ...opened };
        fresh.defaultModel = this.snapshot(fresh).currentModel;
        created = true;
        item = fresh;
      } catch (err) {
        rpc.close();
        this.release(fresh);
        throw err;
      }
    }
    const live = item;
    this.keep(live);
    if (update) {
      const next = live.pending.then(async () => {
        if (update.model)
          await selectAcpModel(
            live.rpc,
            provider,
            live.native!,
            live.config,
            update.model,
            (response) => {
              live.config = { ...live.config, ...response };
            },
          );
        if (update.native)
          for (const [id, value] of Object.entries(update.native)) {
            if (value !== null)
              live.config = await setNativeOption(live.rpc, live.native!, live.config, id, value);
          }
      });
      live.pending = next.catch(() => {});
      await next;
    } else await live.pending;
    return { catalog: this.snapshot(live), created };
  }
  async close(handle: string) {
    const item = this.sessions.get(handle);
    if (!item) return;
    this.sessions.delete(handle);
    clearTimeout(item.timer);
    try {
      if (item.canClose && item.native && !item.rpc.closed)
        await item.rpc.request('session/close', { sessionId: item.native }, 2500);
    } catch {
      /* The process is still closed below. */
    } finally {
      item.rpc.close();
      this.release(item);
    }
  }
  async invalidate(provider: Provider) {
    await Promise.all(
      [...this.sessions.values()]
        .filter((v) => v.provider === provider)
        .map((v) => this.close(v.handle)),
    );
  }
  connections() {
    return [...this.sessions.values()].filter(item => !item.rpc.closed).map(item => ({ id: 'options:' + item.handle, provider: item.provider, accountId: item.account, name: '原生选项', connected: !!item.native, state: item.native ? 'connected' : 'connecting', protocol: 'ACP', purpose: '配置连接，未提交模型提示', managed: true }));
  }
  async invalidateAccount(account: string) { await Promise.all([...this.sessions.values()].filter(item => item.account === account).map(item => this.close(item.handle))); }
  async shutdown() {
    this.closing = true;
    await Promise.all([...this.sessions].map(([id]) => this.close(id)));
  }
}
