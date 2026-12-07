import { setTimeout as delay } from 'node:timers/promises';
import type { Rpc } from './rpc.ts';
import type { Broker } from '../tools/broker.ts';
import { toolSpecs, type ToolDefinition } from '../contracts/tools.ts';
export const collaborationServer = 'agent_workbench';
export function collaborationConfig(bound: Awaited<ReturnType<Broker['bind']>>) {
  return { ['mcp_servers.' + collaborationServer]: { command: bound.server.command, args: bound.server.args, env: Object.fromEntries(bound.server.env.filter(value => ['WORKBENCH_BROKER','WORKBENCH_CAPABILITY','WORKBENCH_TOOL_DEFINITIONS','ELECTRON_RUN_AS_NODE'].includes(value.name)).map(value => [value.name, value.value])), enabled: true } };
}
export async function verifyCollaboration(rpc: Rpc, thread: string, signal: AbortSignal, definitions: ToolDefinition[] = toolSpecs) {
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    signal.throwIfAborted();
    const page = await rpc.request('mcpServerStatus/list', { threadId: thread, serverName: collaborationServer, detail: 'toolsAndAuthOnly', limit: 100 }, 10000);
    const server = page.data?.find((item: any) => item.name === collaborationServer);
    const names = Object.keys(server?.tools ?? {});
    if (definitions.every(tool => names.some(name => name === tool.name || name.endsWith('__' + tool.name)))) return { server: collaborationServer, toolCount: names.length, receipt: 'mcpServerStatus/list', modelPrompts: 0 };
    await delay(200, undefined, { signal });
  }
  throw Object.assign(Error('原会话未确认工作台协作工具连接，模型请求未派发'), { confirmed: true });
}
