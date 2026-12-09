import { test, expect } from '@playwright/test';
import { mockConnections } from './mock-connections.ts';
test.beforeEach(async ({ page }) => mockConnections(page));
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startService } from '../../apps/runtime/server.ts';
for (const [width, height] of [
  [1440, 900],
  [1366, 768],
])
  test('工作台 UI ' + width + '×' + height, async ({ page }) => {
    const srv = await startService({
      dir: mkdtempSync(join(tmpdir(), 'aw-ui-')),
      web: resolve('dist/web'),
    });
    try {
      await page.setViewportSize({ width, height });
      await page.goto(srv.origin + '/#open=' + srv.bootstrap);
      await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeVisible();
      expect(await page.getByLabel('开始工作目标').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      expect(await page.getByRole('button', { name: '工作台', exact: true }).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(15);
      await expect(page.getByRole('region', { name: '操作流程' })).toContainText('不必先创建团队');
      await page.getByRole('button', { name: '团队与职责', exact: true }).click();
      await page.getByRole('button', { name: '新建团队', exact: true }).click();
      await page.getByRole('button',{name:'高级配置',exact:true}).click();
      const form = page.getByRole('dialog');
      await form.getByLabel('团队名称').fill('验收组');
      await form.getByLabel('启动后怎样协作').selectOption('manual');
      await form.getByRole('button', { name: '添加成员' }).click();
      await form.getByRole('button', { name: '保存团队版本' }).click();
      await expect(form).toHaveCount(0);
      await page.getByRole('button', { name: '新建任务', exact: true }).first().click();
      await page.getByRole('button',{name:'高级配置',exact:true}).click();
      await form.getByLabel('任务目标').fill('检查交付');
      await expect(form.getByRole('heading', { name: '选择工作项目' })).toBeVisible();
      await expect(form.locator('.task-advanced')).not.toHaveAttribute('open');
      await form.getByRole('button', { name: '预览启动计划' }).click();
      await expect(form.getByRole('heading', { name: '启动预览' })).toBeVisible();
      await form.getByRole('button', { name: '创建任务', exact: true }).click();
      await expect(page.getByRole('heading', { name: '检查交付' })).toBeVisible();
      await page.getByRole('button',{name:'过程控制',exact:true}).click();
      expect(await page.getByLabel('消息正文').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      expect(await page.locator('.member-model').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
      await expect(page.getByRole('region', { name: '操作流程' })).toContainText('下一步：检查配置并启动');
      expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
      await page.getByRole('button', { name: '启动', exact: true }).click();
      await page.getByRole('button', { name: '暂停分发', exact: true }).click();
      await expect(page.getByRole('region', { name: '操作流程' })).toContainText('下一步：恢复或调整任务');
      await page.locator('.process-compose > summary').click();
      await page.getByLabel('消息正文').fill('定向投递测试');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      await expect(page.getByText('定向投递测试', { exact: true })).toBeVisible();
      expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: 'docs/evidence/ui-' + width + '.png' });
      await page.getByRole('button', { name: '活动', exact: true }).click();
      await page.getByRole('button', { name: '实际因果图' }).click();
      await expect(page.locator('.react-flow__node').first()).toBeVisible();
      await page.getByRole('button', { name: '历史重放' }).click();
      await expect(page.getByLabel('回放游标')).toBeVisible();
      await page.reload();
      expect(srv.store.all('SELECT * FROM message_deliveries')).toHaveLength(1);
      expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
    } finally {
      await page.close();
      await srv.close();
    }
  });

test('语言、主题与可访问表单', async ({ page }) => {
  const srv = await startService({
    dir: mkdtempSync(join(tmpdir(), 'aw-language-')),
    web: resolve('dist/web'),
  });
  try {
    await page.goto(srv.origin + '/#open=' + srv.bootstrap);
    await page.getByRole('button', { name: '切换到英文' }).click();
    await expect(page.getByRole('button', { name: 'Switch to Chinese' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Workbench', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Teams & responsibilities', exact: true }).click();
    await page.getByRole('button', { name: 'New team', exact: true }).click();
    await expect(page.getByLabel('Team name', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to teams', exact: true }).click();
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await expect(page.locator('.app')).toHaveClass(/dark/);
    expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
  } finally {
    await page.close();
    await srv.close();
  }
});

test('首页目标带入预设任务，取消保留输入，最近任务可返回且不调用模型', async ({ page }) => {
  const srv = await startService({
    dir: mkdtempSync(join(tmpdir(), 'aw-start-page-')),
    web: resolve('dist/web'),
  });
  try {
    await page.route('**/api/call-options', (route) => route.fulfill({
      json: { models: [], skills: [], source: 'controlled fixture', checked: new Date().toISOString() },
    }));
    await page.goto(srv.origin + '/#open=' + srv.bootstrap);
    const objective = '为示例项目修复边界条件，并提供测试结果';
    await page.getByLabel('开始工作目标').fill(objective);
    await page.getByRole('button', { name: '项目', exact: true }).click();
    await page.getByRole('button', { name: '工作台', exact: true }).click();
    await expect(page.getByLabel('开始工作目标')).toHaveValue(objective);
    await page.getByRole('button',{name:'启动选项',exact:true}).click();
    await page.getByRole('button', { name: '配置任务', exact: true }).click();
    const form = page.getByRole('dialog');
    await expect(form.getByLabel('任务目标')).toHaveValue(objective);
    await form.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(page.getByLabel('开始工作目标')).toHaveValue(objective);
    await page.getByRole('button', { name: '使用 Gemini 指导 Codex', exact: true }).click();
    await expect(form.getByLabel('任务目标')).toHaveValue(objective);
    await expect(form.getByLabel('执行团队')).toHaveValue('preset-gemini-guides-codex');
    await form.getByRole('button', { name: '预览启动计划', exact: true }).click();
    await form.getByRole('button', { name: '创建任务', exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(page.getByRole('heading', { name: objective, exact: true })).toBeVisible();
    const root = srv.store.need('SELECT status FROM runs WHERE parent IS NULL');
    expect(root.status).toBe('draft');
    await page.reload();
    await expect(page.getByLabel('开始工作目标')).toBeVisible();
    await page.getByRole('button', { name: '项目', exact: true }).click();
    await page.getByRole('region', { name: '最近任务' }).getByRole('button', { name: objective }).click();
    await expect(page.getByRole('heading', { name: objective, exact: true })).toBeVisible();
    expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
    expect(srv.store.all('SELECT * FROM sessions WHERE native IS NOT NULL')).toHaveLength(0);
  } finally {
    await page.close();
    await srv.close();
  }
});
