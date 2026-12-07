import { test, expect } from '@playwright/test';
import { mockConnections } from './mock-connections.ts';
test.beforeEach(async ({ page }) => mockConnections(page));
import { mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { startService } from '../../apps/runtime/server.ts';
import { expandedIds, executors } from '../../packages/contracts/executors.ts';
test('新增执行器可在设置、单成员任务和原生会话入口中选择', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-eight-'));
  const srv = await startService({ dir, web: resolve('dist/web') });
  const previous = process.env.WORKBENCH_KIMI_PATH;
  process.env.WORKBENCH_KIMI_PATH = join(dir, 'missing', 'kimi.exe');
  try {
    await page.goto(srv.origin + '/#open=' + srv.bootstrap);
    await page.getByRole('button', { name: '连接与设置', exact: true }).click();
    const cards = page.locator('article');
    await expect(cards).toHaveCount(8);
    for (const id of expandedIds)
      await expect(cards.getByRole('heading', { name: executors[id].label, exact: true })).toBeVisible();
    const kimi = cards.filter({ has: page.getByRole('heading', { name: 'Kimi Code', exact: true }) });
    await kimi.getByRole('button', { name: '检测此执行器' }).click();
    await expect(kimi.getByText('未安装', { exact: true })).toBeVisible();
    expect(srv.store.all('SELECT provider FROM provider_checks').map((r) => r.provider)).toEqual([
      'kimi',
    ]);
    await page.getByRole('button', { name: '新建任务', exact: true }).first().click();
    await page.getByRole('button',{name:'高级配置',exact:true}).click();
    const form = page.getByRole('dialog');
    const select = form.getByRole('combobox', { name: '执行器', exact: true });
    for (const id of expandedIds) {
      await select.selectOption(id);
      await expect(select).toHaveValue(id);
    }
    await form.getByLabel('任务目标').fill('界面绑定检查');
    await form.getByRole('combobox', { name: '模型', exact: true }).selectOption('@manual');
    await form.getByRole('textbox', { name: '模型 ID', exact: true }).fill('test-model');
    await form.getByRole('button', { name: '预览启动计划' }).click();
    await form.getByRole('button', { name: '创建任务', exact: true }).click();
    const session = srv.store.need('SELECT provider,model FROM sessions');
    expect(session.provider).toBe('kimi');
    expect(session.model).toBe('test-model');
    await page.getByRole('button', { name: '会话', exact: true }).click();
    await page.getByRole('button', { name: '连接原生会话' }).click();
    for (const id of expandedIds)
      await expect(form.getByRole('option', { name: executors[id].label, exact: true })).toHaveCount(1);
    expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
  } finally {
    if (previous === undefined) delete process.env.WORKBENCH_KIMI_PATH;
    else process.env.WORKBENCH_KIMI_PATH = previous;
    await page.close();
    await srv.close();
  }
});
