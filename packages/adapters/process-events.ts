import { redactProcessData, redactProcessText } from '../contracts/process.ts';
export function processSecrets() {
  const names = ['OPENAI_API_KEY', 'CODEX_API_KEY', 'GOOGLE_API_KEY', 'GEMINI_API_KEY', 'DEEPSEEK_API_KEY', 'GH_TOKEN', 'GITHUB_TOKEN', 'COPILOT_GITHUB_TOKEN', 'QWEN_API_KEY', 'DASHSCOPE_API_KEY', 'KIMI_API_KEY', 'KIMI_CODE_API_KEY', 'MOONSHOT_API_KEY', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'];
  return names.map(k => process.env[k]).filter((v): v is string => typeof v === 'string' && v.length >= 8);
}
type Emit = (type: string, body: Record<string, unknown>) => void;
export class NativeProcessEvents {
  private items = new Map<string, any>();
  private published = new Map<string, number>();
  private emit: Emit;
  private secrets: string[];
  constructor(emit: Emit, secrets = processSecrets()) { this.emit = emit; this.secrets = secrets; }
  private publish(id: string, update: any, source: string, terminal = false) {
    if (this.items.size >= 256 && !this.items.has(id)) {
      const oldest = this.items.keys().next().value;
      if (oldest) { this.items.delete(oldest); this.published.delete(oldest); }
    }
    if (['completed', 'failed'].includes(this.items.get(id)?.phase) && !terminal) return;
    const item = { ...this.items.get(id), ...update, id, source };
    this.items.set(id, item);
    if (!terminal && Date.now() - (this.published.get(id) ?? 0) < 500 && update.phase === 'updated') return;
    this.published.set(id, Date.now());
    const safe = redactProcessData(item, this.secrets);
    if (typeof item.output === 'string') safe.output = redactProcessText(item.output, this.secrets, 6000, !terminal);
    this.emit('process.native', safe);
  }
  paths(id: string): string[] {
    const changes = this.items.get(id)?.changes;
    return Array.isArray(changes) ? changes.flatMap((c: any) => [c.path, c.kind?.move_path].filter(p => typeof p === 'string')) : [];
  }
  codex(method: string, params: any) {
    const item = params.item;
    if (['item/started', 'item/completed'].includes(method) && typeof item?.id === 'string') {
      if (!['commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'webSearch', 'imageView', 'collabAgentToolCall'].includes(item.type)) return;
      const complete = method === 'item/completed';
      this.publish(item.id, {
        title: item.command ?? item.tool ?? item.type,
        category: item.type,
        phase: complete ? (/fail|declin|cancel/i.test(item.status ?? '') || typeof item.exitCode === 'number' && item.exitCode !== 0 ? 'failed' : 'completed') : 'started',
        status: item.status ?? null,
        command: item.command ?? null,
        input: item.arguments ?? null,
        locations: item.cwd ? [{ path: item.cwd }] : [],
        changes: item.changes ?? null,
        output: item.aggregatedOutput ?? item.result ?? this.items.get(item.id)?.output ?? null,
        exitCode: item.exitCode ?? null,
      }, method, complete);
    } else if (method === 'item/commandExecution/outputDelta' && typeof params.itemId === 'string' && typeof params.delta === 'string') {
      const prior = this.items.get(params.itemId)?.output ?? '';
      this.publish(params.itemId, { phase: 'updated', category: 'commandExecution', title: this.items.get(params.itemId)?.title ?? '原生命令输出', output: (prior + params.delta).slice(-16000) }, method);
    }
  }
  acp(update: any) {
    if (!['tool_call', 'tool_call_update'].includes(update?.sessionUpdate) || typeof update.toolCallId !== 'string') return;
    const status = update.status;
    const terminal = ['completed', 'failed', 'cancelled'].includes(status);
    const content = Array.isArray(update.content) ? update.content : [];
    const output = content.filter((c: any) => c.type === 'content' && c.content?.type === 'text').map((c: any) => c.content.text).join('\n');
    const patch: any = {
      phase: terminal ? (status === 'completed' ? 'completed' : 'failed') : status === 'pending' ? 'requested' : update.sessionUpdate === 'tool_call' ? 'started' : 'updated',
    };
    if (update.title !== undefined) patch.title = update.title;
    if (update.kind !== undefined) patch.category = update.kind;
    if (status !== undefined) patch.status = status;
    if (update.rawInput !== undefined) patch.input = update.rawInput;
    if (update.rawOutput !== undefined) patch.output = update.rawOutput;
    else if (output) patch.output = output;
    if (update.locations !== undefined) patch.locations = update.locations;
    if (content.some((c: any) => c.type === 'diff')) patch.changes = content.filter((c: any) => c.type === 'diff').map((c: any) => ({ path: c.path, oldText: c.oldText, newText: c.newText }));
    this.publish(update.toolCallId, patch, 'session/update.' + update.sessionUpdate, terminal);
  }
}
