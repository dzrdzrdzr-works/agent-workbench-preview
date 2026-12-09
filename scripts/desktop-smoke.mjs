import { _electron as electron } from '@playwright/test';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
const exe = process.argv[2];
const exeDirectory = exe && dirname(resolve(exe));
const portable = exeDirectory && existsSync(join(exeDirectory, 'resources', 'workbench-portable'));
const data = portable ? join(exeDirectory, 'Workbench Data') : mkdtempSync(join(tmpdir(), 'workbench-windows-'));
if (portable && existsSync(data)) throw Error('Use a fresh copy of the portable folder for the smoke test.');
const env = { ...process.env };
if (portable) {
  delete env.WORKBENCH_DATA_DIR;
  delete env.WORKBENCH_SHELL_DATA;
} else {
  env.WORKBENCH_DATA_DIR = data;
  env.WORKBENCH_SHELL_DATA = join(data, 'shell');
}
let firstEvent;
for (let i = 0; i < 2; i++) {
  let runtimePid;
  const app = await electron.launch({
    ...(exe ? { executablePath: resolve(exe), args: [] } : { args: ['.'] }),
    env,
    timeout: 45000,
  });
  try {
    const page = await app.firstWindow();
    const initial = i === 0 ? 'en' : 'zh-CN';
    const next = i === 0 ? 'zh-CN' : 'en';
    await page.waitForFunction((lang) => !location.hash && document.documentElement.lang === lang, initial);
    await page.getByRole('heading', { name: initial === 'en' ? 'Workbench' : '工作台', exact: true }).waitFor();
    await page.getByRole('button', { name: initial === 'en' ? 'Switch to Chinese' : '切换到英文' }).click();
    await page.waitForFunction((lang) => document.documentElement.lang === lang, next);
    await page.getByRole('heading', { name: next === 'en' ? 'Workbench' : '工作台', exact: true }).waitFor();
    if (portable && !existsSync(join(data, 'workspace', 'workbench.sqlite')))
      throw Error('The portable workspace must be saved alongside the launcher.');
    console.log('Desktop language ' + initial + ' → ' + next);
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
