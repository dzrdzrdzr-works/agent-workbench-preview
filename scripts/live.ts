import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Store, id } from '../packages/storage/store.ts';
import { Workbench } from '../packages/orchestrator/workbench.ts';
import { demoSpec } from '../packages/domain/demo.ts';
async function main() {
  const tag = 'WB-' + id().slice(0, 8);
  const dir = resolve('.local', 'live-' + tag);
  mkdirSync(dir, { recursive: true });
  const store = new Store(dir),
    wb = new Workbench(store);
  let root = '';
  try {
    root = store.tx(() => wb.create(demoSpec(tag))).id;
    store.tx(() => wb.launch(root));
    wb.start();
    let seq = 0;
    console.log('Run ' + root + ' · ' + tag);
    const until = Date.now() + 8 * 60000;
    while (Date.now() < until) {
      await new Promise((ok) => setTimeout(ok, 1000));
      for (const e of store.events(seq, root)) {
        seq = e.seq;
        console.log(e.seq, e.type, e.body.name ?? '', e.body.reason ?? e.body.message ?? '');
      }
      const states = store.all('SELECT status FROM runs WHERE root=?', root).map((x) => x.status);
      if (states[0] === 'succeeded' || states.some((x) => ['failed', 'unknown', 'rework'].includes(x)))
        break;
      if (!wb.running.size && !store.one("SELECT 1 FROM outbox WHERE state='queued'")) break;
    }
    const turns = store.all(
      'SELECT t.id,t.native,t.state,t.session,t.model,s.provider FROM model_turns t JOIN sessions s ON t.session=s.id',
    );
    const messages = store.all(
      'SELECT m.id,m.kind,m.reply_to,m.sender,m.recipient,d.state FROM messages m JOIN message_deliveries d ON d.message=m.id',
    );
    const sessions = store.all('SELECT id,native,provider,model FROM sessions');
    const status = store.need('SELECT status FROM runs WHERE id=?', root).status;
    const result = {
      tag,
      root,
      status,
      turns,
      messages,
      sessions,
      artifacts: store.all('SELECT id,hash,version,status FROM artifacts'),
      receipts: store.all('SELECT id,native,tool,state FROM operations'),
      events: store.need('SELECT count(*) n FROM events').n,
    };
    writeFileSync(join(dir, 'receipt.json'), JSON.stringify(result, null, 2));
    console.log('receipt ' + join(dir, 'receipt.json'));
    const requests = messages.filter((m) => m.kind === 'request'),
      replies = messages.filter((m) => m.kind === 'reply');
    const chains = requests.every((m) =>
      replies.some((r) => r.reply_to === m.id && r.sender === m.recipient && r.recipient === m.sender),
    );
    if (
      status !== 'succeeded' ||
      !chains ||
      requests.length < 3 ||
      new Set(sessions.filter((s) => s.native).map((s) => s.native)).size < 3 ||
      !turns.some((t) => t.provider === 'google' && t.state === 'completed')
    )
      process.exitCode = 1;
  } finally {
    await wb.close();
    store.close();
  }
}
if (process.argv[1]?.endsWith('live.ts')) await main();
