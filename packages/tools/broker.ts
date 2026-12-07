import { createServer, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { safeError } from '../adapters/process.ts';
import { toolSpecs, type ToolDefinition } from '../contracts/tools.ts';
export type ToolCall = (id: string, name: string, args: Record<string, any>) => Record<string, any>;
type BeforeTool = (id: string, name: string, args: Record<string, any>) => Promise<void>;
async function protocol(message: Record<string, any>, call: ToolCall, transport: 'http' | 'sse', before?: BeforeTool, definitions: ToolDefinition[] = toolSpecs) {
  const { id, method, params } = message;
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'initialize') {
    const versions = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
    return reply({
      protocolVersion: versions.includes(params?.protocolVersion)
        ? params.protocolVersion
        : transport === 'sse'
          ? versions[0]
          : versions.at(-1),
      capabilities: { tools: {} },
      serverInfo: { name: 'agent-workbench', version: '0.4.0' },
    });
  }
  if (method === 'ping') return reply({});
  if (method === 'tools/list') return reply({ tools: definitions });
  if (method === 'tools/call' && (typeof id === 'number' || typeof id === 'string')) {
    const key = transport + ':' + JSON.stringify(id);
    await before?.(key, params?.name, params?.arguments ?? {});
    const value = call(key, params?.name, params?.arguments ?? {});
    return reply({
      content: [{ type: 'text', text: JSON.stringify(value) }],
      isError: value.ok === false,
    });
  }
  return { jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message: 'Method not available' } };
}
export class Broker {
  entries = new Map<string, ToolCall>();
  private beforeTools = new Map<string, BeforeTool>();
  private definitions = new Map<string, ToolDefinition[]>();
  private streams = new Map<string, { key: string; stream: ServerResponse }>();
  server: Server;
  origin = '';
  ready: Promise<void>;
  constructor() {
    this.server = createServer(async (req, res) => {
      const respond = (status: number, value: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      const key = (req.headers.authorization ?? '').replace(/^Bearer /, ''),
        handler = this.entries.get(key);
      if (!handler || req.headers.origin || req.headers.host !== new URL(this.origin).host) {
        respond(403, { ok: false, code: 'DENIED' });
        return;
      }
      const url = new URL(req.url ?? '/', this.origin);
      if (req.method === 'GET' && url.pathname === '/sse') {
        if (
          this.streams.size >= 24 ||
          [...this.streams.values()].filter((x) => x.key === key).length >= 2
        ) {
          respond(429, { ok: false, code: 'STREAM_LIMIT' });
          return;
        }
        const id = randomBytes(16).toString('hex');
        this.streams.set(id, { key, stream: res });
        res.on('close', () => this.streams.delete(id));
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
        });
        res.write('event: endpoint\ndata: /sse/message?sessionId=' + id + '\n\n');
        return;
      }
      if (req.method !== 'POST' || !['/tool', '/mcp', '/sse/message'].includes(url.pathname)) {
        respond(405, { ok: false, code: 'METHOD' });
        return;
      }
      const sse =
        url.pathname === '/sse/message'
          ? this.streams.get(url.searchParams.get('sessionId') ?? '')
          : undefined;
      if (url.pathname === '/sse/message' && (!sse || sse.key !== key || sse.stream.destroyed)) {
        respond(403, { ok: false, code: 'DENIED' });
        return;
      }
      try {
        const data = [];
        let count = 0;
        for await (const part of req) {
          count += part.length;
          if (count > 131072) {
            respond(413, { ok: false });
            return;
          }
          data.push(part);
        }
        if (!this.entries.has(key)) {
          respond(403, { ok: false, code: 'RELEASED' });
          return;
        }
        const message = JSON.parse(Buffer.concat(data).toString());
        if (url.pathname === '/tool') {
          const { id, name, args } = message;
          await this.beforeTools.get(key)?.(id, name, args);
          if (!this.entries.has(key)) { respond(403, { ok: false, code: 'RELEASED' }); return; }
          respond(200, handler(id, name, args));
          return;
        }
        const result = await protocol(message, (id, name, args) => {
          if (!this.entries.has(key)) throw Error('RELEASED');
          return handler(id, name, args);
        }, sse ? 'sse' : 'http', this.beforeTools.get(key), this.definitions.get(key));
        if (sse && result && !sse.stream.destroyed)
          sse.stream.write('event: message\ndata: ' + JSON.stringify(result) + '\n\n');
        if (sse || result === null) {
          res.writeHead(202);
          res.end();
        } else respond(200, result);
      } catch (err) {
        respond(400, { ok: false, message: safeError(err) });
      }
    });
    this.ready = new Promise((ok, fail) => {
      this.server.once('error', fail);
      this.server.listen(0, '127.0.0.1', () => {
        this.origin = 'http://127.0.0.1:' + (this.server.address() as AddressInfo).port;
        ok();
      });
    });
  }
  async bind(call: ToolCall, before?: BeforeTool, definitions?: ToolDefinition[]) {
    await this.ready;
    const key = randomBytes(32).toString('hex');
    this.entries.set(key, call);
    if (before) this.beforeTools.set(key, before);
    if (definitions) this.definitions.set(key, definitions);
    const path = process.env.WORKBENCH_BRIDGE ?? resolve('dist/bridge.cjs');
    const vars: Record<string, string> = {
      WORKBENCH_BROKER: this.origin + '/tool',
      WORKBENCH_CAPABILITY: key,
    };
    if (definitions) vars.WORKBENCH_TOOL_DEFINITIONS = JSON.stringify(definitions);
    if (process.versions.electron) vars.ELECTRON_RUN_AS_NODE = '1';
    const headers = [{ name: 'Authorization', value: 'Bearer ' + key }];
    return {
      server: {
        name: 'workbench',
        command: process.execPath,
        args: [path],
        env: Object.entries(vars).map(([name, value]) => ({ name, value })),
      },
      http: { type: 'http', name: 'workbench', url: this.origin + '/mcp', headers },
      sse: { type: 'sse', name: 'workbench', url: this.origin + '/sse', headers },
      release: () => {
        this.entries.delete(key);
        this.beforeTools.delete(key);
        this.definitions.delete(key);
        for (const [id, value] of this.streams)
          if (value.key === key) {
            this.streams.delete(id);
            value.stream.end();
          }
      },
    };
  }
  async close() {
    this.entries.clear();
    this.beforeTools.clear();
    this.definitions.clear();
    for (const stream of this.streams.values()) stream.stream.end();
    this.streams.clear();
    await this.ready;
    this.server.closeAllConnections();
    await new Promise<void>((ok) => this.server.close(() => ok()));
  }
}
