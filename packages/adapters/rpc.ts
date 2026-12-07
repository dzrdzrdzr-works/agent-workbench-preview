import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';
import { randomInt } from 'node:crypto';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { endTree, safeError } from './process.ts';
import { connectedNative, activityNative, endNative } from './live-connections.ts';

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; method: string; remaining: number; started: number };
export class Rpc extends EventEmitter {
  child: ChildProcessWithoutNullStreams;
  pending = new Map<number, Pending>();
  serial = randomInt(1000, 2 ** 30);
  private holds = new Map<string, number>();
  closed = false;
  serverRequest: (method: string, params: any) => Promise<unknown> = async () => {
    throw Error('UNSUPPORTED');
  };
  constructor(child: ChildProcessWithoutNullStreams) {
    super();
    this.child = child;
    child.stderr.on('data', () => {}); // Native logs can contain account or prompt data.
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (line.length > 16 * 1024 * 1024) {
        this.fail('protocol frame too large');
        this.close();
        return;
      }
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      activityNative(child);
      if (msg.method && msg.id !== undefined) {
        void this.serverRequest(msg.method, msg.params ?? {}).then(
          (result) => this.send({ id: msg.id, result }),
          (err) => this.send({ id: msg.id, error: { code: -32601, message: safeError(err) } }),
        );
      } else if (msg.method) {
        this.emit('notice', msg.method, msg.params ?? {});
      } else if (this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        clearTimeout(p.timer);
        this.pending.delete(msg.id);
        if (msg.error)
          p.reject(
            Object.assign(new Error(safeError(msg.error.message ?? 'Provider error')), {
              confirmed: true,
            }),
          );
        else { if (p.method === 'initialize') connectedNative(child, msg.result?.protocolVersion ? 'ACP ' + msg.result.protocolVersion : 'Codex app-server v2'); p.resolve(msg.result); }
      }
    });
    child.once('error', (e) => this.fail(safeError(e)));
    child.once('close', (code) => this.fail('执行器进程关闭 ' + code));
  }
  send(message: Record<string, unknown>) {
    if (!this.closed && this.child.stdin.writable)
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }
  request(method: string, params: unknown = {}, timeout = 30000): Promise<any> {
    if (this.closed) return Promise.reject(Error('执行器已关闭'));
    const n = ++this.serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(n);
        reject(Error('协议超时 ' + method));
      }, timeout);
      this.pending.set(n, { resolve, reject, timer, method, remaining: timeout, started: Date.now() });
      if ((this.holds.get(method) ?? 0) > 0) clearTimeout(timer);
      this.send({ id: n, method, params });
    });
  }
  holdRequests(methods: string[]) {
    for (const method of methods) {
      const before = this.holds.get(method) ?? 0;
      this.holds.set(method, before + 1);
      if (!before) for (const p of this.pending.values()) if (p.method === method) {
        clearTimeout(p.timer);
        p.remaining = Math.max(1, p.remaining - (Date.now() - p.started));
      }
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const method of methods) {
        const count = Math.max(0, (this.holds.get(method) ?? 1) - 1);
        this.holds.set(method, count);
        if (!count && !this.closed) for (const [key, p] of this.pending) if (p.method === method) {
          p.started = Date.now();
          p.timer = setTimeout(() => { this.pending.delete(key); p.reject(Error('协议超时 ' + method)); }, p.remaining);
        }
      }
    };
  }
  fail(message: string) {
    if (this.closed) return;
    this.closed = true;
    endNative(this.child, false);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(Error(message));
    }
    this.pending.clear();
    this.emit('closed', message);
  }
  close() {
    this.child.stdin.end();
    const stopped = endTree(this.child);
    endNative(this.child, stopped);
    this.fail(stopped ? '执行器已关闭' : '执行器停止未确认');
    return stopped;
  }
}
