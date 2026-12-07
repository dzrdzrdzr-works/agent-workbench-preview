import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { PermissionOutcome } from '../tools/native-permissions.ts';
type Context = { native: string; turn: string; cwd: string; writable: boolean; scoped: boolean; ask: boolean; paths: (id: string) => string[]; approve?: (p: Record<string, any>) => Promise<PermissionOutcome>; notice?: (body: Record<string, unknown>) => void };
export async function codexApproval(method: string, params: any, ctx: Context): Promise<{ decision: 'accept' | 'decline' }> {
  const deny = (reason: string) => { ctx.notice?.({ nativeItem: params.itemId, decision: 'decline', reason }); return { decision: 'decline' as const }; };
  if (!ctx.ask || !ctx.approve || params.threadId !== ctx.native || params.turnId !== ctx.turn || typeof params.itemId !== 'string') return deny('审批模式、会话或回合不匹配');
  let title: string, paths: string[] = [];
  if (method === 'item/commandExecution/requestApproval') {
    if (!ctx.scoped || typeof params.command !== 'string' || !params.command.trim() || params.additionalPermissions || params.networkApprovalContext || (params.kind && params.kind !== 'command')) return deny('请求包含扩权或未支持的命令授权');
    if (typeof params.cwd !== 'string' || !sameDirectory(params.cwd, ctx.cwd)) return deny('工作目录不属于本次授权范围');
    if (Array.isArray(params.availableDecisions) && !params.availableDecisions.includes('accept')) return deny('执行器未提供仅本次接受选项');
    title = 'Codex 命令（仅本次，不扩大沙箱权限）：' + params.command;
    paths = [params.cwd];
  } else if (method === 'item/fileChange/requestApproval') {
    if (!ctx.writable || params.grantRoot) return deny('没有文件写入权限或请求扩大写入范围');
    paths = ctx.paths(params.itemId);
    if (!paths.length || !paths.every(path => within(ctx.cwd, path))) return deny('文件位置未知或超出授权工作区');
    title = 'Codex 文件变更（仅本次）：' + paths.join('、');
  } else return deny('未接入的原生审批类型');
  const result = await ctx.approve({
    toolCall: { title, toolCallId: params.itemId, locations: paths.map(path => ({ path })) },
    options: [{ optionId: 'accept', name: '允许本次', kind: 'allow_once' }, { optionId: 'decline', name: '拒绝本次', kind: 'reject_once' }],
  });
  if (result.outcome.outcome !== 'selected' || result.outcome.optionId !== 'accept') return deny('本次请求被拒绝或已过期');
  ctx.notice?.({ nativeItem: params.itemId, decision: 'accept', scope: '仅本次；工具执行效果另看回执' });
  return { decision: 'accept' };
}
function sameDirectory(a: string, b: string) { try { const first = realpathSync.native(a), second = realpathSync.native(b); return process.platform === 'win32' ? first.toLowerCase() === second.toLowerCase() : first === second; } catch { return false; } }
function within(root: string, path: string) {
  try {
    let candidate = resolve(root, path);
    while (!existsSync(candidate)) { const parent = dirname(candidate); if (parent === candidate) return false; candidate = parent; }
    const r = relative(realpathSync.native(root), realpathSync.native(candidate));
    return !isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep);
  } catch { return false; }
}
