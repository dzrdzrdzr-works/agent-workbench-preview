import { _electron as electron } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const data = mkdtempSync(join(tmpdir(), 'workbench-windows-'));
const exe = process.argv[2];
let firstEvent;
for (let i = 0; i < 2; i++) {
  let runtimePid;
  const app = await electron.launch({
    ...(exe ? { executablePath: resolve(exe), args: [] } : { args: ['.'] }),
    env: { ...process.env, WORKBENCH_DATA_DIR: data, WORKBENCH_SHELL_DATA: join(data, 'shell') },
    timeout: 45000,
  });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(
      () => !location.hash && document.getElementById('root')?.textContent?.includes('工作台'),
    );
    const result = await page.evaluate(async () => {
      const s = await (await fetch('/api/state')).json();
      return {
        event: s.events.find((e) => e.type === 'workspace.created')?.id,
        pid: s.runtime.pid,
        turns: s.turns.length,
      };
    });
    if (!result.event || (i && result.event !== firstEvent) || result.turns !== 0)
      throw Error('持久事件或启动状态错误');
    firstEvent = result.event;
    runtimePid = result.pid;
    console.log(
      'Windows launch ' +
        (i + 1) +
        ' persisted event ' +
        firstEvent +
        ' runtime PID ' +
        runtimePid +
        ' model turns 0',
    );
  } finally {
    await app.close();
  }
  let stopped = false;
  for (let n = 0; n < 50; n++) {
    try {
      process.kill(runtimePid, 0);
    } catch {
      stopped = true;
      break;
    }
    await new Promise((ok) => setTimeout(ok, 100));
  }
  if (!stopped) throw Error('服务子进程未退出');
  console.log('Managed runtime exited: ' + runtimePid);
}
