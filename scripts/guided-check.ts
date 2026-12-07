import assert from 'node:assert/strict';
import { _electron as electron } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { guidedId } from '../packages/contracts/calls.ts';
// This smoke only saves an isolated draft. It never starts a team or sends a model prompt.
const exe = resolve(process.argv[2] ?? 'release/win-unpacked/Agent Workbench.exe'),
  dir = resolve('.local', 'guided-ui-' + randomUUID());
mkdirSync(dir, { recursive: true });
const tools = resolve('.local/bin'),
  app = await electron.launch({
    executablePath: exe,
    args: [],
    cwd: dirname(exe),
    env: {
      ...process.env,
      WORKBENCH_DATA_DIR: dir,
      WORKBENCH_SHELL_DATA: join(dir, 'shell'),
      ...(existsSync(tools) ? { WORKBENCH_TOOLS_DIR: tools } : {}),
    },
    timeout: 45000,
  });
let modelCounts: Record<string, number> = {},
  nativeSkillCount = 0;
try {
  const p = await app.firstWindow();
  await p.getByRole('button', { name: '团队与职责', exact: true }).click();
  const card = p.locator('article').filter({ hasText: 'Gemini 指导 Codex' });
  assert.equal(await card.count(), 1);
  await card.getByRole('button', { name: '使用此团队' }).click();
  const form = p.getByRole('dialog');
  await form.getByLabel('任务目标').fill('安装版配置检查（草稿）');
  const catalogs = await p.evaluate(async () => {
    const get = async (provider: string) => {
      const r = await fetch('/api/call-options', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      if (!r.ok) throw Error('目录不可用');
      return r.json();
    };
    return Promise.all([get('google'), get('codex')]);
  });
  const [g, c] = catalogs;
  modelCounts = { google: g.models.length, codex: c.models.length };
  nativeSkillCount = c.skills.length;
  assert.ok(g.models.some((m: any) => m.id === 'gemini-4-neon' && m.efforts.includes('high')));
  assert.ok(c.models.some((m: any) => m.id === 'gpt-6.2-sol' && m.efforts.includes('medium')));
  assert.ok(nativeSkillCount > 0);
  const gem = form.locator('.call-member').filter({ hasText: 'Gemini · 指导与验收' });
  await gem.locator('summary').first().click();
  await gem.getByLabel('配置哪次调用').selectOption('review');
  await gem.getByRole('combobox', { name: '推理档位', exact: true }).selectOption('high');
  await gem.getByLabel('本次计划目标').fill('根据候选版本给出验收依据。');
  await gem.screenshot({ path: join(dir, 'review-settings.png') });
  await gem.locator('summary').first().click();
  const dev = form.locator('.call-member').filter({ hasText: 'Codex · 执行' });
  await dev.locator('summary').first().click();
  await dev.getByLabel('配置哪次调用').selectOption('request');
  await dev.getByRole('combobox', { name: '模型', exact: true }).selectOption('gpt-6.2-sol');
  await dev.getByRole('combobox', { name: '推理档位', exact: true }).selectOption('medium');
  await dev.getByLabel('本次技能', { exact: true }).selectOption('guide:implement');
  await dev.locator('summary').first().click();
  await form.getByRole('button', { name: '预览启动计划' }).click();
  await form.getByRole('button', { name: '创建任务', exact: true }).click();
  await p.getByRole('heading', { name: '安装版配置检查（草稿）' }).waitFor();
} finally {
  await app.close();
}
const d = new DatabaseSync(join(dir, 'workbench.sqlite'), { readOnly: true });
try {
  const def = d
    .prepare('SELECT version FROM definitions WHERE id=? ORDER BY version DESC LIMIT 1')
    .get(guidedId);
  const root = d.prepare('SELECT * FROM runs WHERE parent IS NULL').get()!;
  assert.equal(root.status, 'draft');
  const members = d
    .prepare('SELECT spec FROM runs WHERE parent=? ORDER BY rowid')
    .all(root.id)
    .map((r) => JSON.parse(String(r.spec)));
  assert.equal(members[0].callRules.review.goal, '根据候选版本给出验收依据。');
  assert.equal(members[1].callRules.request.effort, 'medium');
  assert.equal(members[1].callRules.request.skill.id, 'implement');
  const turns = d.prepare('SELECT count(*) n FROM model_turns').get()!.n,
    native = d.prepare('SELECT count(*) n FROM sessions WHERE native IS NOT NULL').get()!.n;
  assert.equal(turns, 0);
  assert.equal(native, 0);
  const proof = {
    source: JSON.parse(readFileSync(join(dirname(exe), 'resources/workbench/build-info.json'), 'utf8'))
      .sourceCommit,
    presetId: guidedId,
    persistedVersion: def?.version,
    trigger: 'manual',
    strategy: 'coordinator',
    modelCounts,
    nativeSkillCount,
    previewAndSave: 'verified',
    nativeSessions: native,
    modelTurns: turns,
  };
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify(proof, null, 2));
  console.log('Verified installed preset and saved draft', dir, JSON.stringify(proof));
} finally {
  d.close();
}
