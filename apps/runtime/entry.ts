import { writeFileSync, readFileSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { startService, dataPath } from './server.ts';
import { desktopApiFile, publishDesktopApi } from './desktop-api.ts';

function removeOwnedDescriptor(file: string) {
  try {
    if (JSON.parse(readFileSync(file, 'utf8')).pid === process.pid) unlinkSync(file);
  } catch {
    /* An absent descriptor or one from another launcher is left alone. */
  }
}

async function main() {
  process.env.WORKBENCH_BRIDGE ??= resolve(process.env.WORKBENCH_WEB ?? 'dist/web', '..', 'bridge.cjs');
  const dir = dataPath();
  const desktopToken = process.argv.includes('--desktop-api') ? randomBytes(32).toString('hex') : undefined;
  const app = await startService({
    dir,
    web: resolve(process.env.WORKBENCH_WEB ?? 'dist/web'),
    port: Number(process.env.WORKBENCH_PORT) || 0,
    desktopToken,
  });
  const descriptor = join(dir, 'runtime.json');
  const desktopFile = desktopToken ? desktopApiFile() : undefined;
  const descriptors = desktopFile ? [descriptor, desktopFile] : [descriptor];
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    for (const file of descriptors) removeOwnedDescriptor(file);
    await app.close();
    process.exit(0);
  }
  process.once('disconnect', stop);
  process.on('message', (msg) => {
    if (msg === 'stop') void stop();
  });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    writeFileSync(descriptor, JSON.stringify({ pid: process.pid, port: Number(new URL(app.origin).port) }));
    if (desktopToken && desktopFile)
      publishDesktopApi(desktopFile, { origin: app.origin, pid: process.pid, token: desktopToken });
    process.send?.({ type: 'ready', origin: app.origin, bootstrap: app.bootstrap });
  } catch (err) {
    for (const file of descriptors) removeOwnedDescriptor(file);
    await app.close();
    throw err;
  }
}
main().catch((err) => {
  console.error('服务启动失败', err.code ?? err.name);
  process.exit(1);
});
