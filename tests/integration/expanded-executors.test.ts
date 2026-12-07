import { it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { executors, expandedIds } from '../../packages/contracts/executors.ts';
import { Store } from '../../packages/storage/store.ts';
import { setLocation } from '../../packages/adapters/settings.ts';
import { handshake } from '../../packages/adapters/handshake.ts';
import { resolveCli, launchFromPath } from '../../packages/adapters/process.ts';
import { execute } from '../../packages/adapters/execute.ts';
import { Broker } from '../../packages/tools/broker.ts';

for (const id of expandedIds)
  it(
    id + ' 结构化创建、指定模型、MCP 回执和按原生 ID 恢复',
    async () => {
      const spec = executors[id],
        base = mkdtempSync(join(tmpdir(), 'aw-vendor-contract-')),
        pkg = join(base, 'node_modules', spec.npm);
      mkdirSync(pkg, { recursive: true });
      const entry = join(pkg, 'entry.mjs'),
        bin = join(base, 'node_modules', '.bin');
      mkdirSync(bin);
      writeFileSync(
        join(pkg, 'package.json'),
        JSON.stringify({ name: spec.npm, bin: { [spec.command]: 'entry.mjs' } }),
      );
      writeFileSync(
        entry,
        'import {runPeer} from ' +
          JSON.stringify(pathToFileURL(resolve('tests/fixtures/expanded-acp.mjs')).href) +
          '; runPeer(' +
          JSON.stringify(id) +
          ');',
      );
      const shim = join(bin, spec.command + '.cmd');
      writeFileSync(shim, '@exit /b 99'); // The shim itself must never execute.
      const db = new Store(join(base, 'data')),
        broker = new Broker(),
        envKey = 'WORKBENCH_' + spec.command.toUpperCase() + '_PATH';
      const prev = process.env[envKey],
        oldBridge = process.env.WORKBENCH_BRIDGE;
      try {
        db.tx(() => setLocation(db, id, shim));
        process.env.WORKBENCH_BRIDGE = resolve('packages/tools/bridge.ts');
        const launch = resolveCli(id)!;
        expect(launch.file).toBe(process.execPath);
        expect(launch.args).toEqual([entry]);
        expect(launchFromPath(id, join(base, 'other.cmd'))).toBeUndefined();
        const caps = await handshake(id, launch);
        expect(caps.resume).toBe(id === 'copilot' ? 'session/load' : 'session/resume');
        const cwd = join(base, 'workspace');
        mkdirSync(cwd);
        const invocations: string[] = [],
          sessions: string[] = [];
        let receiptCount = 0;
        for (const native of [null, 'native-' + id]) {
          const result = await execute({
            provider: id,
            cwd,
            native,
            model: 'model-b',
            prompt: 'synthetic protocol input',
            signal: new AbortController().signal,
            broker,
            session: (n, m) => {
              sessions.push(n);
              expect(m).toBe(id === 'dsh' ? 'deepseek/model-b' : 'model-b');
            },
            dispatch: () => invocations.push('sent'),
            accepted: () => {},
            notice: () => {},
            tool: (_key, name, args) => {
              expect(name).toBe('workbench_submit_task');
              expect(args.value.summary).toBe('protocol fixture');
              receiptCount++;
              return { ok: true };
            },
          });
          expect(result.text).toBe('fixture output');
        }
        expect(sessions).toEqual(['native-' + id, 'native-' + id]);
        expect(invocations).toHaveLength(2);
        expect(receiptCount).toBe(2);
        const methods = readFileSync(join(cwd, 'protocol-events.log'), 'utf8').trim().split('\n');
        expect(methods.filter((m) => m === 'session/new')).toHaveLength(1);
        expect(methods).toContain(caps.resume);
        expect(methods.filter((m) => m === 'session/close')).toHaveLength(2);
      } finally {
        if (prev === undefined) delete process.env[envKey];
        else process.env[envKey] = prev;
        if (oldBridge === undefined) delete process.env.WORKBENCH_BRIDGE;
        else process.env.WORKBENCH_BRIDGE = oldBridge;
        await broker.close();
        db.close();
      }
    },
    30000,
  );
