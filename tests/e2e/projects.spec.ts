import { test, expect } from '@playwright/test';
import { mockConnections } from './mock-connections.ts';
test.beforeEach(async ({ page }) => mockConnections(page));
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdtempSync, mkdirSync, realpathSync } from 'node:fs';
import { startService } from '../../apps/runtime/server.ts';

test('register folder from desktop UI, assign the project from an existing draft, and verify member directories', async ({
  page,
}) => {
  const base = mkdtempSync(join(tmpdir(), 'aw-projects-ui-')),
    folder = join(base, 'fixture-project');
  mkdirSync(folder);
  mkdirSync(join(folder, 'src'));
  const srv = await startService({ dir: join(base, 'data'), web: resolve('dist/web') });
  try {
    await page.route('**/api/call-options', (route) =>
      route.fulfill({
        json: {
          models: [],
          skills: [],
          checked: new Date().toISOString(),
          source: 'controlled catalog',
        },
      }),
    );
    await page.goto(srv.origin + '/#open=' + srv.bootstrap);
    await page.getByRole('button', { name: '项目', exact: true }).click();
    await page.getByRole('button', { name: '添加本地项目', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('项目名称', { exact: true }).fill('Fixture 项目');
    await dialog.getByLabel('项目目录', { exact: true }).fill(base);
    await dialog.getByRole('button', { name: '浏览本机目录' }).click();
    await dialog.getByRole('button', { name: 'fixture-project', exact: true }).click();
    await dialog.getByRole('button', { name: '选择当前目录' }).click();
    await dialog.getByRole('button', { name: '保存项目' }).click();
    await expect(page.getByRole('heading', { name: 'Fixture 项目' })).toBeVisible();
    await page.getByRole('button', { name: '团队与职责', exact: true }).click();
    await page.getByRole('button', { name: '使用此团队' }).click();
    await dialog.getByLabel('任务目标', { exact: true }).fill('已有草稿');
    await dialog.getByRole('button', { name: '预览启动计划' }).click();
    await dialog.getByRole('button', { name: '创建任务', exact: true }).click();
    await page.getByRole('button', { name: '设置项目与成员' }).click();
    await dialog
      .getByRole('combobox', { name: '选择项目', exact: true })
      .selectOption({ label: 'Fixture 项目' });
    await dialog.getByRole('button', { name: '选择子目录' }).click();
    await dialog.getByRole('button', { name: 'src', exact: true }).click();
    await dialog.getByRole('button', { name: '选择当前目录' }).click();
    await dialog.getByRole('button', { name: '保存草稿设置' }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: '聊天与产物', exact: true }).click();
    await expect(
      page
        .locator('.member')
        .filter({ hasText: 'Codex · 执行' })
        .getByText(realpathSync.native(join(folder, 'src')), { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .locator('.member')
        .filter({ hasText: 'Gemini · 指导与验收' })
        .getByText('独立目录', { exact: true }),
    ).toBeVisible();
    const codex = srv.store.need("SELECT cwd FROM sessions WHERE provider='codex'");
    expect(codex.cwd).toBe(realpathSync.native(join(folder, 'src')));
    expect(srv.store.all('SELECT * FROM model_turns')).toHaveLength(0);
  } finally {
    await page.close();
    await srv.close();
  }
});
