import { Store, requireThat, type Row } from '../storage/store.ts';
import { Artifacts } from '../tools/artifacts.ts';
import type { Router } from './router.ts';

export function waiting(s: Store, sender: string) {
  return !!s.one("SELECT 1 FROM mail WHERE sender=? AND mode='required' AND state IN ('open','blocked')", sender);
}

export function checkWait(s: Store, from: string, to: string) {
  const cycle = s.one(`WITH RECURSIVE waits(a,b) AS (
    SELECT sender,recipient FROM mail WHERE mode='required' AND state IN ('open','blocked') AND sender IS NOT NULL
    UNION SELECT run,needs FROM dependencies
  ), reachable(id) AS (SELECT ? UNION SELECT b FROM waits JOIN reachable ON a=id)
  SELECT 1 FROM reachable WHERE id=?`, to, from);
  requireThat(!cycle, 'WAIT_CYCLE', '必须答复会形成互相等待，请改用异步分析');
}

export function answer(s: Store, message: string, recipient: string, body: string, parent: string) {
  const item = s.need('SELECT * FROM mail WHERE message=? AND recipient=?',message,recipient);
  requireThat(item.state === 'open' && ['required','analyze'].includes(item.mode),'REPLY_DENIED','本条请求未要求回传，或已处理');
  const run = s.need('SELECT * FROM runs WHERE id=?',recipient);
  requireThat(!item.sender || !JSON.parse(run.spec).muted,'ROUTE_DENIED','成员已禁言');
  const event = s.event('mail.answered',{root:item.root,run:recipient,generation:run.generation},
    {message,recipient,to:item.sender,channel:item.channel},[item.event,parent]);
  s.exec("UPDATE mail SET state=?,answer=?,event=? WHERE message=?",item.sender?'answered':'returned',body,event,message);
  s.exec("UPDATE message_deliveries SET state='replied' WHERE message=?",message);
  return {ok:true,event,queuedForReturn:!!item.sender};
}

export function waive(s: Store, root: string, message: string) {
  const item=s.need('SELECT * FROM mail WHERE root=? AND message=?',root,message);
  requireThat(['open','blocked','answered'].includes(item.state),'STATE','这条消息已处理');
  const event=s.event('mail.waived',{root,run:item.sender ?? root},{message,previous:item.state},[item.event]);
  s.exec("UPDATE mail SET state='waived',event=? WHERE message=?",event,message);
  return {event};
}

// Match the report to the turn that actually received this request. A prior result cannot answer it.
export function flushMail(router: Router) {
  const s=router.store;
  if (!s.one("SELECT 1 FROM mail WHERE state IN ('open','answered') LIMIT 1")) return;
  const pending=s.all(`SELECT l.*,a.hash,a.event AS report FROM mail l
    JOIN outbox o ON o.run=l.recipient JOIN message_deliveries d ON d.id=o.delivery JOIN events e ON e.id=o.event
    JOIN model_turns t ON t.attempt=o.attempt JOIN artifacts a ON a.turn=t.id
    WHERE l.state='open' AND coalesce(json_extract(e.body,'$.answerFor'),d.message)=l.message
      AND a.name='交付结果' AND a.status='accepted' AND o.state='processed'
    ORDER BY a.version DESC`);
  for (const item of pending) {
    if (!s.one("SELECT 1 FROM mail WHERE message=? AND state='open'",item.message)) continue;
    const value=new Artifacts(s).read(item.hash);
    const body=typeof value.summary === 'string' && value.summary.trim() ? value.summary : '已提交交付结果，未提供文字摘要。';
    try { s.tx(()=>answer(s,item.message,item.recipient,body,item.report)); }
    catch (err) { block(s,item,err); }
  }
  for (const {sender} of s.all("SELECT DISTINCT sender FROM mail WHERE state='answered' AND sender IS NOT NULL")) {
    if (waiting(s,sender)) continue;
    const run=s.need('SELECT * FROM runs WHERE id=?',sender);
    if (['paused','stopping','cancelled','unknown','failed','skipped'].includes(run.status)) continue;
    const rows=s.all(`SELECT l.*,m.hop FROM mail l JOIN messages m ON m.id=l.message
      WHERE l.sender=? AND l.state='answered' ORDER BY l.rowid`,sender);
    try {
      s.tx(()=>{
        const ids=rows.map(x=>x.message);
        const event=s.event('mail.collected',{root:run.root,run:sender,generation:run.generation},
          {messages:ids},rows.map(x=>x.event));
        router.send(sender,'已收到 '+ids.length+' 份答复。请核对 returnedAnswers，保留分歧并继续当前任务。','mail_return',
          {parent:event,answers:ids,hop:Math.max(...rows.map(x=>x.hop))+1});
        for (const id of ids) s.exec("UPDATE mail SET state='returned' WHERE message=?",id);
      });
    } catch (err) { for (const row of rows) block(s,row,err); }
  }
}

function block(s: Store,item: Row,err: unknown) {
  s.tx(()=>{
    const event=s.event('mail.blocked',{root:item.root,run:item.sender ?? item.recipient},
      {message:item.message,reason:(err as Row).code ?? '回传失败'},[item.event]);
    s.exec("UPDATE mail SET state='blocked',event=? WHERE message=?",event,item.message);
  });
}

export function copiedInbox(s: Store, recipient:string) {
  return s.all(`SELECT l.message AS id,l.channel,m.body,coalesce(r.name,'用户') AS sender,json_extract(e.body,'$.shared') AS shared
    FROM mail l JOIN messages m ON m.id=l.message JOIN events e ON e.id=m.event LEFT JOIN runs r ON r.id=l.sender
    WHERE l.recipient=? AND l.state='copied' ORDER BY l.rowid`,recipient).map(x=>({...x,id:x.id,shared:JSON.parse(x.shared ?? '[]')}));
}

export function returnedAnswers(s:Store, sender:string, messages:string[]) {
  return messages.map(message=>s.need(`SELECT l.message AS id,r.name AS member,l.channel,l.answer AS answer
    FROM mail l JOIN runs r ON r.id=l.recipient WHERE l.sender=? AND l.message=?`,sender,message));
}
