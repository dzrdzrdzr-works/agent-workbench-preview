import { isAbsolute, join } from 'node:path';
import { existsSync } from 'node:fs';
import { Store, requireThat } from '../storage/store.ts';
import { executors, isProvider, type Provider } from '../contracts/executors.ts';
import { launchFromPath } from './process.ts';
export function setLocation(s: Store, provider: Provider, file: string) {
  requireThat(isProvider(provider) && typeof file === 'string', 'INVALID', '未知执行器');
  const name = executors[provider].command,
    key = 'WORKBENCH_' + name.toUpperCase() + '_PATH';
  if (file) {
    requireThat(launchFromPath(provider, file), 'INVALID_PATH', '需要原版执行器的已存在绝对路径');
    process.env[key] = file;
  } else delete process.env[key];
  s.exec('INSERT OR REPLACE INTO provider_locations VALUES(?,?)', provider, file);
  s.exec('DELETE FROM call_catalogs WHERE provider=?', provider);
  s.event('provider.location', {}, { provider, configured: !!file });
  return { provider };
}
export function loadLocations(s: Store) {
  for (const row of s.all('SELECT * FROM provider_locations'))
    if (isProvider(row.provider) && row.path)
      process.env['WORKBENCH_' + executors[row.provider as Provider].command.toUpperCase() + '_PATH'] =
        row.path;
  // Development builds may locate project-only vendor binaries through this launch-time directory.
  const dir = process.env.WORKBENCH_TOOLS_DIR;
  if (dir && isAbsolute(dir)) {
    const exe = join(dir, process.platform === 'win32' ? 'agy.exe' : 'agy');
    if (!process.env.WORKBENCH_AGY_PATH && existsSync(exe)) process.env.WORKBENCH_AGY_PATH = exe;
  }
}
