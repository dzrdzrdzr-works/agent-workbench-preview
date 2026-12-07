import { it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type Row } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';

const fresh = () => new Store(mkdtempSync(join(tmpdir(), 'aw-routes-')));
const members = [{ key: 'A', targets: ['B', 'C'], broadcast: true }, { key: 'B', targets: ['A'] }, { key: 'C' }, { key: 'D' }];
async function drain(w: Workbench) {
  for (let i = 0; i < 10; i++) {
    w.tick();
    if (!w.running.size) break;
    await Promise.all([...w.running.values()].map(h => h.done));
  }
}

it('真实队列按发送者展开广播，重复工具回执去重，禁止越界和未授权广播', async () => {
  const s = fresh(), receipts: Row[] = [];
  const w = new Workbench(s, async t => {
    const m = JSON.parse(t.prompt.split('\n').at(-1)!);
    t.session(m.member, 'controlled'); t.dispatch(); t.accepted('turn-' + m.message.id);
    if (m.member === 'A') {
      const send = (key: string, to: string, alsoTo?: string[]) =>
        t.tool(key, 'workbench_send_message', { to, body: '请核对', ...(alsoTo ? { alsoTo } : {}) });
      receipts.push(send('outside', 'B', ['D']), send('broadcast', '@all'), send('broadcast', '@all'));
    }
    if (m.member === 'B') {
      receipts.push(t.tool('denied', 'workbench_send_message', { to: '@all', body: '禁止广播' }));
    }
    t.tool('submit', 'workbench_submit_task', { value: { summary: m.member } });
    return { text: 'controlled' };
  });
  try {
    const root = w.create({ title: '受控通信', members, strategy: 'coordinator' });
    w.launch(root.id);
    await drain(w);
    expect(receipts.map(x => x.ok)).toEqual([false, true, true, false]);
    expect(receipts[1].deliveries.map((d: Row) => d.to)).toEqual(['B','C']);
    expect(receipts[2].deliveries).toEqual(receipts[1].deliveries);
    expect(w.state().deliveries.filter((x: Row) => x.batch)).toHaveLength(2);
    expect(s.all("SELECT id FROM messages WHERE body='请核对'")).toHaveLength(2);
    expect(s.all("SELECT id FROM messages WHERE body='禁止广播'")).toHaveLength(0);
  } finally { await w.close(); s.close(); }
});

it('指定成员广播须有实际工具回执，排队后扩大权限不会扩大原请求名单', async () => {
  const s = fresh(), receipts: Row[] = [];
  const w = new Workbench(s, async t => {
    const m = JSON.parse(t.prompt.split('\n').at(-1)!);
    t.session(m.member, 'controlled'); t.dispatch(); t.accepted('turn-' + m.message.id);
    if (m.member === 'A') {
      receipts.push(t.tool('expanded', 'workbench_send_message', {to:'@all',body:'超出请求范围'}));
      receipts.push(t.tool('selected', 'workbench_send_message', {to:'B',alsoTo:['C'],body:'按原名单广播'}));
    }
    t.tool('submit','workbench_submit_task',{value:{summary:m.member}});
    return {text:'controlled'};
  });
  try {
    const root = w.create({title:'锁定本次收件人',members,strategy:'manual'});
    const a = (w.state().runs as Row[]).find(m => m.parent === root.id)!;
    w.command('message',{id:a.id,body:'请分析',broadcastTargets:['B','C']});
    expect(s.all('SELECT id FROM messages')).toHaveLength(1);
    w.command('change_routes',{id:root.id,changes:[{id:a.id,generation:a.generation,contract:a.spec.contractHash,
      targets:['B','C','D'],broadcast:true}]});
    w.launch(root.id);
    await drain(w);
    expect(receipts.map(r => r.ok)).toEqual([false,true]);
    expect(receipts[1].deliveries.map((d:Row) => d.to)).toEqual(['B','C']);
    expect(s.all('SELECT sender FROM messages WHERE sender IS NOT NULL')).toEqual([{sender:a.id},{sender:a.id}]);
  } finally { await w.close(); s.close(); }
});

it('一名收件人不可投递时整组回滚，预算不重复扣减', async () => {
  const s = fresh(), w = new Workbench(s);
  try {
    const root = w.create({ title: '原子投递', members });
    const [a,b,c] = s.all('SELECT * FROM runs WHERE parent=? ORDER BY rowid', root.id);
    s.exec("UPDATE runs SET status='cancelled' WHERE id=?", c.id);
    expect(() => w.router.sendPeers('@all', [], '原子群发', 'message',
      { sender:a, parent:s.need('SELECT id FROM events WHERE run=?', a.id).id, turn:'controlled', hop:1 })).toThrow();
    expect(() => w.command('message_many', { id:root.id, recipients:[b.id,c.id], body:'人工群发' })).toThrow();
    expect(s.all('SELECT id FROM messages')).toHaveLength(0);
    expect(s.need('SELECT messages FROM budgets WHERE run=?', root.id).messages).toBe(0);
    expect(s.all("SELECT id FROM events WHERE type='message.group'")).toHaveLength(0);
  } finally { await w.close(); s.close(); }
});

it('改线冻结新世代并保留待发消息，旧配置与活动回合不能覆盖，手动组启动可接收草稿群发', async () => {
  const s = fresh(), w = new Workbench(s);
  try {
    const root = w.create({ title: '重连', members, strategy:'manual' });
    const [a,b] = (w.state().runs as Row[]).filter(r => r.parent === root.id);
    w.command('message_many', { id:root.id, recipients:[a.id,b.id], body:'草稿内投递' });
    const change = { id:a.id, generation:a.generation, contract:a.spec.contractHash, targets:['C'], broadcast:false };
    const save = (c: Row) => w.command('change_routes', { id:root.id, changes:[c] });
    save(change);
    expect(() => save(change)).toThrow();
    const next = (w.state().runs as Row[]).find(r => r.id === a.id)!;
    expect(next.spec.targets).toEqual(['C']);
    expect(next.generation).toBe(2);
    expect(JSON.parse(s.need('SELECT spec FROM generations WHERE run=? AND generation=1', a.id).spec).targets).toEqual(['B','C']);
    expect(w.queue.claim()).toBeUndefined();
    w.launch(root.id);
    const job = w.queue.claim()!;
    expect(job.run).toBe(a.id);
    expect(job.generation).toBe(2);
    expect(() => save({ ...change, generation:2, contract:next.spec.contractHash, targets:['D'] })).toThrow(/当前回合/);
    expect(w.state().deliveries).toHaveLength(2);
  } finally { await w.close(); s.close(); }
});

it('入口可以把验收后的结果自动交给两人，提前收到的消息不能绕过依赖', async () => {
  const s = fresh(), seen: Row[] = [];
  const w = new Workbench(s, async t => {
    const m = JSON.parse(t.prompt.split('\n').at(-1)!);
    seen.push(m);
    t.session(m.member, 'controlled'); t.dispatch(); t.accepted('turn-' + m.message.id);
    t.tool('submit', 'workbench_submit_task', { value: { summary: '交付 ' + m.member } });
    return { text:'controlled' };
  });
  try {
    const root = w.create({ title:'交付后自动广播', strategy:'coordinator',
      members:[{key:'A'}, {key:'B',needs:['A']}, {key:'C',needs:['A']}] });
    w.launch(root.id);
    const b = s.need("SELECT id,status FROM runs WHERE parent=? AND name='B'",root.id);
    expect(b.status).toBe('waiting_dependency');
    w.command('message',{id:b.id,body:'收到交付后请复核'});
    await drain(w);
    expect(seen.map(m => m.member)).toEqual(['A','B','C']);
    for (const m of seen.slice(1)) expect(m.dependencies[0]).toMatchObject({member:'A',value:{summary:'交付 A'}});
  } finally { await w.close(); s.close(); }
});

it('两人交叉分析先独立，再互查，最后保留未解决项，普通消息不能绕过阶段', async () => {
  const s = fresh(), seen: Row[] = [];
  const w = new Workbench(s, async t => {
    const m = JSON.parse(t.prompt.split('\n').at(-1)!);
    seen.push(m);
    t.session(m.member, 'controlled'); t.dispatch(); t.accepted('turn-' + m.member);
    const value = Object.fromEntries(m.outputSchema.required.map((k: string) =>
      [k, k === 'summary' ? m.member : k === 'unresolved' ? ['仍缺少实测'] : []]));
    t.tool('submit', 'workbench_submit_task', { value });
    return { text: 'controlled' };
  });
  try {
    const root = w.create({ title:'同一问题', analysisLead:'B', members:members.slice(0,2) });
    w.launch(root.id);
    await drain(w);
    expect(seen.map(m => m.dependencies.length)).toEqual([0,0,2,2,4]);
    expect(seen.every(m => !m.allowedRecipients.length && !m.messaging.broadcast && !m.allowedTools.includes('workbench_send_message'))).toBe(true);
    expect(seen[2].dependencies.map((d:Row) => d.value.summary).sort()).toEqual(['initial_1','initial_2']);
    const result = w.artifact(s.need("SELECT id FROM artifacts WHERE run=? AND status='accepted'", root.id).id);
    expect(result.results.at(-1).value.unresolved).toEqual(['仍缺少实测']);
    expect(s.need('SELECT status FROM runs WHERE id=?', root.id).status).toBe('succeeded');
  } finally { await w.close(); s.close(); }
});
