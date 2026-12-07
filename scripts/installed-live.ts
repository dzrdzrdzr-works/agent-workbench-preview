import { _electron as electron } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, id } from '../packages/storage/store.ts';
import { receipt, verifyDemo } from './receipt.ts';
const exe = resolve(process.argv[2] ?? 'release/win-unpacked/Agent Workbench.exe');
const vendor = resolve('.local/bin/agy.exe');
const dir = resolve('.local', 'ui-live-' + id());
mkdirSync(dir, { recursive: true });
const app = await electron.launch({
  executablePath: exe,
  args: [],
  cwd: dirname(exe),
  env: { ...process.env, WORKBENCH_DATA_DIR: dir, WORKBENCH_SHELL_DATA: join(dir, 'shell') },
  timeout: 45000,
});
let root = '',
  database: DatabaseSync | undefined;
try {
  const page = await app.firstWindow();
  await page.getByRole('heading', { name: '工作台', exact: true }).waitFor();
  if (existsSync(vendor)) {
    await page.getByRole('button', { name: '连接与设置', exact: true }).click();
    const card = page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name: 'Antigravity ACP', exact: true }) });
    await card.getByText('执行器路径', { exact: true }).click();
    await card.getByLabel('原版 CLI 绝对路径').fill(vendor);
    await card.getByRole('button', { name: '保存路径' }).click();
    await page.waitForFunction(async () => {
      const state = await (await fetch('/api/state')).json();
      return state.events.some((e: { type: string }) => e.type === 'provider.location');
    });
  }
  await page.getByRole('button', { name: '任务', exact: true }).click();
  await page.getByRole('button', { name: '跨模型示例' }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('button', { name: '预览启动计划' }).click();
  await form.getByRole('button', { name: '创建任务', exact: true }).click();
  await page.getByRole('button', { name: '启动', exact: true }).click();
  database = new DatabaseSync(join(dir, 'workbench.sqlite'), { readOnly: true });
  root = String(database.prepare('SELECT id FROM runs WHERE parent IS NULL').get()?.id);
  console.log('Installed Windows Run', root);
  let cursor = 0;
  const until = Date.now() + 480000;
  while (Date.now() < until) {
    await new Promise((ok) => setTimeout(ok, 800));
    for (const ev of database
      .prepare('SELECT seq,type FROM events WHERE seq>? ORDER BY seq')
      .all(cursor)) {
      cursor = Number(ev.seq);
      if (
        [
          'tool.receipt',
          'session.open.retry',
          'tool.denied',
          'team.collected',
          'turn.failed',
          'turn.unknown',
        ].includes(String(ev.type))
      )
        console.log(cursor, ev.type);
    }
    const states = database
      .prepare('SELECT status,reason FROM runs WHERE root=? ORDER BY rowid')
      .all(root);
    if (states[0].status === 'succeeded') break;
    if (states.some((x) => ['failed', 'unknown'].includes(String(x.status))))
      throw Error('安装版验证未交付：' + states.find((x) => x.reason)?.reason);
  }
  if (database.prepare('SELECT status FROM runs WHERE id=?').get(root)?.status !== 'succeeded')
    throw Error('安装版真实运行未在时限内完成');
  await page.getByRole('button', { name: '活动', exact: true }).click();
  await page.getByRole('button', { name: '实际因果图' }).click();
  await page.locator('.react-flow__node').first().waitFor();
  await page.locator('.graph').screenshot({ path: join(dir, 'causal.png') });
  await page.getByRole('button', { name: '时间线', exact: true }).click();
  await page.locator('.lane .segment').first().waitFor();
  await page
    .getByRole('heading', { name: '成员泳道' })
    .locator('../..')
    .screenshot({ path: join(dir, 'lanes.png') });
} finally {
  database?.close();
  await app.close();
}
const s = new Store(dir);
try {
  const result = receipt(s, root);
  verifyDemo(result);
  const identity = s
    .all("SELECT body FROM events WHERE type='provider.identity'")
    .map((v) => JSON.parse(v.body));
  if (!identity.some((v) => v.provider === 'OpenAI') || !identity.some((v) => v.provider === 'Google'))
    throw Error('缺少提供方身份回执');
  const build = JSON.parse(
    readFileSync(join(dirname(exe), 'resources', 'workbench', 'build-info.json'), 'utf8'),
  );
  writeFileSync(
    join(dir, 'receipt.json'),
    JSON.stringify({ ...result, build, identities: identity }, null, 2),
  );
  console.log('Verified installed product', dir, build.sourceCommit);
} finally {
  s.close();
}
