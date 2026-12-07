import { it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Store } from '../../packages/storage/store.ts';
import { Queue } from '../../packages/orchestrator/queue.ts';
import { drainEffects } from '../../packages/tools/effects.ts';
it('真实子进程非正常退出覆盖三个崩溃窗口', async () => {
  let received = 0;
  const endpoint = createServer((req, res) => {
    req.resume();
    received++;
    res.end('ok');
  });
  await new Promise<void>((ok) => endpoint.listen(0, '127.0.0.1', ok));
  try {
    for (const [phase, code] of [
      ['persisted', 81],
      ['sent', 83],
      ['effect', 85],
    ] as const) {
      const dir = mkdtempSync(join(tmpdir(), 'aw-crash-'));
      const worker = spawn(
        process.execPath,
        [
          resolve('tests/fixtures/crash-worker.ts'),
          dir,
          phase,
          'http://127.0.0.1:' + (endpoint.address() as AddressInfo).port,
        ],
        { stdio: 'ignore', windowsHide: true },
      );
      const exit = await new Promise<number | null>((ok, no) => {
        worker.once('error', no);
        worker.once('exit', ok);
      });
      expect(exit).toBe(code);
      const s = new Store(dir);
      try {
        const q = new Queue(s);
        if (phase === 'persisted') {
          expect(q.claim()).toBeTruthy();
          expect(q.claim()).toBeUndefined();
          expect(s.all('SELECT * FROM message_deliveries')).toHaveLength(1);
        }
        if (phase === 'sent') {
          s.exec('UPDATE outbox SET until_ms=0');
          q.recover();
          expect(s.need('SELECT state FROM outbox').state).toBe('unknown');
          expect(q.claim()).toBeUndefined();
          expect(received).toBe(1);
        }
        if (phase === 'effect') {
          s.exec('UPDATE external_effects SET until_ms=0');
          drainEffects(s, 'new');
          drainEffects(s, 'new');
          expect(s.need('SELECT state FROM external_effects').state).toBe('unknown');
          expect(s.all('SELECT * FROM external_effects')).toHaveLength(1);
        }
      } finally {
        s.close();
      }
    }
  } finally {
    await new Promise<void>((ok) => endpoint.close(() => ok()));
  }
}, 20000);
