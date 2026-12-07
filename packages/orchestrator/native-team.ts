import type { Workbench } from './workbench.ts';
import type { ChatHistory } from '../adapters/chat-history.ts';
import { existingDirectory } from '../domain/projects.ts';
import { word } from '../domain/contract.ts';
import { requireThat, type Row } from '../storage/store.ts';
import { toolSpecs } from '../contracts/tools.ts';
import { join, relative, isAbsolute, sep } from 'node:path';
export function createNativeTeam(w: Workbench, history: ChatHistory, args: Row) {
  requireThat(args.confirmIdle === true, 'NATIVE_IDLE_REQUIRED', '请先在原工具中停稳所选聊天，并明确确认后接入');
  requireThat(Array.isArray(args.chats) && args.chats.length >= 1 && args.chats.length <= 32, 'INVALID_CHAT_SELECTION', '请选择一至三十二条聊天');
  const entries = args.chats.map((value: Row) => ({ config: value, source: history.get(value.handle) }));
  requireThat(new Set(entries.map((entry: Row) => entry.source.provider + ':' + entry.source.native)).size === entries.length, 'DUPLICATE_CHAT', '同一条原生聊天只能加入一次');
  for (const { source } of entries) {
    requireThat(!source.busy, 'NATIVE_CHAT_BUSY', '原执行器报告聊天仍在活动，请先停止并重新读取');
    w.accounts.get(source.provider, source.accountProfile);
    requireThat(!w.store.one("SELECT ss.id FROM sessions ss JOIN runs r ON r.id=ss.run WHERE ss.active=1 AND ss.provider=? AND (ss.native=? OR json_extract(r.spec,'$.resumeFrom')=?)", source.provider, source.native, source.native), 'NATIVE_CHAT_BOUND', '聊天已绑定到一个工作台成员，请先在原任务停稳并解除绑定');
    requireThat(source.cwd, 'NATIVE_CWD_REQUIRED', '原执行器未提供聊天目录，不能猜测恢复目录');
    const directory = existingDirectory(source.cwd), accountRelative = relative(join(w.store.dir, 'account-homes'), directory);
    requireThat(isAbsolute(accountRelative) || accountRelative === '..' || accountRelative.startsWith('..' + sep), 'PRIVATE_ACCOUNT_DIRECTORY', '聊天工作目录指向账号登录资料，请先在原工具切回实际项目目录');
  }
  const handles = entries.map((entry: Row) => entry.source.handle), leader = args.leader;
  requireThat(!leader || handles.includes(leader), 'INVALID_LEADER', '协调聊天不在所选列表');
  const ordered = leader ? [...entries.filter((entry: Row) => entry.source.handle === leader), ...entries.filter((entry: Row) => entry.source.handle !== leader)] : entries;
  const keys = new Map<string,string>(ordered.map((entry: Row, index: number) => [entry.source.handle, 'chat_' + (index + 1)]));
  const members = ordered.map(({ config, source }: Row) => {
    requireThat(Array.isArray(config.targets) && config.targets.every((handle: string) => handles.includes(handle) && handle !== source.handle), 'INVALID_CHAT_ROUTE', '请只配置所选聊天之间的发送目标');
    return { groups:config.groups,muted:config.muted,links:Object.fromEntries(config.targets.map((handle:string)=>[keys.get(handle),config.links?.[handle] ?? {}])),broadcast: config.broadcast === true, key: keys.get(source.handle), name: word(config.name || source.title.slice(0, 120), '聊天别名', 120), provider: source.provider, accountProfile: source.accountProfile, model: source.model, resumeFrom: source.native, nativeMcpTools: source.provider === 'codex', externalVisibleHistory: history.savedReference(source), sourceChat: { native: source.native, provider: source.provider, accountProfile: source.accountProfile, originalDirectory: source.cwd }, goal: word(config.goal || args.goal, '成员任务'), targets: [...new Set<string>(config.targets)].map(handle => keys.get(handle)), tools: toolSpecs.map(tool => tool.name), schema: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] } };
  });
  const created = w.create({ title: word(args.goal, '协作目标'), trigger: 'manual', strategy: leader ? 'coordinator' : 'parallel', checkpoints: args.checkpoints ?? [], members });
  for (const { source } of ordered) {
    const key = keys.get(source.handle);
    w.store.exec("UPDATE sessions SET cwd=? WHERE run IN (SELECT id FROM runs WHERE root=? AND json_extract(spec,'$.key')=?)", existingDirectory(source.cwd!), created.id, key!);
  }
  w.store.event('native.team.created', { root: created.id, run: created.id }, { chats: ordered.map(({ source }: Row) => ({ provider: source.provider, account: source.accountProfile, native: source.native })), communication: '显式收件人合同与本回合工具授权', modelPrompts: 0 });
  return created;
}
