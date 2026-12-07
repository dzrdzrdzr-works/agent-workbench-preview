import { test, expect } from '@playwright/test';
import { mockConnections } from './mock-connections.ts';
test.beforeEach(async ({ page }) => mockConnections(page));
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startService } from '../../apps/runtime/server.ts';
import { guidedId } from '../../packages/contracts/calls.ts';

test('调用阶段只显示对应模型的实时选项并复用选项会话', async ({ page }) => {
  const srv = await startService({
    dir: mkdtempSync(join(tmpdir(), 'aw-options-ui-')),
    web: resolve('dist/web'),
  });
  const neon = 'gemini-4-neon', other = 'gemini-other';
  let current = neon, opens = 0;
  try {
    await page.route('**/api/executors/google', (route) => route.fulfill({ json: { evidence: { features: [] } } }));
    await page.route('**/api/call-options', (route) => {
      const data = route.request().postDataJSON();
      const live = data.openOptionSession || data.optionSession;
      if (data.openOptionSession) opens++;
      if (live && data.model) current = data.model;
      return route.fulfill({
        json: {
          models: [
            { id: neon, name: 'Neon', efforts: ['high'], isDefault: true },
            { id: other, name: 'Other', efforts: ['xhigh'] },
          ],
          currentModel: live ? current : undefined,
          optionSession: live ? 'options-test-handle' : undefined,
          nativeOptions: live
            ? [{ id: 'mode', name: current === neon ? 'Neon 模式' : 'Other 模式', current: 'default', type: 'select', choices: [] }]
            : [],
          skills: [],
          source: '测试协议目录',
          checked: new Date().toISOString(),
        },
      });
    });
    await page.goto(srv.origin + '/#open=' + srv.bootstrap);
    await page.getByRole('button', { name: '团队与职责', exact: true }).click();
    await page.locator('article').filter({ hasText: 'Gemini 指导 Codex' }).getByRole('button', {
      name: '使用此团队',
    }).click();
    const gem = page.getByRole('dialog').locator('details.call-member').filter({
      hasText: 'Gemini · 指导与验收',
    });
    await gem.locator('summary').first().click();
    await gem.getByText('更多执行选项', { exact: true }).click();
    await gem.getByRole('button', { name: '读取原生选项', exact: false }).click();
    await expect(gem.getByRole('combobox', { name: /Neon 模式/ })).toBeVisible();

    await gem.getByLabel('配置哪次调用').selectOption('review');
    await gem.getByRole('combobox', { name: '模型', exact: true }).selectOption(other);
    await gem.getByText('更多执行选项', { exact: true }).click();
    await expect(gem.getByRole('combobox', { name: /Other 模式/ })).toBeVisible();

    await gem.getByLabel('配置哪次调用').selectOption('assignment');
    await gem.getByText('更多执行选项', { exact: true }).click();
    await expect(gem.getByText('同步此模型后查看它的原生选项。')).toBeVisible();
    await expect(gem.getByRole('combobox', { name: /Other 模式/ })).toHaveCount(0);
    await gem.getByRole('button', { name: '同步原生可选项' }).click();
    await expect(gem.getByRole('combobox', { name: /Neon 模式/ })).toBeVisible();
    expect(opens).toBe(1);
    expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
  } finally {
    await page.close();
    await srv.close();
  }
});

test('预制团队可选择模型、档位、阶段技能和目标，建任务保持手动', async ({ page }) => {
  const srv = await startService({
    dir: mkdtempSync(join(tmpdir(), 'aw-guided-ui-')),
    web: resolve('dist/web'),
  });
  try {
    await page.route('**/api/call-options', (route) => {
      const p = route.request().postDataJSON().provider;
      const models =
        p === 'codex'
          ? [
              { id: 'gpt-6.2-sol', name: 'Codex Sol', efforts: ['low', 'medium', 'high'] },
              { id: 'gpt-6.2-astra', name: 'Codex Astra', efforts: ['low', 'high', 'xhigh'] },
            ]
          : [{ id: 'gemini-4-neon', name: 'Gemini Neon', efforts: ['low', 'medium', 'high', 'xhigh'] }];
      return route.fulfill({
        json: {
          models,
          skills: p === 'codex' ? [{ id: 'a'.repeat(64), name: 'test-skill' }] : [],
          source: 'controlled fixture',
          checked: new Date().toISOString(),
        },
      });
    });
    await page.goto(srv.origin + '/#open=' + srv.bootstrap);
    await page.getByRole('button', { name: '团队与职责', exact: true }).click();
    const card = page.locator('article').filter({ hasText: 'Gemini 指导 Codex' });
    await card.getByRole('button', { name: '使用此团队' }).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('任务目标').fill('核对一个工作计划');
    await expect(form.getByLabel('执行团队')).toHaveValue(guidedId);
    const gem = form.locator('details.call-member').filter({ hasText: 'Gemini · 指导与验收' });
    await gem.locator('summary').first().click();
    await gem.getByLabel('配置哪次调用').selectOption('review');
    await gem.getByLabel('推理档位', { exact: true }).selectOption('xhigh');
    await gem.getByLabel('本次计划目标').fill('检查证据与交付目标');
    const codex = form.locator('details.call-member').filter({ hasText: 'Codex · 执行' });
    await codex.locator('summary').first().click();
    await codex.getByLabel('配置哪次调用').selectOption('request');
    await codex.getByRole('combobox', { name: '模型', exact: true }).selectOption('gpt-6.2-astra');
    await codex.getByLabel('推理档位', { exact: true }).selectOption('high');
    await codex.getByLabel('本次技能', { exact: true }).selectOption('codex:' + 'a'.repeat(64));
    await codex.getByLabel('本次计划目标').fill('完成实现并运行检查');
    await form.getByRole('button', { name: '预览启动计划' }).click();
    await expect(form.locator('.stage-preview').filter({ hasText: 'test-skill' })).toBeVisible();
    await form.getByRole('button', { name: '创建任务', exact: true }).click();
    await expect(form).toHaveCount(0);
    const root = srv.store.need('SELECT * FROM runs WHERE parent IS NULL');
    expect(root.status).toBe('draft');
    expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
    const members = srv.store.all('SELECT id,spec FROM runs WHERE parent=? ORDER BY rowid', root.id);
    expect(JSON.parse(members[0].spec).callRules.review.effort).toBe('xhigh');
    expect(JSON.parse(members[1].spec).callRules.request.skill.name).toBe('test-skill');
    await page.getByRole('button',{name:'过程控制',exact:true}).click();
    await page.locator('.process-compose > summary').click();
    await page.getByLabel('消息接收方').selectOption(members[1].id);
    await page.getByText('仅这条消息的调用设置', { exact: true }).click();
    await page.getByLabel('本次技能',{exact:true}).selectOption('@text');
    await page.getByLabel('导入技能说明').setInputFiles({name:'SKILL.md',mimeType:'text/markdown',buffer:Buffer.from('---\nname: fixture-check\n---\n核对本次结果。')});
    await expect(page.getByLabel('技能名称',{exact:true})).toHaveValue('fixture-check');
    await page.getByLabel('本次计划目标').fill('只用于这条消息');
    await page.getByLabel('消息正文').fill('检查输入');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.getByText('检查输入', { exact: true })).toBeVisible();
    await page.getByText('仅这条消息的调用设置', { exact: true }).click();
    await expect(page.getByLabel('本次计划目标')).toHaveValue('');
    expect(
      JSON.parse(
        srv.store.need(
          "SELECT body FROM events WHERE type='message.persisted' ORDER BY seq DESC LIMIT 1",
        ).body,
      ).call.goal,
    ).toBe('只用于这条消息');
    expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
  } finally {
    await page.close();
    await srv.close();
  }
});
