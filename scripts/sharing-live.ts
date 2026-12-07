import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { Store, id } from '../packages/storage/store.ts';
import { Workbench } from '../packages/orchestrator/workbench.ts';
import { receipt } from './receipt.ts';
const dir = resolve('.local', 'sharing-' + id()),
  s = new Store(dir),
  w = new Workbench(s);
const tag = 'A-PRIVATE-' + id();
const cmd = (a: string, d: any) => s.tx(() => w.command(a, d));
async function wait(f: () => boolean) {
  const end = Date.now() + 150000;
  while (!f()) {
    if (Date.now() > end) throw Error('共享场景超时');
    await new Promise((ok) => setTimeout(ok, 250));
  }
}
try {
  const root = cmd('create', {
    title: '选择字段验证',
    strategy: 'parallel',
    inputs: { privateNote: tag, units: 7 },
    members: [
      {
        key: 'A',
        name: '输入持有者',
        provider: 'codex',
        inputKeys: ['privateNote', 'units'],
        goal: 'Independently register receipt of the inputs by calling workbench_submit_task with {summary:"checked"}. Do not send anyone any message.',
      },
      {
        key: 'B',
        name: '定向接收者',
        provider: 'google',
        goal: 'On the initial assignment use workbench_report_progress with body "ready" and finish this turn WITHOUT submitting. On a subsequent approved_fields message call workbench_submit_task with summary equal to the received units. No other communication.',
      },
    ],
  }).id;
  const members = s.all(
    'SELECT r.id,r.name,ss.cwd,ss.id AS session FROM runs r JOIN sessions ss ON ss.run=r.id WHERE r.parent=? ORDER BY r.rowid',
    root,
  );
  const [a, b] = members;
  mkdirSync(a.cwd, { recursive: true });
  writeFileSync(join(a.cwd, 'only-a.txt'), tag);
  cmd('start', { id: root });
  w.start();
  await wait(() => s.need('SELECT status FROM runs WHERE id=?', b.id).status === 'waiting_input');
  const first = s.need(
    'SELECT manifest FROM model_turns WHERE session=? ORDER BY rowid LIMIT 1',
    b.session,
  ).manifest;
  assert.deepEqual(JSON.parse(first).inputs, {});
  assert.ok(!first.includes(tag));
  assert.notEqual(a.cwd, b.cwd);
  assert.ok(!existsSync(join(b.cwd, 'only-a.txt')));
  cmd('share', { from: a.id, to: b.id, keys: ['units'] });
  await wait(() => s.need('SELECT status FROM runs WHERE id=?', root).status === 'succeeded');
  const second = s.need(
    'SELECT manifest FROM model_turns WHERE session=? ORDER BY rowid DESC LIMIT 1',
    b.session,
  ).manifest;
  assert.deepEqual(JSON.parse(JSON.parse(second).message.body), { units: 7 });
  assert.ok(!second.includes(tag));
  const evidence = {
    run: receipt(s, root),
    firstBKeys: [],
    selectedKeys: ['units'],
    received: { units: 7 },
    privateMarkerInBInputs: false,
    privateFileInBWorkdir: false,
    providerInternalContext: 'unobserved',
  };
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify(evidence, null, 2));
  console.log('Verified explicit input sharing', dir);
} finally {
  await w.close();
  s.close();
}
