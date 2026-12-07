import { build as bundle } from 'esbuild';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { writeNotices } from './notices.mjs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeFile, readFile, readdir, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
await bundle({
  entryPoints: ['packages/tools/bridge.ts'],
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outfile: 'dist/bridge.cjs',
  bundle: true,
});
await bundle({
  entryPoints: ['apps/runtime/entry.ts'],
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outfile: 'dist/runtime.cjs',
  bundle: true,
  logLevel: 'warning',
});
await bundle({
  entryPoints: ['scripts/desktop-api.ts'],
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outfile: 'dist/desktop-api.cjs',
  bundle: true,
});
await bundle({
  entryPoints: ['scripts/configuration-mcp.ts'],
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outfile: 'dist/configuration-mcp.cjs',
  bundle: true,
});
await build({
  root: 'apps/web',
  plugins: [react()],
  build: { outDir: resolve('dist/web'), emptyOutDir: true, chunkSizeWarningLimit: 1200 },
});
await copyFile('apps/desktop/icon.ico', 'dist/tray.ico');
writeNotices();
let commit = null;
try {
  commit = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
} catch {
  /* Source archives can be built without Git. */
}
await writeFile(
  'dist/build-info.json',
  JSON.stringify({ sourceCommit: commit, sourceTreeSha256: await sourceDigest(), node: process.version }, null, 2),
);
async function sourceDigest() {
  const files = ['package.json', 'pnpm-lock.yaml', 'scripts/build.mjs', 'scripts/desktop-api.ts', 'scripts/configuration-mcp.ts', 'scripts/package.mjs'];
  async function collect(dir) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (item.name === 'node_modules') continue;
      const path = dir + '/' + item.name;
      if (item.isDirectory()) await collect(path);
      else if (item.isFile()) files.push(path);
    }
  }
  await collect('apps');
  await collect('packages');
  const digest = createHash('sha256');
  for (const file of files.sort()) digest.update(file + '\0').update(await readFile(file)).update('\0');
  return digest.digest('hex');
}
