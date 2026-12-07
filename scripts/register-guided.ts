import { Store } from '../packages/storage/store.ts';
import { ensureGuidedTeam } from '../packages/domain/guided-team.ts';
import { dataPath } from '../apps/runtime/server.ts';
const store = new Store(dataPath());
try {
  const result = ensureGuidedTeam(store);
  console.log('Gemini 指导 Codex · 已保存在本地团队库', result.id, 'v' + result.version);
} finally {
  store.close();
}
