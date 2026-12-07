import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { drainEffects, exportIntent } from '../../packages/tools/effects.ts';
const [dir, phase, endpoint] = process.argv.slice(2);
const s = new Store(dir);
const w = new Workbench(s, async (spec) => {
  spec.session('controlled-session', 'fault-fixture');
  spec.dispatch();
  await fetch(endpoint, { method: 'POST', body: 'controlled-dispatch' });
  process.exit(83);
});
const root = s.tx(() => w.create({ title: '故障窗口', members: [{ key: 'A' }] })).id;
s.tx(() => w.launch(root));
if (phase === 'persisted') process.exit(81);
if (phase === 'sent') w.tick();
if (phase === 'effect') {
  const leaf = s.need('SELECT * FROM runs WHERE parent=?', root),
    ev = s.need('SELECT id FROM events WHERE run=?', leaf.id).id;
  const artifact = w.artifacts.publish(
    { root, run: leaf.id, generation: 1 },
    null as unknown as string,
    '交付结果',
    { summary: 'fixture' },
    ev,
    true,
  );
  s.tx(() => exportIntent(s, artifact.artifactId));
  drainEffects(s, 'fixture', () => process.exit(85));
}
