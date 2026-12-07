import { test, expect } from '@playwright/test';
import { mockConnections } from './mock-connections.ts';
test.beforeEach(async ({ page }) => mockConnections(page));
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { startService } from '../../apps/runtime/server.ts';
import { guidedId } from '../../packages/contracts/calls.ts';

for (const [width, height] of [[1440, 900], [1366, 768]])
  test('过程控制台：真实本机文件检查、拒绝交付、只读回放和显式分支 ' + width, async ({ page }) => {
    const srv = await startService({ dir: mkdtempSync(join(tmpdir(), 'aw-process-ui-')), web: resolve('dist/web') });
    let requests = 0, output = '';
    srv.engine.adapter = async t => {
      t.session('synthetic-session', 'synthetic-model'); await t.beforeDispatch?.(); t.dispatch(); requests++; t.accepted('synthetic-turn');
      t.notice('process.coverage', { protocol: '受控协议 + 本机 Node 验证', observable: ['本机命令与退出码', '工作台工具回执'], limitations: ['本测试不调用任何模型'] });
      const decision = await t.approveNative!({ toolCall: { title: '写入合成项目的 result.json', locations: [{ path: 'result.json' }] }, options: [{ optionId: 'allow', name: '允许本次', kind: 'allow_once' }, { optionId: 'deny', name: '拒绝本次', kind: 'reject_once' }] });
      if (decision.outcome.outcome !== 'selected' || decision.outcome.optionId !== 'allow') throw Object.assign(Error('synthetic write denied'), { confirmed: true });
      output = join(t.cwd, 'result.json'); writeFileSync(output, JSON.stringify({ checked: true }));
      const script = "if(!JSON.parse(require('node:fs').readFileSync('result.json','utf8')).checked)process.exit(1);console.log('本机文件验证通过')";
      const command = 'node -e ' + JSON.stringify(script), title = '校验 result.json';
      t.notice('process.native', { id: 'verify', phase: 'started', category: 'commandExecution', title, command });
      const stdout = execFileSync(process.execPath, ['-e', script], { cwd: t.cwd, encoding: 'utf8', windowsHide: true });
      t.notice('process.native', { id: 'verify', phase: 'completed', category: 'commandExecution', title, command, output: stdout, exitCode: 0 });
      const args = { value: { summary: '本机检查通过，等待你决定是否交付', checks: [stdout.trim()] } };
      await t.beforeTool?.('submit', 'workbench_submit_task', args);
      expect(t.tool('submit', 'workbench_submit_task', args).ok).toBe(false);
      return { text: '合成测试的候选被拒绝，未交付' };
    };
    try {
      const title = '合成演示 · 校验项目并交付结果';
      const root = srv.store.tx(() => srv.engine.create({ title, strategy: 'dependency', checkpoints: ['before_dispatch', 'before_delivery'], members: [{ key: 'worker', name: '执行者', tools: ['workbench_submit_task'] }, { key: 'reviewer', name: '复核者', provider: 'google', needs: ['worker'] }] })).id;
      await page.setViewportSize({ width, height });
      await page.route('**/api/call-options', route => route.fulfill({ json: { models: [], skills: [], source: 'controlled fixture', checked: new Date().toISOString() } }));
      await page.goto(srv.origin + '/#open=' + srv.bootstrap);
      await page.getByRole('region', { name: '最近任务' }).getByRole('button', { name: title }).click();
      await page.getByRole('button',{name:'过程控制',exact:true}).click();
      const consoleView = page.getByRole('region', { name: '执行过程控制台' });
      await expect(consoleView).toBeVisible();
      await page.getByRole('button', { name: '启动', exact: true }).click();
      const allowGate = consoleView.getByRole('button', { name: '放行本次检查点', exact: true });
      await expect(allowGate).toBeEnabled(); expect(requests).toBe(0);
      await allowGate.click();
      await expect(consoleView.getByRole('button', { name: '允许本次工具请求' })).toBeEnabled(); expect(requests).toBe(1);
      await consoleView.getByRole('button', { name: '允许本次工具请求' }).click();
      await expect(consoleView.getByRole('button', { name: '拒绝本次检查点' })).toBeEnabled();
      await expect(consoleView.locator('.process-detail-title').getByText('候选提交前', { exact: true })).toBeVisible();
      expect(existsSync(output)).toBe(true);
      await page.screenshot({ path: 'docs/evidence/process-' + width + '.png' });
      const decision = await consoleView.getByRole('button', { name: '放行本次检查点', exact: true }).boundingBox();
      expect(decision && decision.y + decision.height <= height).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await consoleView.locator('.process-step strong').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      await consoleView.getByRole('button', { name: '拒绝本次检查点' }).click();
      await expect.poll(() => srv.engine.running.size).toBe(0);
      await expect.poll(() => srv.store.need("SELECT count(*) n FROM process_controls WHERE state='requested'").n).toBe(0);
      expect(srv.store.all("SELECT id FROM artifacts WHERE status='accepted'")).toHaveLength(0);
      const count = srv.store.need('SELECT count(*) n FROM events').n;
      await consoleView.getByRole('button', { name: '查看历史', exact: true }).click();
      await expect(consoleView.getByText('只读历史：不会调用模型或工具，控制操作已禁用')).toBeVisible();
      await expect(consoleView.getByRole('button', { name: '请求停止受管执行', exact: true })).toBeDisabled();
      expect(srv.store.need('SELECT count(*) n FROM events').n).toBe(count);
      await consoleView.getByRole('button', { name: '从此记录创建分支草稿' }).click();
      await page.getByRole('dialog').getByRole('button', { name: '创建分支草稿', exact: true }).click();
      await expect.poll(() => srv.store.all('SELECT id FROM runs WHERE parent IS NULL').length).toBe(2);
      const branch = srv.store.need('SELECT status FROM runs WHERE parent IS NULL AND id<>?', root);
      expect(branch.status).toBe('draft'); expect(requests).toBe(1);
    } finally { await page.close(); await srv.close(); }
  });

for (const [width, height] of [[1440, 900], [900, 768]])
  test('成员层级与拖拽尺寸：缩进嵌套、约束、未发送内容及刷新恢复 ' + width, async ({ page }) => {
    const srv = await startService({ dir: mkdtempSync(join(tmpdir(), 'aw-layout-ui-')), web: resolve('dist/web') });
    srv.engine.adapter = async () => { throw Error('A layout check must never invoke a model'); };
    try {
      const title = 'Gemini 带领 Codex · 合成布局验收';
      const root = srv.store.tx(() => srv.engine.create({ title, teamId: guidedId })).id;
      const guide = srv.store.need("SELECT id FROM runs WHERE root=? AND json_extract(spec,'$.key')='gemini'", root).id;
      const worker = srv.store.need("SELECT id FROM runs WHERE root=? AND json_extract(spec,'$.key')='codex'", root).id;
      await page.setViewportSize({ width, height });
      await page.route('**/api/call-options', route => route.fulfill({ json: { models: [], skills: [], source: 'controlled fixture', checked: new Date().toISOString() } }));
      await page.goto(srv.origin + '/#open=' + srv.bootstrap);
      const reopen = async () => { await page.getByRole('region', { name: '最近任务' }).getByRole('button', { name: title }).click(); await page.getByRole('button',{name:'过程控制',exact:true}).click(); await expect(page.getByRole('list', { name: '成员控制层级', exact: true })).toBeVisible(); };
      await reopen();
      const guideNode = page.locator('.agent-branch[data-run="' + guide + '"] > .agent-node');
      const child = page.locator('.agent-branch[data-run="' + guide + '"] > .agent-children > .agent-branch[data-run="' + worker + '"]');
      await expect(child).toHaveCount(1);
      const a = await guideNode.boundingBox(), b = await child.boundingBox();
      expect(b!.x).toBeGreaterThan(a!.x); expect(b!.y).toBeGreaterThan(a!.y);
      await expect(child).toContainText('配置关系');
      async function drag(name: string, dx: number, dy = 0) {
        const handle = page.getByRole('separator', { name, exact: true });
        const box = await handle.boundingBox(); expect(box).not.toBeNull();
        const x = box!.x + box!.width / 2, y = box!.y + box!.height / 2;
        await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 6 }); await page.mouse.up();
      }
      const beforeNav = await page.locator('.sidebar').evaluate(el => el.getBoundingClientRect().width);
      await drag('调整导航宽度', width > 1000 ? 40 : -12);
      await expect.poll(() => page.locator('.sidebar').evaluate((el, initial) => Math.abs(el.getBoundingClientRect().width - initial), beforeNav)).toBeGreaterThan(8);
      const beforeDetails = await page.locator('.process-inspector').evaluate(el => el.getBoundingClientRect().width);
      await drag('调整详情栏宽度', -30);
      await expect.poll(() => page.locator('.process-inspector').evaluate((el, initial) => el.getBoundingClientRect().width - initial, beforeDetails)).toBeGreaterThan(20);
      if (width > 1000) {
        const beforeMembers = await page.locator('.process-members').evaluate(el => el.getBoundingClientRect().width);
        await drag('调整成员栏宽度', 35);
        await expect.poll(() => page.locator('.process-members').evaluate((el, initial) => el.getBoundingClientRect().width - initial, beforeMembers)).toBeGreaterThan(20);
      }
      await page.locator('.process-compose > summary').click();
      await page.getByLabel('消息正文').fill('未发送的合成草稿');
      await page.getByRole('separator', { name: '调整聊天输入区高度', exact: true }).press('Home');
      const beforeHeight = await page.locator('.process-compose').evaluate(el => el.getBoundingClientRect().height);
      await drag('调整聊天输入区高度', 0, -30);
      await expect.poll(() => page.locator('.process-compose').evaluate((el, initial) => el.getBoundingClientRect().height - initial, beforeHeight)).toBeGreaterThan(10);
      await expect(page.getByLabel('消息正文')).toHaveValue('未发送的合成草稿');
      await page.getByLabel('消息正文').fill('');
      await expect(page.locator('.process-compose')).toHaveAttribute('open', '');
      const savedNav = await page.locator('.sidebar').evaluate(el => el.getBoundingClientRect().width);
      const savedDetails = await page.locator('.process-inspector').evaluate(el => el.getBoundingClientRect().width);
      await page.reload(); await reopen();
      await expect.poll(() => page.locator('.sidebar').evaluate(el => el.getBoundingClientRect().width)).toBe(savedNav);
      await expect.poll(() => page.locator('.process-inspector').evaluate(el => el.getBoundingClientRect().width)).toBe(savedDetails);
      await page.getByRole('separator', { name: '调整详情栏宽度', exact: true }).press('End');
      expect(await page.locator('.process-main').evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(259);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.getByRole('button', { name: '恢复面板默认尺寸', exact: true }).click();
      await expect.poll(() => page.locator('.process-inspector').evaluate(el => el.getBoundingClientRect().width)).toBe(314);
      await page.screenshot({ path: 'docs/evidence/hierarchy-' + width + '.png', animations: 'disabled' });
      if (width === 1440) { await page.getByRole('button', { name: '切换亮暗主题' }).click(); await page.screenshot({ path: 'docs/evidence/hierarchy-dark.png', animations: 'disabled' }); }
      expect(srv.store.all('SELECT id FROM model_turns')).toHaveLength(0);
      expect(srv.store.all('SELECT id FROM sessions WHERE native IS NOT NULL')).toHaveLength(0);
    } finally { await page.close(); await srv.close(); }
  });
