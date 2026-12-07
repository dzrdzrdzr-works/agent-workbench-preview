import { resolve } from 'node:path';
import { Store } from '../packages/storage/store.ts';
import { dataPath } from '../apps/runtime/server.ts';
import { registerValidator } from '../packages/tools/registry.ts';
const [key, file] = process.argv.slice(2).filter((a) => a !== '--');
if (!key || !file) throw Error('pnpm validator:add <name> <trusted-file.mjs>');
const store = new Store(dataPath());
try {
  console.log(registerValidator(store, key, resolve(file)));
} finally {
  store.close();
}
