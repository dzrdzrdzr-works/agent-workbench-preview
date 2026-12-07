import { mkdtempSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolveCli, openCli, safeError } from './process.ts';
import { Rpc } from './rpc.ts';
import { initializeAcp, acpArgs } from './acp.ts';
import { withAccount, type AccountContext } from './account-context.ts';
export type NativeIdentity = { type: string; email?: string; authenticated: boolean; transportReady?: boolean };
export type AccountCheck = { identity?: NativeIdentity; reason?: string };
export async function checkAccount(account: AccountContext): Promise<AccountCheck> {
  return withAccount({ ...account, purpose: '核验账号（无模型提示）' }, async () => {
    const launch = resolveCli(account.provider);
    if (!launch) return { reason: '未找到原版执行器' };
    const cwd = mkdtempSync(join(tmpdir(), 'aw-account-check-'));
    let rpc: Rpc | undefined, result: AccountCheck = {};
    try {
      rpc = new Rpc(openCli(launch, account.provider === 'codex' ? ['app-server'] : await acpArgs(account.provider, launch), cwd));
      if (account.provider === 'codex') {
        await rpc.request('initialize', { clientInfo: { name: 'agent_workbench', version: '0.7.0' } });
        rpc.send({ method: 'initialized', params: {} });
        const value = await rpc.request('account/read', { refreshToken: false });
        result = value.account ? { identity: { type: value.account.type ?? 'unknown', email: value.account.email, authenticated: true } } : { reason: '需要在该账号环境中登录原版 CLI' };
      } else {
        const init = await initializeAcp(rpc);
        const session = await rpc.request('session/new', { cwd, mcpServers: [] }, 40000);
        if (!session?.sessionId) result = { reason: '执行器未确认账号环境可建立会话' };
        else {
          if (init.agentCapabilities?.sessionCapabilities?.close) await rpc.request('session/close', { sessionId: session.sessionId }, 2500);
          result = { identity: { type: 'ACP 会话已建立，原生身份未上报', authenticated: false, transportReady: true } };
        }
      }
    } catch (error) { result = { reason: safeError(error) }; }
    finally {
      if (rpc && !rpc.close()) result = { reason: '核验进程停止未确认，请先核对本机执行器状态' };
      try { rmdirSync(cwd); } catch { /* Native metadata can retain a directory. */ }
    }
    return result;
  });
}
