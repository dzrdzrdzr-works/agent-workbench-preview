import { Store, type Row } from '../packages/storage/store.ts';
import { writeFileSync } from 'node:fs';
export function receipt(s: Store, root: string) {
  const runs = s.all('SELECT id,name,status FROM runs WHERE root=?', root);
  const events = s.events(0, root, 10000);
  const sessions = s.all(
    'SELECT s.id,s.provider,s.native,s.model FROM sessions s JOIN runs r ON r.id=s.run WHERE r.root=?',
    root,
  );
  const turns = s.all(
    'SELECT t.id,t.native,t.session,t.model,t.state FROM model_turns t JOIN sessions s ON t.session=s.id JOIN runs r ON r.id=s.run WHERE r.root=?',
    root,
  );
  const messages = s.all(
    'SELECT id,kind,reply_to,sender,recipient,event FROM messages WHERE root=?',
    root,
  );
  const receipts = events
    .filter((e) => e.type === 'tool.receipt' || e.type === 'tool.denied')
    .map((e) => ({ id: e.id, turn: e.turn, tool: e.body.name, ok: e.body.ok }));
  const artifacts = s.all(
    'SELECT a.id,a.hash,a.version,a.status,a.event FROM artifacts a JOIN runs r ON a.run=r.id WHERE r.root=?',
    root,
  );
  return {
    root,
    runs,
    sessions,
    turns,
    messages,
    receipts,
    artifacts,
    events: events.map((e) => ({
      seq: e.seq,
      id: e.id,
      type: e.type,
      run: e.run,
      turn: e.turn,
      parents: e.parents,
      observed: e.observed,
    })),
  };
}
export function verifyDemo(r: ReturnType<typeof receipt>) {
  const requests = r.messages.filter((m) => m.kind === 'request');
  const replies = r.messages.filter((m) => m.kind === 'reply');
  const pairs = requests.every((m) =>
    replies.some((a) => a.reply_to === m.id && a.recipient === m.sender && a.sender === m.recipient),
  );
  const a = r.runs.find((x) => x.name === '任务协调'),
    b = r.runs.find((x) => x.name === '独立计算'),
    c = r.runs.find((x) => x.name === '结果复核');
  const proven = (t: Row) => !!t.native && t.state === 'completed';
  if (
    r.runs[0].status !== 'succeeded' ||
    !pairs ||
    requests.filter((m) => m.sender === a?.id && m.recipient === b?.id).length < 2 ||
    !requests.some((m) => m.recipient === c?.id) ||
    new Set(r.sessions.map((s) => s.native).filter(Boolean)).size < 3 ||
    !r.turns.every(proven) ||
    !r.sessions.some((s) => s.provider === 'google' && r.turns.some((t) => t.session === s.id))
  )
    throw Error('真实闭环证据不满足');
}
if (process.argv[1]?.endsWith('receipt.ts')) {
  const store = new Store(process.argv[2]);
  try {
    const r = receipt(store, process.argv[3]);
    verifyDemo(r);
    writeFileSync(process.argv[4], JSON.stringify(r, null, 2));
    console.log(
      r.turns.length +
        ' turns / ' +
        r.sessions.length +
        ' sessions / ' +
        r.receipts.length +
        ' receipts',
    );
  } finally {
    store.close();
  }
}
