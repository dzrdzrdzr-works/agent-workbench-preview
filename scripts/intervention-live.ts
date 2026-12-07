import { Store, id } from '../packages/storage/store.ts';
import { Workbench } from '../packages/orchestrator/workbench.ts';
import { receipt } from './receipt.ts';
import { resolve, join } from 'node:path';
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const dir = resolve('.local', 'intervention-' + id()),
  s = new Store(dir),
  w = new Workbench(s);
const cmd = (a: string, d: any) => s.tx(() => w.command(a, d));
async function until(f: () => unknown, time = 110000) {
  const end = Date.now() + time;
  while (Date.now() < end) {
    if (f()) return;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  throw Error('条件超时');
}
try {
  const root = cmd('create', {
    title: '交接与历史分支验证',
    inputs: { note: 'ONLY-FIRST-INSTANCE' },
    members: [
      {
        key: 'A',
        provider: 'codex',
        inputKeys: ['note'],
        goal: 'On initial assignment call workbench_publish_artifact named handoff with value {units:7}, then finish this turn without submitting. For subsequent messages follow the current message instructions.',
      },
    ],
  }).id;
  cmd('start', { id: root });
  w.start();
  const leaf = s.need('SELECT * FROM runs WHERE parent=?', root);
  await until(() => s.one("SELECT id FROM runs WHERE id=? AND status='waiting_input'", leaf.id));
  const handoff = s.need("SELECT * FROM artifacts WHERE name='handoff'");
  cmd('message', {
    id: leaf.id,
    body: 'Draft a detailed section on the seven units, using only the supplied facts.',
  });
  await until(() => s.need("SELECT count(*) n FROM events WHERE type='provider.accepted'").n >= 2);
  cmd('pause', { id: root });
  cmd('stop', { id: leaf.id });
  await until(() => s.need('SELECT status FROM runs WHERE id=?', leaf.id).status === 'cancelled');
  cmd('replace', {
    id: leaf.id,
    provider: 'google',
    artifacts: [handoff.id],
    goal: 'Use the selected handoff value. Submit {summary:"7 units"} with workbench_submit_task and finish.',
  });
  cmd('resume', { id: root });
  await until(
    () =>
      s.need('SELECT status FROM runs WHERE id=?', root).status === 'succeeded' ||
      s.need('SELECT status FROM runs WHERE id=?', leaf.id).status === 'failed',
  );
  if (s.need('SELECT status FROM runs WHERE id=?', leaf.id).status === 'failed') {
    const last = s.need('SELECT * FROM model_turns ORDER BY rowid DESC LIMIT 1');
    assert.equal(last.native, null);
    assert.ok(!s.one("SELECT id FROM events WHERE turn=? AND type='turn.dispatched'", last.id));
    console.log('Retrying a confirmed failure before provider dispatch');
    cmd('replace', {
      id: leaf.id,
      provider: 'google',
      artifacts: [handoff.id],
      goal: 'Submit the selected seven units using workbench_submit_task.',
    });
    await until(() => s.need('SELECT status FROM runs WHERE id=?', root).status === 'succeeded');
  }
  const last = s.need('SELECT * FROM model_turns ORDER BY rowid DESC LIMIT 1');
  assert.ok(last.manifest.includes(handoff.hash));
  assert.ok(!last.manifest.includes('ONLY-FIRST-INSTANCE'));
  const old = receipt(s, root);
  const before = s.need('SELECT count(*) n FROM model_turns').n;
  const tools = s.need('SELECT count(*) n FROM operations').n;
  s.events(0, root);
  assert.equal(s.need('SELECT count(*) n FROM model_turns').n, before);
  assert.equal(s.need('SELECT count(*) n FROM operations').n, tools);
  const fork = cmd('branch', { id: root, event: last.event });
  await until(() => s.need('SELECT status FROM runs WHERE id=?', fork.id).status === 'succeeded');
  const after = receipt(s, root);
  assert.deepEqual(old, after);
  const proof = {
    original: old,
    branch: receipt(s, fork.id),
    replayAdditionalTurns: 0,
    replayAdditionalTools: 0,
    selectedHandoff: handoff.id,
    oldPrivateFieldInReplacement: false,
  };
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify(proof, null, 2));
  console.log('Verified pause → active cancellation → selected replacement → replay → real branch', dir);
} finally {
  await w.close();
  s.close();
}
