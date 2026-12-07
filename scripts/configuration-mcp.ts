import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { readDesktopApi } from '../apps/runtime/desktop-api.ts';
import { configurationTools } from '../packages/contracts/configuration.ts';

if (process.env.WORKBENCH_MANAGED_AGENT === '1') {
  process.stderr.write('配置 MCP 供外部 Agent 连接。工作台托管回合使用自己的工具权限。\n');
  process.exit(1);
}
const allowStart = process.argv.includes('--allow-start');
const tools = configurationTools.filter(tool => allowStart || tool.name !== 'workbench_start_draft');
const instance = randomUUID();
const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const send = (value: unknown) => process.stdout.write(JSON.stringify(value) + '\n');

createInterface({ input: process.stdin }).on('line', async line => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  if (!request || (typeof request.id !== 'number' && typeof request.id !== 'string')) return;
  const reply = (result: unknown) => send({ jsonrpc: '2.0', id: request.id, result });
  if (request.method === 'initialize') {
    reply({ protocolVersion: versions.includes(request.params?.protocolVersion) ? request.params.protocolVersion : versions[0],
      capabilities: { tools: {} }, serverInfo: { name: 'agent-workbench-configuration', version: '1.0.0' } });
  } else if (request.method === 'ping') reply({});
  else if (request.method === 'tools/list') reply({ tools });
  else if (request.method === 'tools/call') {
    const modelReply = (value: unknown, isError: boolean) => reply({ content: [{ type: 'text', text: JSON.stringify(value) }], isError });
    const name = request.params?.name;
    if (!tools.some(tool => tool.name === name)) {
      modelReply({ code: 'TOOL_DENIED', message: '当前 MCP 会话未开放此工具' }, true);
      return;
    }
    try {
      const connection = readDesktopApi();
      const response = await fetch(connection.origin + '/api/configuration/mcp', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + connection.token },
        body: JSON.stringify({ name, args: request.params?.arguments ?? {}, key: instance + ':' + request.id, allowStart }),
      });
      const result = await response.json();
      modelReply(result, !response.ok || result.ok === false);
    } catch {
      modelReply({ code: 'WORKBENCH_UNREACHABLE', message: '请从本机启动器打开工作台，或核对其是否正在运行' }, true);
    }
  } else send({ jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Method not available' } });
});
