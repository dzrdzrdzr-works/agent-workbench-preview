// Test-only protocol peer. No vendor service is contacted.
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { Rpc } from '../../packages/adapters/rpc.ts';

export function runPeer(provider) {
  const args = process.argv.slice(2);
  if (args.includes('--version')) {
    console.log('fixture 1.2.3');
    return;
  }
  const commands = {
    dsh: ['--profile', 'acp'],
    opencode: ['acp'],
    copilot: ['--acp', '--stdio'],
    qwen: ['--acp'],
    kimi: ['acp'],
  };
  if (args.join(' ') !== commands[provider].join(' ')) process.exit(2);
  const send = (value) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
  const record = (name) => appendFileSync(join(process.cwd(), 'protocol-events.log'), name + '\n');
  const fromValue = (s) => (provider === 'dsh' ? JSON.stringify(['deepseek', s]) : s);
  let selected = fromValue('model-a'),
    mcpServer;
  const native = 'native-' + provider;
  function state() {
    if (provider === 'copilot')
      return {
        models: {
          currentModelId: selected,
          availableModels: ['model-a', 'model-b'].map((id) => ({ modelId: id, name: id })),
        },
      };
    return {
      configOptions: [
        {
          id: 'model',
          category: 'model',
          type: 'select',
          currentValue: selected,
          options: [
            {
              group: 'models',
              name: 'models',
              options: ['model-a', 'model-b'].map((name) => ({ value: fromValue(name), name })),
            },
          ],
        },
      ],
    };
  }
  async function handle(method, p) {
    record(method);
    if (method === 'initialize')
      return {
        protocolVersion: 1,
        agentInfo: { name: provider, version: '1.2.3' },
        agentCapabilities: {
          loadSession: provider !== 'dsh',
          sessionCapabilities: {
            list: {},
            close: {},
            ...(provider !== 'copilot' ? { resume: {} } : {}),
          },
        },
      };
    if (method === 'session/list') return { sessions: [{ sessionId: native, cwd: process.cwd() }] };
    if (['session/new', 'session/load', 'session/resume'].includes(method)) {
      if (p.cwd !== process.cwd() || !p.mcpServers?.[0]?.command)
        throw Error('Invalid workspace or MCP definition');
      if (
        method !== 'session/new' &&
        (p.sessionId !== native ||
          method !== (provider === 'copilot' ? 'session/load' : 'session/resume'))
      )
        throw Error('Wrong native resume method or ID');
      mcpServer = p.mcpServers[0];
      return { sessionId: native, ...state() };
    }
    if (method === 'session/set_config_option' || method === 'session/set_model') {
      if (
        p.sessionId !== native ||
        method !== (provider === 'copilot' ? 'session/set_model' : 'session/set_config_option')
      )
        throw Error('Unexpected model selection method');
      selected = p.value ?? p.modelId;
      if (selected !== fromValue('model-b')) throw Error('Opaque selector was lost');
      return state();
    }
    if (method === 'session/prompt') {
      const env = { ...process.env, ...Object.fromEntries(mcpServer.env.map((v) => [v.name, v.value])) };
      const child = spawn(mcpServer.command, mcpServer.args, {
        env,
        stdio: 'pipe',
        windowsHide: true,
        detached: process.platform !== 'win32',
      });
      const mcp = new Rpc(child);
      try {
        await mcp.request('initialize', {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test', version: '1' },
        });
        mcp.send({ method: 'notifications/initialized' });
        const r = await mcp.request('tools/call', {
          name: 'workbench_submit_task',
          arguments: { value: { summary: 'protocol fixture' } },
        });
        if (r.isError || JSON.parse(r.content[0].text).ok !== true) throw Error('No tool receipt');
      } finally {
        mcp.close();
      }
      send({
        method: 'session/update',
        params: {
          sessionId: native,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'fixture output' },
          },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (method === 'session/close') return {};
    throw Error('Unsupported method');
  }
  createInterface({ input: process.stdin }).on('line', async (line) => {
    const r = JSON.parse(line);
    if (r.id === undefined || !r.method) return;
    try {
      send({ id: r.id, result: await handle(r.method, r.params ?? {}) });
    } catch (e) {
      send({ id: r.id, error: { code: -32602, message: e.message } });
    }
  });
}
