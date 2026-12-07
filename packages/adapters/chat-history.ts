import { mkdtempSync, rmdirSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import type { Provider } from '../contracts/executors.ts';
import { requireThat } from '../storage/store.ts';
import { resolveCli, openCli } from './process.ts';
import { Rpc } from './rpc.ts';
import { acpArgs, initializeAcp } from './acp.ts';
import { withAccount, type AccountContext } from './account-context.ts';
import { redactProcessText } from '../contracts/process.ts';
import { processSecrets } from './process-events.ts';
type ChatMessage = { role: 'user' | 'assistant'; text: string };
export type ExistingChat = { handle: string; provider: Provider; accountProfile: string; native: string; title: string; cwd: string | null; updated: string | null; status: string; busy: boolean; model?: string; observed: number; preview?: { messages: ChatMessage[]; coverage: string } };
export async function nativeRead<T>(context: AccountContext, work: (rpc: Rpc, init: any) => Promise<T>): Promise<T> {
  return withAccount({ ...context, purpose: '只读已有聊天（无模型提示）' }, async () => {
    const cli = resolveCli(context.provider); requireThat(cli, 'EXECUTOR_MISSING', '未发现执行器');
    const args = context.provider === 'codex' ? ['app-server'] : await acpArgs(context.provider, cli);
    const directory = mkdtempSync(join(tmpdir(), 'aw-chat-read-')), rpc = new Rpc(openCli(cli, args, directory));
    let result: T | undefined, failure: unknown;
    try {
      let init;
      if (context.provider === 'codex') { init = await rpc.request('initialize', { clientInfo: { name: 'agent_workbench', version: '0.7.0' }, capabilities: { experimentalApi: true } }); rpc.send({ method: 'initialized', params: {} }); }
      else init = await initializeAcp(rpc);
      result = await work(rpc, init);
    } catch (error) { failure = error; }
    const stopped = rpc.close(); try { rmdirSync(directory); } catch { /* Native metadata may retain this temporary directory. */ }
    requireThat(stopped, 'NATIVE_READ_STOP_UNKNOWN', '读取进程停止未确认，请核对后再操作');
    if (failure) throw failure;
    return result!;
  });
}
export function publicChatMessages(thread: any, secrets = processSecrets()): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const turn of (Array.isArray(thread?.turns) ? thread.turns : []).slice(-8)) {
    for (const item of Array.isArray(turn.items) ? turn.items : []) {
      if (item.type === 'agentMessage' && typeof item.text === 'string') messages.push({ role: 'assistant', text: redactProcessText(item.text, secrets, 6000) });
      else if (item.type === 'userMessage') {
        const text = (Array.isArray(item.content) ? item.content : []).filter((part: any) => ['text','inputText'].includes(part.type) && typeof part.text === 'string').map((part: any) => part.text).join('\n');
        if (text) messages.push({ role: 'user', text: redactProcessText(text, secrets, 6000) });
      }
    }
  }
  return messages.slice(-16);
}
export class ChatHistory {
  private records = new Map<string, ExistingChat>();
  private directory: string;
  constructor(directory: string) { this.directory = join(directory, 'native-previews'); }
  savedReference(row: ExistingChat) {
    if (!row.preview) return null;
    const text = JSON.stringify({ provider: row.provider, accountProfile: row.accountProfile, native: row.native, ...row.preview });
    const digest = createHash('sha256').update(text).digest('hex'); mkdirSync(this.directory, { recursive: true });
    try { writeFileSync(join(this.directory, digest + '.json'), text, { flag: 'wx' }); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    return { digest, coverage: row.preview.coverage, count: row.preview.messages.length };
  }
  readSaved(reference: any, source: { provider: string; accountProfile: string; native: string }) {
    if (typeof reference?.digest !== 'string' || !/^[a-f0-9]{64}$/.test(reference.digest)) return null;
    try {
      const text = readFileSync(join(this.directory, reference.digest + '.json'), 'utf8');
      if (createHash('sha256').update(text).digest('hex') !== reference.digest) return null;
      const data = JSON.parse(text);
      return data.provider === source.provider && data.accountProfile === source.accountProfile && data.native === source.native ? { messages: data.messages, coverage: data.coverage } : null;
    } catch { return null; }
  }
  async list(context: AccountContext, workspace?: string, cursor?: string) {
    return nativeRead(context, async (rpc, init) => {
      let rows: any[], nextCursor: string | undefined;
      if (context.provider === 'codex') { const response = await rpc.request('thread/list', { limit: 50, archived: false, ...(workspace ? { cwd: workspace } : {}), ...(cursor ? { cursor } : {}) }); rows = response.data ?? []; nextCursor = response.nextCursor ?? undefined; }
      else {
        requireThat(init.agentCapabilities?.sessionCapabilities?.list, 'UNSUPPORTED', '此执行器没有声明只读会话列表接口');
        const response = await rpc.request('session/list', { ...(workspace ? { cwd: workspace } : {}), ...(cursor ? { cursor } : {}) }); rows = response.sessions ?? []; nextCursor = response.nextCursor ?? undefined;
      }
      const items = rows.slice(0, 50).filter(row => typeof (row.id ?? row.sessionId) === 'string').map(row => {
        const native = row.id ?? row.sessionId, status = typeof row.status === 'string' ? row.status : row.status?.type ?? 'unknown';
        const record: ExistingChat = { handle: randomUUID(), provider: context.provider, accountProfile: context.id, native, title: redactProcessText(String(row.name || row.title || row.preview || native), processSecrets(), 140), cwd: typeof row.cwd === 'string' ? row.cwd : null, updated: typeof row.updatedAt === 'number' ? new Date(row.updatedAt * 1000).toISOString() : typeof row.updatedAt === 'string' ? row.updatedAt : null, status: typeof status === 'string' ? status : 'unknown', busy: ['active','running','inProgress'].includes(status), model: typeof row.model === 'string' ? row.model : undefined, observed: Date.now() };
        this.records.set(record.handle, record); return record;
      });
      while (this.records.size > 1024) this.records.delete(this.records.keys().next().value!);
      return { items, nextCursor, source: context.provider === 'codex' ? 'thread/list' : 'session/list', modelPrompts: 0 };
    });
  }
  get(handle: string) {
    const row = this.records.get(handle);
    requireThat(row && Date.now() - row.observed < 10 * 60 * 1000, 'CHAT_SELECTION_EXPIRED', '会话列表已过期，请重新读取后选择');
    return row;
  }
  cached(provider: Provider, accountProfile: string, native: string) { return [...this.records.values()].filter(row => row.provider === provider && row.accountProfile === accountProfile && row.native === native && Date.now() - row.observed < 10 * 60 * 1000 && row.preview).at(-1)?.preview; }
  sourceHandle(source: { provider: Provider; accountProfile: string; native: string; originalDirectory?: string }) {
    const previous = [...this.records.values()].find(row => row.provider === source.provider && row.accountProfile === source.accountProfile && row.native === source.native && Date.now() - row.observed < 10 * 60 * 1000);
    if (previous) return previous.handle;
    const handle = randomUUID();
    this.records.set(handle, { handle, provider: source.provider, accountProfile: source.accountProfile, native: source.native, title: source.native, cwd: source.originalDirectory ?? null, updated: null, status: 'unknown', busy: false, observed: Date.now() });
    return handle;
  }
  async preview(context: AccountContext, handle: string) {
    const row = this.get(handle); requireThat(row.accountProfile === context.id && row.provider === context.provider, 'CHAT_ACCOUNT_MISMATCH', '这条聊天属于另一账号环境');
    if (context.provider !== 'codex') return { available: false, messages: [], coverage: '此执行器未提供经过核验的只读正文接口。列表可以接入，启动时由原版执行器恢复自己的历史。', modelPrompts: 0 };
    return nativeRead(context, async rpc => {
      const response = await rpc.request('thread/read', { threadId: row.native, includeTurns: true });
      const messages = publicChatMessages(response.thread);
      const coverage = '最近八个回合中的用户和公开回复；不包含隐藏推理、加密上下文或媒体内容。';
      row.preview = { messages, coverage };
      return { available: true, messages, coverage, modelPrompts: 0 };
    });
  }
}
