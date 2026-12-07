import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Store } from '../packages/storage/store.ts';
import { setLocation } from '../packages/adapters/settings.ts';
import { dataPath } from '../apps/runtime/server.ts';
import { expandedIds } from '../packages/contracts/executors.ts';
import { projectCliPath } from '../packages/adapters/process.ts';
const s = new Store(dataPath());
try {
  const path = resolve('.local/bin/agy.exe');
  if (existsSync(path) && !s.one("SELECT path FROM provider_locations WHERE provider='google'")) {
    s.tx(() => setLocation(s, 'google', path));
    console.log('已登记本项目的 Google CLI 路径');
  }
  for (const provider of expandedIds) {
    const path = projectCliPath(provider);
    if (path && !s.one('SELECT path FROM provider_locations WHERE provider=?', provider)) {
      s.tx(() => setLocation(s, provider, path));
      console.log('已登记项目执行器 ' + provider);
    }
  }
} finally {
  s.close();
}
