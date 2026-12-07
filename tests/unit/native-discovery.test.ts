import { it, expect, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { projectCliPath, launchFromPath, cliText } from '../../packages/adapters/process.ts';
import { handshake } from '../../packages/adapters/handshake.ts';
it('OpenCode 当前包优先，项目级数据库隔离且显式原版数据库设置优先', async () => {
  const root = mkdtempSync(join(tmpdir(), 'aw-opencode-discovery-')),
    prefix = join(root, '.local', 'native-clis', 'opencode', 'node_modules');
  for (const pkg of ['opencode-ai', '@opencode/cli']) {
    const dir = join(prefix, pkg);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: pkg, bin: { opencode: 'bin.mjs' } }),
    );
    writeFileSync(join(dir, 'bin.mjs'), 'console.log(process.env.OPENCODE_DB);');
  }
  const file = projectCliPath('opencode', root)!;
  expect(file).toBe(join(prefix, '@opencode', 'cli', 'bin.mjs'));
  const launch = launchFromPath('opencode', file)!;
  try {
    vi.stubEnv('OPENCODE_DB', undefined);
    expect((await cliText(launch, [])).trim()).toBe(
      join(root, '.local', 'native-clis', 'opencode-v2.sqlite'),
    );
    const chosen = join(root, 'chosen.sqlite');
    vi.stubEnv('OPENCODE_DB', chosen);
    expect((await cliText(launch, [])).trim()).toBe(chosen);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('Codex 按实际读回区分已读取、当前未提供与读取失败', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-codex-discovery-'));
  const fixture = join(dir, 'codex.js');
  writeFileSync(
    fixture,
    `import { createInterface } from 'node:readline';
const replies = {
  initialize: {},
  'account/read': { account: { type: 'chatgpt' } },
  'model/list': { data: [
    { id: 'fixture-visible', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] },
    { id: 'fixture-hidden', hidden: true, inputModalities: ['image'], serviceTiers: [{ id: 'fast' }] },
  ] },
  'permissionProfile/list': { data: [{ id: 'restricted', allowed: false }] },
};
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (!Object.hasOwn(message, 'id')) return;
  const body = Object.hasOwn(replies, message.method)
    ? { result: replies[message.method] }
    : { error: { code: -32601, message: 'Method not found' } };
  console.log(JSON.stringify({ id: message.id, ...body }));
});`,
  );
  const result = await handshake('codex', launchFromPath('codex', fixture)!);
  expect(result.models).toEqual(['fixture-visible']);
  expect(Object.fromEntries(result.evidence.features.map((item) => [item.id, item.state]))).toMatchObject({
    models: 'ready',
    reasoning: 'ready',
    serviceTiers: 'missing',
    image: 'missing',
    skills: 'unknown',
    permissionProfiles: 'missing',
  });
});
