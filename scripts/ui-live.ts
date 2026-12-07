import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { id } from '../packages/storage/store.ts';
import { startService } from '../apps/runtime/server.ts';
import { receipt, verifyDemo } from './receipt.ts';
const flag = process.argv.indexOf('--providers');
if (flag !== -1 && process.argv[flag + 1]?.split(',').sort().join(',') !== 'codex,google')
  throw Error('本场景要求 codex,google 两条实际后端路径');
const dir = resolve('.local', 'ui-live-' + id());
mkdirSync(dir, { recursive: true });
const srv = await startService({ dir, web: resolve('dist/web') });
const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'msedge' } : {});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'zh-CN' });
try {
  await page.goto(srv.origin + '/#open=' + srv.bootstrap);
  await page.getByRole('button', { name: '任务', exact: true }).click();
  await page.getByRole('button', { name: '跨模型示例' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '预览启动计划' }).click();
  await dialog.getByRole('button', { name: '创建任务', exact: true }).click();
  await page.getByRole('button', { name: '启动', exact: true }).click();
  const root = srv.store.need('SELECT id FROM runs WHERE parent IS NULL').id;
  console.log('UI Run', root);
  const end = Date.now() + 480000;
  let cursor = 0;
  while (Date.now() < end) {
    await new Promise((ok) => setTimeout(ok, 1000));
    for (const e of srv.store.events(cursor, root)) {
      cursor = e.seq;
      if (
        ['tool.receipt', 'tool.denied', 'turn.failed', 'turn.unknown', 'team.collected'].includes(e.type)
      )
        console.log(e.seq, e.type, e.body.name ?? '', e.body.reason ?? '');
    }
    const states = srv.store.all('SELECT status FROM runs WHERE root=?', root);
    if (states[0].status === 'succeeded' || states.some((x) => ['failed', 'unknown'].includes(x.status)))
      break;
  }
  const result = receipt(srv.store, root);
  verifyDemo(result);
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
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify(result, null, 2));
  console.log('Verified UI → two providers → versioned team result → actual graphs', dir);
} finally {
  await browser.close();
  await srv.close();
}
