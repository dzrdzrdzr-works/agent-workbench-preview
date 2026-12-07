import { it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { accountHandoffPreview } from '../../packages/orchestrator/account-switch.ts';
import { cliEnv } from '../../packages/adapters/process.ts';
import { withAccount } from '../../packages/adapters/account-context.ts';
import { currentNativeConnections } from '../../packages/adapters/live-connections.ts';
import { execute, type Execute } from '../../packages/adapters/execute.ts';
const fresh = (adapter?: Execute) => { const s = new Store(mkdtempSync(join(tmpdir(),'aw-accounts-'))); return {s,w:new Workbench(s,adapter)}; };
async function until(w: Workbench, test: () => boolean) { for(let index=0;index<500;index++){w.tick();if(test())return;await new Promise(done=>setTimeout(done,10));}throw Error('Controlled account workflow did not finish'); }
it('账号环境在并发异步调用中相互隔离，不改原环境，也不继承原账号 API 凭据', async () => {
  const {s,w}=fresh(); const old=process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY='controlled-parent-credential';
  try {
    const a=s.tx(()=>w.command('account_create',{provider:'codex',name:'合成 A'})).id,b=s.tx(()=>w.command('account_create',{provider:'codex',name:'合成 B'})).id;
    const inspect=async(id:string)=>withAccount(w.accounts.runtime('codex',id),async()=>{await new Promise(done=>setTimeout(done,5));return cliEnv('codex');});
    const [first,second]=await Promise.all([inspect(a),inspect(b)]);
    expect(first.CODEX_HOME).not.toBe(second.CODEX_HOME);expect(first.CODEX_HOME).toContain(a);expect(second.CODEX_HOME).toContain(b);
    expect(first.OPENAI_API_KEY).toBeUndefined();expect(second.OPENAI_API_KEY).toBeUndefined();expect(process.env.OPENAI_API_KEY).toBe('controlled-parent-credential');
    expect(()=>s.tx(()=>w.command('account_create',{provider:'google',name:'must not pretend isolation'}))).toThrow();
  } finally {if(old===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=old;await w.close();s.close();}
});
it('换账号原子保留未处理消息及调用配置，旧派发失效，两个待处理回合都完成且预算不清零', async () => {
  const seen:any[]=[];const {s,w}=fresh(async turn=>{
    turn.session(turn.native??'controlled-'+turn.account!.id);turn.accountIdentity!({type:'controlled-account',email:'worker@example.invalid',authenticated:true});await turn.beforeDispatch?.();turn.dispatch();turn.accepted('controlled-turn-'+seen.length);
    seen.push(JSON.parse(turn.prompt.split('\n').at(-1)!));
    expect(turn.tool('submit','workbench_submit_task',{value:{summary:'confirmed controlled result'}}).ok).toBe(true);return{text:'controlled response'};
  });
  try {
    const account=s.tx(()=>w.command('account_create',{provider:'codex',name:'合成续接账号'})).id;
    await w.accounts.check('codex',account,async()=>({identity:{type:'controlled-account',email:'worker@example.invalid',authenticated:true}}));
    const root=s.tx(()=>w.create({title:'保持等待消息',members:[{key:'worker',provider:'codex',tools:['workbench_submit_task']}]})).id;
    s.tx(()=>w.launch(root));s.tx(()=>w.command('pause',{id:root}));
    const member=s.need("SELECT * FROM runs WHERE root=? AND kind='agent'",root),oldSession=s.need('SELECT * FROM sessions WHERE run=? AND active=1',member.id);
    s.tx(()=>w.command('message',{id:member.id,body:'必须保留的后续说明',call:{goal:'此调用的冻结目标'},attachments:[{name:'pending.txt',mimeType:'text/plain',data:Buffer.from('controlled pending attachment').toString('base64')}]}));
    const queued=s.all("SELECT * FROM outbox WHERE run=? AND state='queued'",member.id);expect(queued).toHaveLength(2);
    const preview=accountHandoffPreview(w,member.id,{account,includeHistory:true,artifacts:[]});
    const result=s.tx(()=>w.command('process_control',{root,action:'account_switch',targets:[{id:member.id,generation:1}],account,includeHistory:true,artifacts:[],digest:preview.digest,tree:w.process.tree(root),resume:true}));
    expect(result.results[0].state).toBe('confirmed');expect(result.results[0].result.generation).toBe(2);
    expect(s.need('SELECT active FROM sessions WHERE id=?',oldSession.id).active).toBe(0);
    for(const old of queued){const after=s.need('SELECT * FROM outbox WHERE id=?',old.id);expect(after.state).toBe('superseded');expect(after.fence).toBeGreaterThan(old.fence);}
    await until(w,()=>s.need('SELECT status FROM runs WHERE id=?',root).status==='succeeded');
    expect(seen).toHaveLength(2);expect(seen[1].message.body).toBe('必须保留的后续说明');expect(seen[1].call.goal).toBe('此调用的冻结目标');
    expect(seen[1].attachments).toHaveLength(1);expect(seen[1].attachments[0].name).toBe('pending.txt');
    expect(seen[0].continuation).toBeTruthy();expect(JSON.stringify(seen)).not.toContain('合成续接账号');
    expect(s.need('SELECT turns FROM budgets WHERE run=?',root).turns).toBe(2);
    expect(s.all("SELECT * FROM artifacts WHERE run=? AND status='accepted'",member.id)).toHaveLength(2);
    expect(JSON.stringify(s.events())).not.toContain('worker@example.invalid');
  } finally {await w.close();s.close();}
});
it('受控原版聊天只读预览后组队，原目录与会话编号保留，经真实本机工具代理完成双向消息', async () => {
  const base=mkdtempSync(join(tmpdir(),'aw-native-team-')),home=join(base,'native-default');mkdirSync(home);
  const previous={path:process.env.WORKBENCH_CODEX_PATH,home:process.env.CODEX_HOME};
  process.env.WORKBENCH_CODEX_PATH=resolve('tests/fixtures/account-codex/codex.js');process.env.CODEX_HOME=home;
  const s=new Store(join(base,'workbench')),w=new Workbench(s,execute);
  try {
    const list=await w.chatHistory.list(w.accounts.runtime('codex'));
    expect(list.items).toHaveLength(2);const [a,b]=list.items;
    const preview=await w.chatHistory.preview(w.accounts.runtime('codex'),a.handle);
    expect(JSON.stringify(preview)).not.toContain('hidden-reasoning-fixture');expect(JSON.stringify(preview)).not.toContain('never-transfer-fixture');
    expect(s.all('SELECT * FROM model_turns')).toHaveLength(0);expect(currentNativeConnections()).toHaveLength(0);
    expect(()=>s.tx(()=>w.command('native_team',{goal:'禁止伪造通信目标',confirmIdle:true,chats:[{handle:a.handle,name:'A',targets:['not-selected']},{handle:b.handle,name:'B',targets:[]}]}))).toThrow();
    expect(s.all('SELECT * FROM runs')).toHaveLength(0);
    const root=s.tx(()=>w.command('native_team',{goal:'受控聊天互相发消息并交付',leader:a.handle,confirmIdle:true,chats:[{handle:a.handle,name:'协调聊天',targets:[b.handle]},{handle:b.handle,name:'执行聊天',targets:[a.handle]}]})).id;
    expect(s.need('SELECT status FROM runs WHERE id=?',root).status).toBe('draft');expect(s.all('SELECT * FROM model_turns')).toHaveLength(0);
    expect(s.all('SELECT cwd FROM sessions').every(row=>row.cwd===realpathSync.native(a.cwd!))).toBe(true);
    s.tx(()=>w.launch(root));await until(w,()=>s.need('SELECT status FROM runs WHERE id=?',root).status==='succeeded');
    expect(s.all("SELECT * FROM operations WHERE tool IN ('workbench_request_work','workbench_send_message') AND state='confirmed'")).toHaveLength(2);
    expect(s.all("SELECT * FROM events WHERE type='provider.collaboration.bound'")).toHaveLength(3);
    const native=s.all('SELECT native FROM sessions WHERE active=1').map(row=>row.native).sort();expect(native).toEqual(['existing-a','existing-b']);
    const unused=s.tx(()=>w.create({title:'未派发的空连接恢复',members:[{key:'worker',provider:'codex',nativeMcpTools:true,tools:['workbench_submit_task']}]})).id;
    s.exec("UPDATE sessions SET native='empty-native' WHERE run IN (SELECT id FROM runs WHERE root=?)",unused);
    s.tx(()=>w.launch(unused));await until(w,()=>s.need('SELECT status FROM runs WHERE id=?',unused).status==='succeeded');
    expect(s.all("SELECT * FROM events WHERE root=? AND type='session.unused.restarted'",unused)).toHaveLength(1);
    expect(s.all("SELECT * FROM events WHERE root=? AND type='turn.dispatched'",unused)).toHaveLength(1);
  } finally {await w.close();s.close();if(previous.path===undefined)delete process.env.WORKBENCH_CODEX_PATH;else process.env.WORKBENCH_CODEX_PATH=previous.path;if(previous.home===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=previous.home;}
},20000);

it('错误身份不发出模型请求；过期世代和未知执行阻止账号切换',async()=>{
  let dispatched=0;const {s,w}=fresh(async turn=>{turn.session('controlled-identity');turn.accountIdentity!({type:'controlled-account',email:'different@example.invalid',authenticated:true});turn.dispatch();dispatched++;return{text:'must not happen'};});
  try{
    const account=s.tx(()=>w.command('account_create',{provider:'codex',name:'合成绑定身份'})).id;
    await w.accounts.check('codex',account,async()=>({identity:{type:'controlled-account',email:'expected@example.invalid',authenticated:true}}));
    const root=s.tx(()=>w.create({title:'验证身份边界',members:[{key:'worker',provider:'codex',accountProfile:account}]})).id;s.tx(()=>w.launch(root));
    await until(w,()=>w.running.size===0&&!!s.one("SELECT id FROM model_turns WHERE state='failed'"));
    expect(dispatched).toBe(0);expect(JSON.stringify(s.events())).not.toContain('different@example.invalid');
    const member=s.need("SELECT * FROM runs WHERE root=? AND kind='agent'",root),preview=accountHandoffPreview(w,member.id,{account,artifacts:[]});
    const stale=s.tx(()=>w.command('process_control',{root,action:'account_switch',targets:[{id:member.id,generation:999}],account,digest:preview.digest}));expect(stale.results[0].state).toBe('rejected');
    s.exec("UPDATE outbox SET state='unknown',until_ms=NULL WHERE run=?",member.id);s.exec("UPDATE runs SET status='unknown' WHERE id IN (?,?)",root,member.id);
    const blocked=s.tx(()=>w.command('process_control',{root,action:'account_switch',targets:[{id:member.id,generation:1}],account,digest:preview.digest}));expect(blocked.results[0].state).toBe('rejected');expect(s.all('SELECT * FROM sessions WHERE run=?',member.id)).toHaveLength(1);
  }finally{await w.close();s.close();}
});
