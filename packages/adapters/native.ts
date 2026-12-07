import { resolveCli, openCli, type Provider } from './process.ts';
import { Rpc } from './rpc.ts';
import { requireThat } from '../storage/store.ts';
import { isProvider } from '../contracts/executors.ts';
import { acpArgs, initializeAcp } from './acp.ts';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export async function nativeSessions(provider: Provider, workspace?: string) {
  requireThat(isProvider(provider), 'INVALID', '未知执行器');
  const cli = resolveCli(provider);
  requireThat(cli, 'EXECUTOR_MISSING', '未发现执行器');
  const args = provider === 'codex' ? ['app-server'] : await acpArgs(provider, cli);
  const cwd = mkdtempSync(join(tmpdir(), 'aw-native-list-'));
  const rpc = new Rpc(openCli(cli, args, cwd));
  try {
    if (provider === 'codex') {
      await rpc.request('initialize', {
        clientInfo: { name: 'agent_workbench', version: '0.1.0' },
        capabilities: { experimentalApi: true },
      });
      rpc.send({ method: 'initialized', params: {} });
      const r = await rpc.request('thread/list', {
        limit: 50,
        archived: false,
        ...(workspace ? { cwd: workspace } : {}),
      });
      return r.data.map((v: any) => ({
        id: v.id,
        updated: v.updatedAt ? new Date(v.updatedAt * 1000).toISOString() : null,
        cwd: typeof v.cwd === 'string' ? v.cwd : null,
      }));
    }
    const init = await initializeAcp(rpc);
    requireThat(
      init.agentCapabilities?.sessionCapabilities?.list,
      'UNSUPPORTED',
      '此版本 ACP 未在握手中声明 session/list',
    );
    const r = await rpc.request('session/list', workspace ? { cwd: workspace } : {});
    return r.sessions.slice(0, 25).map((v: any) => ({
      id: v.sessionId,
      updated: v.updatedAt ?? null,
      cwd: typeof v.cwd === 'string' ? v.cwd : null,
    }));
  } finally {
    rpc.close();
    try {
      rmdirSync(cwd);
    } catch {
      /* Vendor-owned files may keep the isolated directory in use. */
    }
  }
}
