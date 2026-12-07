import Fastify from 'fastify';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { Store, Fault, requireThat, type Row } from '../../packages/storage/store.ts';
import { probe, probeMany } from '../../packages/adapters/probe.ts';
import { isProvider, providerIds } from '../../packages/contracts/executors.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { finishBackup } from '../../packages/storage/backup.ts';
import { loadLocations } from '../../packages/adapters/settings.ts';
import { nativeSessions } from '../../packages/adapters/native.ts';
import { ensureGuidedTeam } from '../../packages/domain/guided-team.ts';
import { readCatalog } from '../../packages/adapters/call-options.ts';
import { OptionSessions } from '../../packages/adapters/acp-catalog.ts';
import { settings } from '../../packages/domain/call-settings.ts';
import { resolveCli } from '../../packages/adapters/process.ts';
import { excludedModel } from '../../packages/contracts/executors.ts';
import type { CallCatalog } from '../../packages/contracts/calls.ts';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { browseFolders, projectRoots } from '../../packages/domain/projects.ts';
import { processView } from '../../packages/orchestrator/process-view.ts';
import { withAccount } from '../../packages/adapters/account-context.ts';
import { accountHandoffPreview } from '../../packages/orchestrator/account-switch.ts';
import { isolatedProviders } from '../../packages/orchestrator/accounts.ts';
import { SshMonitor } from '../../packages/adapters/ssh-status.ts';
import { agentConnections, executorTools } from '../../packages/orchestrator/connections.ts';
import { currentNativeConnections } from '../../packages/adapters/live-connections.ts';
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};
const matches = (a: string, b: string) =>
  a.length === b.length &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
export async function startService(options: { dir: string; web: string; port?: number; desktopToken?: string }) {
  const store = new Store(options.dir);
  loadLocations(store);
  ensureGuidedTeam(store);
  const engine = new Workbench(store);
  const catalogStop = new AbortController();
  const optionSessions = new OptionSessions();
  const ssh = new SshMonitor();
  const catalogs = new Map<string, { at: number; value: Promise<CallCatalog> }>();
  const capabilities = new Map<string, { at: number; value: ReturnType<typeof probe> }>();
  let discoveredTools: { checked: number; installed: Set<string> } | undefined;
  const app = Fastify({ logger: false, bodyLimit: 3 * 1024 * 1024 });
  const token = randomBytes(32).toString('hex');
  const bootstrap = randomBytes(32).toString('hex');
  let consumed = false;
  let origin = '';
  app.addHook('onRequest', async (req, reply) => {
    const host = req.headers.host;
    if (
      !origin ||
      host !== new URL(origin).host ||
      (req.headers.origin && req.headers.origin !== origin)
    )
      return reply.code(403).send({ code: 'ORIGIN_DENIED', message: '仅限本地工作台' });
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Cache-Control', 'no-store');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    );
    if (req.url.startsWith('/api/') && req.url !== '/api/unlock') {
      const authorization = req.headers.authorization;
      if (authorization !== undefined) {
        if (
          options.desktopToken && req.headers.origin === undefined &&
          matches(authorization, 'Bearer ' + options.desktopToken)
        ) return;
        return reply.code(401).send({ code: 'LOCAL_API', message: '桌面 API 凭证无效，请重新读取本机连接信息' });
      }
      const cookie =
        req.headers.cookie
          ?.split(';')
          .map((s) => s.trim())
          .find((s) => s.startsWith('workbench='))
          ?.slice(10) ?? '';
      if (!matches(cookie, token))
        return reply.code(401).send({ code: 'LOCAL_SESSION', message: '请从本地启动器重新打开工作台' });
    }
  });
  app.setErrorHandler((err, req, reply) => {
    const fault = err instanceof Fault;
    const code = fault ? err.code : 'REQUEST_ERROR';
    reply
      .code(code === 'NOT_FOUND' ? 404 : code === 'STALE_VERSION' ? 409 : 400)
      .send({ code, message: fault ? err.message : '请求失败，请检查输入或查看本地诊断' });
  });
  app.post('/api/unlock', async (req, reply) => {
    const key = (req.body as Row)?.key;
    requireThat(
      !consumed && typeof key === 'string' && matches(key, bootstrap),
      'LOCAL_SESSION',
      '启动凭证已过期',
    );
    consumed = true;
    reply.header('Set-Cookie', 'workbench=' + token + '; Path=/; HttpOnly; SameSite=Strict');
    return { ready: true };
  });
  app.get('/api/status', () => ({
    ready: true,
    apiVersion: 1,
    pid: process.pid,
    revision: store.revision(),
  }));
  let stateCache:
    | { sequence: number; revision: number; state: ReturnType<Workbench['state']> }
    | undefined;
  app.get('/api/state', () => {
    const sequence = Number(store.need('SELECT max(seq) AS n FROM events').n),
      revision = store.revision();
    if (!stateCache || stateCache.sequence !== sequence || stateCache.revision !== revision)
      stateCache = { sequence, revision, state: engine.state() };
    return stateCache.state;
  });
  app.get('/api/projects/:id', (req) => engine.projects.inspect((req.params as Row).id));
  app.get('/api/configuration', () => ({
    ...engine.configuration.options(),
    mcp: {
      command: process.execPath,
      args: [join(dirname(resolve(options.web)), 'configuration-mcp.cjs')],
      env: {
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        ...(process.env.WORKBENCH_SHELL_DATA ? { WORKBENCH_SHELL_DATA: process.env.WORKBENCH_SHELL_DATA } : {}),
      },
    },
  }));
  app.get('/api/configuration/requests', () => engine.configuration.requests());
  app.post('/api/configuration/mcp', (req, reply) => {
    if (!req.headers.authorization) return reply.code(401).send({ code: 'LOCAL_API', message: '请用同一 Windows 用户启动本机 MCP 工具' });
    const data = req.body as Row;
    requireThat(typeof data?.name === 'string' && typeof data?.key === 'string' && data.key.length > 0 && data.key.length <= 180,
      'INVALID', 'MCP 工具名称或调用编号无效');
    return engine.configuration.call(data.name, data.args ?? {}, 'configuration-mcp:' + data.key, undefined, data.allowStart === true);
  });
  app.get('/api/accounts', () => ({ items: engine.accounts.list(), isolatedProviders }));
  app.post('/api/chats/list', async req => {
    const data = req.body as Row; requireThat(isProvider(data?.provider), 'INVALID', '未知执行器');
    const context = engine.accounts.runtime(data.provider, data.accountProfile);
    const workspace = data.project ? engine.projects.bind(data.project).directory : undefined;
    requireThat(data.cursor === undefined || typeof data.cursor === 'string' && data.cursor.length <= 2000, 'INVALID_CURSOR', '会话游标无效');
    const result = await engine.chatHistory.list(context, workspace, data.cursor);
    return { ...result, items: result.items.map(chat => ({ ...chat, bound: store.one("SELECT r.id,r.name,r.root,r.generation FROM sessions ss JOIN runs r ON r.id=ss.run WHERE ss.active=1 AND ss.provider=? AND (ss.native=? OR json_extract(r.spec,'$.resumeFrom')=?) LIMIT 1", chat.provider, chat.native, chat.native) ?? null })) };
  });
  app.post('/api/chats/preview', async req => {
    const data = req.body as Row;
    const chat = data.run ? store.need('SELECT spec FROM runs WHERE id=?', data.run) : undefined;
    const source = chat ? JSON.parse(chat.spec).sourceChat : undefined;
    const handle = source ? engine.chatHistory.sourceHandle(source) : data.handle;
    const selected = engine.chatHistory.get(handle);
    return engine.chatHistory.preview(engine.accounts.runtime(selected.provider, selected.accountProfile), handle);
  });
  app.post('/api/accounts/check', async req => {
    const data = req.body as Row; requireThat(isProvider(data?.provider), 'INVALID', '未知执行器');
    const account = engine.accounts.runtime(data.provider, data.account);
    await optionSessions.invalidateAccount(account.id);
    return engine.accounts.check(data.provider, account.id);
  });
  app.post('/api/accounts/login-guide', req => {
    const data = req.body as Row; requireThat(isProvider(data?.provider), 'INVALID', '未知执行器');
    return engine.accounts.loginGuide(data.provider, data.account);
  });
  app.post('/api/account-handoff-preview', req => { const data = req.body as Row; return accountHandoffPreview(engine, data.id, data); });
  app.get('/api/connections', async () => {
    const owned = agentConnections(engine), live = currentNativeConnections();
    const agents = [...live.map(item => ({ ...owned.find(job => item.run && job.run === item.run), ...item })), ...owned.filter(item => !live.some(connection => connection.run === item.run))];
    if (!discoveredTools || Date.now() - discoveredTools.checked > 30000) discoveredTools = { checked: Date.now(), installed: new Set(providerIds.filter(provider => !!resolveCli(provider))) };
    return { agents, tools: executorTools(engine, agents, discoveredTools.installed), toolsChecked: new Date(discoveredTools.checked).toISOString(), ssh: await ssh.snapshot(), observed: new Date().toISOString() };
  });
  app.get('/api/process/:id', (req) => {
    const value = (req.query as Row).at;
    requireThat(value === undefined || (/^\d+$/.test(value) && Number.isSafeInteger(Number(value))), 'INVALID_CURSOR', '历史游标无效');
    return processView(engine, (req.params as Row).id, value === undefined ? undefined : Number(value));
  });
  app.get('/api/directories', (req) => {
    const q = req.query as Row;
    const scope = q.project
      ? engine.projects.bind({ projectId: q.project, worktree: q.worktree }).worktree
      : undefined;
    return { ...browseFolders(q.directory, scope), roots: scope ? [scope] : projectRoots() };
  });
  app.post('/api/native-sessions', (req) => {
    const data = req.body as Row;
    return nativeSessions(
      data?.provider,
      data?.project ? engine.projects.bind(data.project).directory : undefined,
    );
  });
  app.get('/api/executors/:provider', (req) => {
    const { provider } = req.params as Row;
    requireThat(isProvider(provider), 'INVALID', '未知执行器');
    const refresh = (req.query as Row)?.refresh === '1',
      lookup = JSON.stringify([provider, resolveCli(provider)]),
      prev = capabilities.get(lookup);
    if (prev && !refresh && Date.now() - prev.at < 30000) return prev.value;
    if (capabilities.size >= 32) capabilities.delete(capabilities.keys().next().value!);
    const value = probe(provider);
    capabilities.set(lookup, { at: Date.now(), value });
    return value;
  });
  app.post('/api/call-options', async (req) => {
    const data = req.body as Row;
    requireThat(isProvider(data?.provider), 'INVALID', '未知执行器');
    const provider = data.provider;
    const account = engine.accounts.runtime(provider, data.accountProfile);
    return withAccount({ ...account, purpose: '读取原生调用设置（无模型提示）' }, async () => {
    let workspace: string | undefined;
    if (data.workspace) {
      requireThat(
        typeof data.workspace === 'string' &&
          isAbsolute(data.workspace) &&
          statSync(data.workspace, { throwIfNoEntry: false })?.isDirectory(),
        'INVALID_PATH',
        '技能目录需要已存在的项目绝对路径',
      );
      workspace = realpathSync.native(data.workspace);
    }
    if (
      provider !== 'codex' &&
      (data.openOptionSession === true || typeof data.optionSession === 'string')
    ) {
      const update =
        data.model || data.native
          ? settings(
              {
                ...(data.model ? { model: data.model } : {}),
                ...(data.native ? { native: data.native } : {}),
              },
              provider,
            )
          : undefined;
      const { catalog, created } = await optionSessions.inspect(
        provider,
        workspace,
        data.openOptionSession === true,
        data.optionSession,
        update,
      );
      if (closing) return catalog;
      if (created)
        store.tx(() => {
          store.event(
            'catalog.refreshed',
            {},
            { provider, modelCount: catalog.models.length, newNativeSessions: 1, modelPrompts: 0 },
          );
        });
      return catalog;
    }
    if (provider !== 'codex' && provider !== 'google') {
      const found = store.one(
        "SELECT e.body,e.observed FROM events e JOIN sessions ss ON ss.id=e.session LEFT JOIN session_accounts sa ON sa.session=ss.id WHERE e.type='provider.call.applied' AND ss.provider=? AND (? IS NULL OR ss.cwd=?) AND coalesce(sa.account,'default:'||ss.provider)=? ORDER BY e.seq DESC LIMIT 1",
        provider,
        workspace ?? null,
        workspace ?? null,
        account.id,
      );
      const item = found ? JSON.parse(found.body) : {};
      const ids = [
        ...new Set<string>(
          [...(item.availableModels ?? []), item.model].filter(
            (x: unknown) => typeof x === 'string' && x && !excludedModel(x),
          ),
        ),
      ];
      return {
        models: ids.map((id) => ({
          id,
          name: id,
          efforts: id === item.model ? (item.availableEfforts ?? []) : [],
          effortsKnown: id === item.model,
        })),
        skills: [],
        nativeOptions: item.nativeOptions ?? [],
        currentModel: typeof item.model === 'string' ? item.model : undefined,
        checked: found?.observed,
        source: '本工作区最近一次原生会话',
        warning: ids.length ? undefined : '尚无账户目录，可填模型 ID；执行时按原生协议核验',
      };
    }
    const key = JSON.stringify([provider, workspace, resolveCli(provider), account.id]),
      cached = catalogs.get(key);
    if (!data.refresh && cached && Date.now() - cached.at < 20000) return cached.value;
    if (catalogs.size >= 32) catalogs.delete(catalogs.keys().next().value!);
    const value = readCatalog(provider, workspace, catalogStop.signal);
    catalogs.set(key, { at: Date.now(), value });
    return value;
    });
  });
  app.post('/api/call-options/close', async (req) => {
    const h = (req.body as Row)?.optionSession;
    if (typeof h === 'string') await optionSessions.close(h);
    return { closed: true };
  });
  app.post('/api/preview', (req) => engine.preview(req.body as Row));
  app.get('/api/events', (req) => {
    const q = req.query as Row;
    return store.events(Number(q.after) || 0, q.root, Math.min(5000, Number(q.limit) || 1000));
  });
  const streams = new Set<() => void>();
  let closing = false;
  app.get('/api/stream', (req, reply) => {
    if (closing) return reply.code(503).send({ code: 'SERVICE_CLOSING' });
    let cursor = Number(req.headers['last-event-id'] ?? (req.query as Row).after ?? 0) || 0;
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    const push = () => {
      for (const e of store.events(cursor, undefined, 200)) {
        cursor = Number(e.seq);
        reply.raw.write('id: ' + cursor + '\ndata: ' + JSON.stringify(e) + '\n\n');
      }
    };
    reply.raw.write(': connected\n\n');
    push();
    const timer = setInterval(push, 600);
    const stop = () => {
      clearInterval(timer);
      streams.delete(stop);
      if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.end();
    };
    streams.add(stop);
    reply.raw.once('close', stop);
  });
  app.post('/api/diagnostics', async (req) => {
    const choice = (req.body as Row | undefined)?.provider;
    requireThat(choice === undefined || isProvider(choice), 'INVALID', '未知执行器');
    const checks = await probeMany(choice === undefined ? undefined : [choice]);
    if (closing) return checks;
    store.tx(() => {
      for (const p of checks)
        store.exec(
          'INSERT OR REPLACE INTO provider_checks VALUES(?,?,?)',
          p.provider,
          p.checked,
          JSON.stringify(p),
        );
      store.event('providers.checked', {}, { count: checks.length });
    });
    return checks;
  });
  const backups = new Map<string, Promise<void>>();
  app.post('/api/command', async (req) => {
    const body = req.body as Row;
    requireThat(body && typeof body.action === 'string', 'INVALID', '需要操作与参数');
    const result = store.command(
      String(req.headers['idempotency-key'] ?? ''),
      body.expected,
      { action: body.action, data: body.data ?? {} },
      () => engine.command(body.action, body.data ?? {}),
    );
    if (body.action === 'provider_path' && isProvider(body.data?.provider)) {
      catalogs.clear();
      capabilities.clear();
      discoveredTools = undefined;
      await optionSessions.invalidate(body.data.provider);
    }
    if (body.action === 'backup') {
      const job = backups.get(result.id) ?? finishBackup(store, result.id);
      backups.set(result.id, job);
      try {
        await job;
      } finally {
        backups.delete(result.id);
      }
    }
    return result;
  });
  app.get('/api/artifact/:id', async (req, reply) =>
    reply.type('application/json; charset=utf-8').send(engine.artifact((req.params as Row).id)),
  );
  app.get('/*', async (req, reply) => {
    const part = (req.params as Row)['*'] || 'index.html';
    const base = resolve(options.web);
    const file = resolve(base, part);
    requireThat(file.startsWith(base + sep) && mime[extname(file)], 'NOT_FOUND', '页面不存在');
    const exists = await stat(file).catch(() => null);
    requireThat(exists?.isFile(), 'NOT_FOUND', '缺少构建产物，请先构建');
    return reply.type(mime[extname(file)]).send(await readFile(file));
  });
  origin = await app.listen({ host: '127.0.0.1', port: options.port ?? 0 });
  engine.start();
  return {
    origin,
    bootstrap,
    store,
    engine,
    app,
    async close() {
      closing = true;
      catalogStop.abort();
      await optionSessions.shutdown();
      for (const stop of streams) stop();
      await engine.close();
      app.server.closeAllConnections();
      await app.close();
      store.close();
    },
  };
}
export const dataPath = () =>
  process.env.WORKBENCH_DATA_DIR ??
  join(
    process.env.LOCALAPPDATA ??
      process.env.XDG_DATA_HOME ??
      join(process.env.HOME ?? '.', '.local', 'share'),
    'Agent Workbench',
    'workspace',
  );
