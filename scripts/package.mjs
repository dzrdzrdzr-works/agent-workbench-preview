import { build, Platform, Arch } from 'electron-builder';
import { mkdir, copyFile, writeFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const stage = resolve('.local/desktop-package');
await mkdir(stage, { recursive: true });
await copyFile('apps/desktop/main.cjs', join(stage, 'main.cjs'));
await copyFile('apps/desktop/preload.cjs', join(stage, 'preload.cjs'));
await writeFile(
  join(stage, 'package.json'),
  JSON.stringify({
    name: pkg.name,
    version: pkg.version,
    main: 'main.cjs',
    description: pkg.description,
    author: pkg.author,
    private: true,
  }),
);
await build({
  targets: Platform.WINDOWS.createTarget(
    process.argv.includes('--dir') ? ['dir'] : ['nsis', 'dir'],
    Arch.x64,
  ),
  config: {
    appId: pkg.build.appId,
    productName: pkg.build.productName,
    electronVersion: JSON.parse(await readFile('node_modules/electron/package.json', 'utf8')).version,
    electronDist: resolve('node_modules/electron/dist'),
    directories: { app: stage, output: resolve('release') },
    files: ['main.cjs', 'preload.cjs', 'package.json'],
    extraResources: [{ from: resolve('dist'), to: 'workbench' }],
    win: { signExecutable: false, icon: resolve('apps/desktop/icon.ico') },
    nsis: pkg.build.nsis,
    npmRebuild: false,
  },
});
