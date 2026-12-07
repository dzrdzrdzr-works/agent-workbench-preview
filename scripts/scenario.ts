import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { Store, id, type Row } from '../packages/storage/store.ts';
import { Workbench } from '../packages/orchestrator/workbench.ts';
import { receipt } from './receipt.ts';
export async function scenario(
  name: string,
  prepare: (w: Workbench) => Row,
  check: (s: Store, root: string) => void,
) {
  const dir = resolve('.local', name + '-' + id());
  mkdirSync(dir, { recursive: true });
  const s = new Store(dir),
    w = new Workbench(s);
  try {
    const root = s.tx(() => w.create(prepare(w))).id;
    s.tx(() => w.launch(root));
    w.start();
    console.log(name, root);
    let seq = 0;
    const until = Date.now() + 420000;
    while (Date.now() < until) {
      await new Promise((ok) => setTimeout(ok, 1000));
      for (const e of s.events(seq, root)) {
        seq = e.seq;
        if (
          ['turn.failed', 'tool.denied', 'turn.unknown', 'turn.completed', 'team.collected'].includes(
            e.type,
          )
        )
          console.log(e.type, e.body.reason ?? e.body.code ?? '');
      }
      if (s.need('SELECT status FROM runs WHERE id=?', root).status === 'succeeded') break;
      if (!w.running.size && !s.one("SELECT 1 FROM outbox WHERE state='queued'")) break;
    }
    check(s, root);
    const r = receipt(s, root);
    writeFileSync(join(dir, 'receipt.json'), JSON.stringify(r, null, 2));
    console.log('Verified', join(dir, 'receipt.json'), r.turns.length + ' turns');
    return dir;
  } finally {
    await w.close();
    s.close();
  }
}
