import { createInterface } from 'node:readline';
import { fork, spawn } from 'node:child_process';
import { resolve } from 'node:path';
const child = fork(resolve('dist/runtime.cjs'), [], {
  stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  windowsHide: true,
});
child.on('message', (msg) => {
  if (msg.type !== 'ready') return;
  console.log('Agent Workbench 已就绪 ' + msg.origin + ' · Ctrl+C 或输入 q 停止');
  const url = msg.origin + '/#open=' + msg.bootstrap;
  const platform = process.platform;
  const cmd = platform === 'win32' ? 'rundll32.exe' : platform === 'darwin' ? 'open' : 'xdg-open';
  const args = platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  if (!process.env.WORKBENCH_NO_OPEN)
    spawn(cmd, args, { stdio: 'ignore', windowsHide: true }).on('error', () =>
      console.error('无法打开默认浏览器，请使用桌面入口'),
    );
});
for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () => {
    if (child.connected) child.send('stop');
  });
child.on('exit', (code) => process.exit(code ?? 1));

createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim().toLowerCase() === 'q' && child.connected) child.send('stop');
});
