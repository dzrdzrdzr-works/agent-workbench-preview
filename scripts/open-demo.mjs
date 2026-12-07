import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
const root = resolve('.local');
const dir = readdirSync(root)
  .filter((n) => /^ui-live-[a-f0-9-]+$/.test(n) && existsSync(join(root, n, 'receipt.json')))
  .sort(
    (a, b) =>
      statSync(join(root, b, 'receipt.json')).mtimeMs - statSync(join(root, a, 'receipt.json')).mtimeMs,
  )[0];
if (!dir) throw Error('请先完成一次 pnpm test:live');
const data = join(root, dir),
  receipt = JSON.parse(readFileSync(join(data, 'receipt.json'), 'utf8'));
if (receipt.runs[0].status !== 'succeeded') throw Error('该演示未完成');
const exe = resolve('release', 'win-unpacked', 'Agent Workbench.exe');
const child = spawn(exe, [], {
  detached: true,
  stdio: 'ignore',
  env: {
    ...process.env,
    WORKBENCH_DATA_DIR: data,
    WORKBENCH_SHELL_DATA: join(data, 'viewer'),
    WORKBENCH_TOOLS_DIR: join(root, 'bin'),
  },
});
child.unref();
