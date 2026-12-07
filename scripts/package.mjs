import { build, Platform, Arch } from 'electron-builder';
import { mkdir, copyFile, writeFile, readFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { createRequire } from 'node:module';
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const require = createRequire(import.meta.url);
const { version: electronVersion } = require('electron/package.json');
// Electron now installs its binary on first use. Resolve it through the package entry point.
const electronDist = process.platform === 'win32' && process.arch === 'x64' ? dirname(require('electron')) : undefined;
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
  projectDir: stage,
  publish: 'never',
  targets: Platform.WINDOWS.createTarget(
    process.argv.includes('--dir') ? ['dir'] : ['nsis', 'dir'],
    Arch.x64,
  ),
  config: {
    appId: pkg.build.appId,
    productName: pkg.build.productName,
    electronVersion,
    ...(electronDist ? { electronDist } : {}),
    directories: { output: resolve('release') },
    files: ['main.cjs', 'preload.cjs', 'package.json'],
    extraResources: [{ from: resolve('dist'), to: 'workbench' }],
    win: { signExecutable: false, icon: resolve('apps/desktop/icon.ico') },
    nsis: pkg.build.nsis,
    npmRebuild: false,
  },
});
