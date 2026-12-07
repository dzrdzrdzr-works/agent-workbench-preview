import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { toolSpecs } from '../contracts/tools.ts';
const endpoint = process.env.WORKBENCH_BROKER,
  token = process.env.WORKBENCH_CAPABILITY;
if (!endpoint || !token || new URL(endpoint).hostname !== '127.0.0.1') process.exit(1);
const instance = randomUUID();
const definitions = process.env.WORKBENCH_TOOL_DEFINITIONS ? JSON.parse(process.env.WORKBENCH_TOOL_DEFINITIONS) : toolSpecs;
const send = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + '\n');
createInterface({ input: process.stdin }).on('line', async (line) => {
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  if (req.id === undefined) return;
  try {
    let result;
    if (req.method === 'initialize')
      result = {
        protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(
          req.params?.protocolVersion,
        )
          ? req.params.protocolVersion
          : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'workbench', version: '0.1.0' },
      };
    else if (req.method === 'ping') result = {};
    else if (req.method === 'tools/list') result = { tools: definitions };
    else if (req.method === 'tools/call') {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify({
          id: instance + ':' + req.id,
          name: req.params.name,
          args: req.params.arguments,
        }),
      });
      const value = await res.json();
      result = {
        content: [{ type: 'text', text: JSON.stringify(value) }],
        isError: !res.ok || value.ok === false,
      };
    } else {
      send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'UNSUPPORTED' } });
      return;
    }
    send({ jsonrpc: '2.0', id: req.id, result });
  } catch {
    send({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32603, message: 'Local tool broker unavailable' },
    });
  }
});
