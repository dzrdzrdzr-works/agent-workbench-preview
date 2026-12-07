import { expect,it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store,type Row } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { defaultPhases } from '../../packages/contracts/communication.ts';
import type { TurnSpec } from '../../packages/adapters/execute.ts';

function harness(handle:(m:Row,t:TurnSpec)=>void){
  const dir=mkdtempSync(join(tmpdir(),'aw-rules-')),s=new Store(dir),seen:Row[]=[];
  const w=new Workbench(s,async t=>{
    const m=JSON.parse(t.prompt.split('\n').at(-1)!);
    seen.push(m);t.session(t.native ?? m.member,'controlled');t.dispatch();t.accepted('turn-'+m.message.id);
    handle(m,t);return {text:'controlled '+m.member};
  });
  async function drain(){
    for(let i=0;i<24;i++){
      w.tick();
      if(!w.running.size)break;
      await Promise.all([...w.running.values()].map(h=>h.done));
    }
  }
  const member=(key:string)=>s.need("SELECT * FROM runs WHERE json_extract(spec,'$.key')=?",key);
  return {s,w,seen,drain,member,dir,close:async()=>{await w.close();s.close();}};
}
const submit=(t:TurnSpec,summary:string)=>t.tool('submit','workbench_submit_task',{value:{summary}});
const report=(m:Row,extra:Row={})=>({...Object.fromEntries(m.outputSchema.required.map((k:string)=>[k,k==='summary'?'private-'+m.member:[]])),...extra});

it('按组广播分别抄送、必答、无需回复，等待后只汇总一次，抄送下次调用才可见',async()=>{
  const receipts:Row[]=[];
  const h=harness((m,t)=>{
    if(m.member==='A' && m.stage==='assignment'){
      receipts.push(t.tool('ask','workbench_send_message',{to:'#组一',body:'同一问题'}));
      receipts.push(submit(t,'不能提前交付'));
    }else submit(t,'答复-'+m.member);
  });
  try{
    const root=h.w.create({title:'分工',strategy:'coordinator',members:[
      {key:'A',broadcast:true,targets:['B','C','D','E'],links:{B:{mode:'required'},C:{mode:'copy',channel:'旁听'},D:{mode:'work'},E:{mode:'required'}}},
      ...['B','C','D','E'].map(key=>({key,groups:['组一']})),{key:'F',groups:['组一']},
    ]});
    h.w.launch(root.id);await h.drain();
    expect(receipts[0].deliveries).toHaveLength(4);
    expect(receipts[1].code).toBe('WAITING_FOR_REPLIES');
    expect(h.seen.map(m=>m.member)).toEqual(['A','B','D','E','A']);
    expect(h.seen.at(-1)!.returnedAnswers.map((v:Row)=>v.answer).sort()).toEqual(['答复-B','答复-E']);
    expect(h.s.need("SELECT state FROM mail WHERE mode='copy'").state).toBe('copied');
    expect(h.s.all('SELECT id FROM outbox WHERE run=?',h.member('C').id)).toHaveLength(0);
    h.w.command('message',{id:h.member('C').id,body:'现在处理'});await h.drain();
    expect(h.seen.at(-1)!.copiedMessages[0]).toMatchObject({body:'同一问题',channel:'旁听'});
    expect(h.s.need("SELECT state FROM mail WHERE mode='copy'").state).toBe('seen');
  }finally{await h.close();}
});

it('单次授权与条件投递只给证据，原消息和未选结论不会进入接收者输入',async()=>{
  const receipts:Row[]=[];
  const h=harness((m,t)=>{
    if(m.member==='A'){
      t.tool('publish','workbench_publish_artifact',{name:'依据',value:{summary:'HIDDEN-OPINION',evidence:['raw-73'],disagreements:[]}});
      for(const [i,to] of ['B','B','C'].entries())receipts.push(t.tool('send'+i,'workbench_send_message',{to,body:'HIDDEN-BODY'}));
    }
    submit(t,'ok');
  });
  try{
    const r=h.w.create({title:'分离',strategy:'coordinator',members:[
      {key:'A',targets:['B','C'],links:{B:{once:true,fields:['evidence']},C:{condition:'dispute'}}},{key:'B'},{key:'C'},
    ]});h.w.launch(r.id);await h.drain();
    expect(receipts[0].ok).toBe(true);expect(receipts[1].code).toBe('ROUTE_LIMIT');expect(receipts[2].skipped).toBe(true);
    expect(h.seen.map(m=>m.member)).toEqual(['A','B']);
    expect(JSON.stringify(h.seen[1])).toContain('raw-73');
    expect(JSON.stringify(h.seen[1])).not.toContain('HIDDEN');
  }finally{await h.close();}
});

it('必答拒绝反向等待环，明确回复只授权本条，普通主动联系继续被拒绝',async()=>{
  const got:Row[]=[];
  const h=harness((m,t)=>{
    if(m.member==='A' && m.stage==='assignment'){t.tool('ask','workbench_send_message',{to:'B',body:'核对'});return;}
    if(m.member==='B'){
      got.push(t.tool('reverse','workbench_send_message',{to:'A',body:'等你先答'}));
      got.push(t.tool('reply','workbench_reply',{reply_to:m.message.id,body:'只回复这次'}));
      got.push(t.tool('duplicate','workbench_reply',{reply_to:m.message.id,body:'第二次'}));
    }
    submit(t,'完成');
  });
  try{
    const r=h.w.create({title:'等待',strategy:'coordinator',members:[
      {key:'A',targets:['B'],links:{B:{mode:'required'}}},{key:'B',targets:['A'],links:{A:{mode:'required'}}},
    ]});h.w.launch(r.id);await h.drain();
    expect(got[0].code).toBe('WAIT_CYCLE');expect(got[1].ok).toBe(true);expect(got[2].ok).toBe(false);
    expect(h.seen.at(-1)!.returnedAnswers[0].answer).toBe('只回复这次');
  }finally{await h.close();}
});

for(const disputed of [true,false])it('阶段隔离、材料裁剪及可选验证，分歧='+disputed,async()=>{
  const h=harness((m,t)=>{t.tool('submit','workbench_submit_task',{value:report(m,{
    disagreements:disputed && m.member.startsWith('p2_')?['核对数据']:[],evidence:['raw-'+m.member],
  })});});
  try{
    const phases=defaultPhases(['A','B'],'A');
    phases[1].inputs.forEach(x=>{x.rule.fields=['evidence'];});
    const r=h.w.create({title:'阶段',analysisLead:'A',phases,members:[{key:'A'},{key:'B'}]});
    h.w.launch(r.id);await h.drain();
    expect(h.seen).toHaveLength(disputed?7:5);
    expect(h.seen[0].dependencies).toEqual([]);
    expect(h.seen[2].dependencies).toHaveLength(2);
    expect(JSON.stringify(h.seen[2])).not.toContain('private-p1');
    expect(h.seen.at(-1)!.member).toBe('p4_A');
    expect(h.seen.at(-1)!.dependencies).toHaveLength(disputed?6:4);
    expect(h.s.need('SELECT status FROM runs WHERE id=?',r.id).status).toBe('succeeded');
  }finally{await h.close();}
});

it('没有新增证据时停在审批，批准后才交付',async()=>{
  const h=harness((m,t)=>{t.tool('submit','workbench_submit_task',{value:{summary:'结果',evidence:['同一来源']}});});
  try{
    const r=h.w.create({title:'核对',members:[{key:'A'},{key:'B',needs:['A'],pauseWithoutEvidence:true}]});
    h.w.launch(r.id);await h.drain();
    const a=h.s.need("SELECT * FROM artifacts WHERE status='approval'");
    expect(h.member('B').status).toBe('approval');
    h.w.command('approve',{id:a.id,hash:a.hash});await h.drain();
    expect(h.s.need('SELECT status FROM runs WHERE id=?',r.id).status).toBe('succeeded');
  }finally{await h.close();}
});

it('仅首回合的联系在同一会话下一次调用时失效，禁言也由后端执行',async()=>{
  const receipts:Row[]=[];
  const h=harness((m,t)=>{
    if(m.member!=='B') receipts.push(t.tool('send','workbench_send_message',{to:'B',body:'保持范围'}));
    submit(t,'完成');
  });
  try{
    const r=h.w.create({title:'限时',members:[{key:'A',targets:['B'],links:{B:{nextTurnOnly:true,mode:'copy'}}},{key:'B'},{key:'C',muted:true,targets:['B']}]});
    h.w.launch(r.id);await h.drain();
    h.w.command('continue_session',{id:h.member('A').id,body:'下一回合'});await h.drain();
    expect(receipts.map(x=>x.ok)).toEqual([true,false,false]);
    expect(receipts[1].code).toBe('ROUTE_DENIED');expect(receipts[2].code).toBe('ROUTE_EXPIRED');
  }finally{await h.close();}
});

it('审批退回后只回传新版本，且不会借用此前的交付',async()=>{
  const h=harness((m,t)=>{
    if(m.member==='A' && m.stage==='assignment'){t.tool('ask','workbench_request_work',{to:'B',body:'核查'});return;}
    submit(t,m.stage==='rework'?'补充实测':'初稿');
  });
  try{
    const r=h.w.create({title:'返工',strategy:'coordinator',members:[{key:'A',targets:['B'],links:{B:{mode:'required'}}},{key:'B',approval:true}]});
    h.w.launch(r.id);await h.drain();
    const draft=h.s.need("SELECT * FROM artifacts WHERE status='approval'");
    h.w.command('return_report',{id:draft.id,hash:draft.hash,reason:'请补充实测'});await h.drain();
    expect(h.seen.at(-1)!.stage).toBe('rework');
    expect(h.s.need('SELECT state FROM mail').state).toBe('open');
    const revised=h.s.need("SELECT * FROM artifacts WHERE status='approval'");
    h.w.command('approve',{id:revised.id,hash:revised.hash});await h.drain();
    expect(h.seen.at(-1)!.returnedAnswers[0].answer).toBe('补充实测');
  }finally{await h.close();}
});

it('实际执行失败只启动订阅失败的成员，调查不能把原失败算成成功',async()=>{
  const h=harness((m,t)=>{
    if(m.member==='A')throw Object.assign(Error('受控检查未通过'),{confirmed:true});
    submit(t,'调查完成');
  });
  try{
    const r=h.w.create({title:'失败调查',members:[{key:'A'},{key:'B',needs:['A'],inputRules:{A:{condition:'failed',fields:['status']}}}]});
    h.w.launch(r.id);await h.drain();
    expect(h.seen.at(-1)!.member).toBe('B');
    expect(h.seen.at(-1)!.dependencies[0].value).toEqual({status:'failed'});
    expect(h.s.need('SELECT status FROM runs WHERE id=?',r.id).status).toBe('failed');
  }finally{await h.close();}
});

it('消息权限不能越过阶段，未授权的阶段材料不进入下游',async()=>{
  const h=harness((m,t)=>{t.tool('submit','workbench_submit_task',{value:report(m)});});
  try{
    const phases=defaultPhases(['A','B'],'A');
    phases[1].inputs=phases[1].inputs.filter(x=>x.from!==x.to);
    const r=h.w.create({title:'双向盲审',analysisLead:'A',phases,members:[{key:'A'},{key:'B'}]});
    const a=h.member('p1_A');
    expect(()=>h.w.command('change_routes',{id:r.id,changes:[{id:a.id,generation:1,contract:JSON.parse(a.spec).contractHash,targets:['p2_A'],broadcast:false}]})).toThrow(/阶段/);
    h.w.launch(r.id);await h.drain();
    const review=h.seen.find(x=>x.member==='p2_A')!;
    expect(review.dependencies).toHaveLength(1);
    expect(review.dependencies[0].value.summary).toBe('private-p1_B');
    expect(JSON.stringify(review)).not.toContain('private-p1_A');
  }finally{await h.close();}
});

it('待邀请成员不自动执行，移出保留历史，旧团队版本不能重复调整',async()=>{
  const h=harness((m,t)=>{submit(t,m.member);});
  try{
    const r=h.w.create({title:'组队',members:[{key:'A'}]});
    const change=()=>{const t=h.s.need('SELECT * FROM runs WHERE id=?',r.id);return {id:r.id,generation:t.generation,contract:JSON.parse(t.spec).contractHash};};
    const old=change();
    h.w.command('membership',{...old,provider:'google',name:'候补'});
    expect(()=>h.w.command('membership',{...old,provider:'codex',name:'重复'})).toThrow();
    const guest=h.member('guest_2');
    h.w.command('membership',{...change(),remove:guest.id});
    expect(h.member('guest_2').status).toBe('skipped');
    h.w.command('membership',{...change(),provider:'codex',name:'候补2'});
    h.w.launch(r.id);await h.drain();
    expect(h.seen.map(m=>m.member)).toEqual(['A']);
    expect(h.s.need('SELECT status FROM runs WHERE id=?',r.id).status).toBe('succeeded');
  }finally{await h.close();}
});

it('待回复在重开后仍约束派发，用户解除时不伪造答复',async()=>{
  const h=harness((m,t)=>{
    if(m.member==='A' && m.stage==='assignment') t.tool('ask','workbench_send_message',{to:'B',body:'需要确认'});
  });
  const r=h.w.create({title:'等待',strategy:'coordinator',members:[{key:'A',targets:['B'],links:{B:{mode:'required'}}},{key:'B'}]});
  h.w.launch(r.id);await h.drain();
  h.w.command('message',{id:h.member('A').id,body:'稍后继续'});
  await h.close();
  const s=new Store(h.dir),w=new Workbench(s);
  try{
    const row=s.need("SELECT * FROM mail WHERE state='open'");
    expect(w.queue.claim()).toBeUndefined();
    w.command('waive_reply',{id:r.id,message:row.message});
    expect(s.need('SELECT state,answer FROM mail')).toEqual({state:'waived',answer:null});
    expect(w.queue.claim()?.run).toBe(row.sender);
  }finally{await w.close();s.close();}
});

it('异步答复不阻塞后续工作，并能唤醒获准邀请的候补',async()=>{
  const h=harness((m,t)=>{
    if(m.member==='A' && m.stage==='assignment'){
      t.tool('invite','workbench_request_work',{to:'B',body:'请独立核对'});
      submit(t,'先交付当前工作');
    }else submit(t,'补充说明');
  });
  try{
    const r=h.w.create({title:'异步',members:[{key:'A',targets:['B'],links:{B:{mode:'analyze'}}},{key:'B',standby:true}]});
    h.w.launch(r.id);await h.drain();
    expect(h.seen.map(m=>m.stage)).toEqual(['assignment','request','mail_return']);
    expect(h.seen.at(-1)!.returnedAnswers[0].answer).toBe('补充说明');
    expect(h.s.all("SELECT id FROM artifacts WHERE run=? AND status='accepted'",h.member('A').id)).toHaveLength(2);
  }finally{await h.close();}
});

it('人工只共享指定报告字段，跨任务选择被拒绝，抄送不触发消息启动',async()=>{
  const h=harness((m,t)=>{t.tool('submit','workbench_submit_task',{value:{summary:'SECRET-OPINION',evidence:['S-42']}});});
  try{
    const r=h.w.create({title:'分享',trigger:'message',strategy:'manual',members:[{key:'A'},{key:'B'}]});
    h.w.command('message',{id:h.member('B').id,mode:'copy',body:'稍后核对'});
    expect(h.s.need('SELECT status FROM runs WHERE id=?',r.id).status).toBe('draft');
    h.w.command('message',{id:h.member('A').id,body:'开始'});await h.drain();
    const a=h.s.need('SELECT id,hash FROM artifacts WHERE run=?',h.member('A').id);
    const materials=[{kind:'report',...a,fields:['evidence']}];
    h.w.command('message',{id:h.member('B').id,body:'检查',materials});await h.drain();
    expect(JSON.stringify(h.seen.at(-1))).toContain('S-42');
    expect(JSON.stringify(h.seen.at(-1))).not.toContain('SECRET-OPINION');
    h.w.create({title:'另一项工作',members:[{key:'X'}]});
    expect(()=>h.w.command('message',{id:h.member('X').id,body:'跨任务',materials})).toThrow();
  }finally{await h.close();}
});
