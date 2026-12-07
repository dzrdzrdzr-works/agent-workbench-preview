import { now, requireThat, type Row } from '../storage/store.ts';
import { word } from '../domain/contract.ts';
import type { Workbench } from './workbench.ts';
import { changeRoutes } from './communication.ts';

// Membership changes keep historical runs addressable. Only later dispatches see the new team.
export function membership(w:Workbench,args:Row) {
  const s=w.store;
  return s.tx(()=>{
    const root=s.need("SELECT * FROM runs WHERE id=? AND parent IS NULL AND kind='team'",args.id);
    const spec=JSON.parse(root.spec);
    requireThat(root.generation===args.generation && spec.contractHash===args.contract,'STALE_GENERATION','团队配置已变化，请重新打开');
    const all=s.all('SELECT * FROM runs WHERE parent=? ORDER BY rowid',root.id);
    requireThat(['draft','running','paused'].includes(root.status) && ['parallel','dependency','manual','coordinator'].includes(spec.strategy)
      && all.every(m=>m.kind==='agent' && !JSON.parse(m.spec).analysisPhase && !JSON.parse(m.spec).sourceChat),
      'STATE','请在普通平级团队的草稿、运行或暂停期间调整成员');
    requireThat(!s.one("SELECT 1 FROM outbox o JOIN runs r ON r.id=o.run WHERE r.root=? AND o.state IN ('leased','dispatching','accepted','unknown')",root.id),
      'ACTIVE_TURN','请等活动回合结束再调整团队');
    const generation=root.generation+1;
    s.exec('INSERT OR IGNORE INTO generations VALUES(?,?,?,?,?)',root.id,root.generation,root.spec,null,now());
    let event:string;
    if (args.remove) {
      const run=all.find(m=>m.id===args.remove);
      requireThat(run && run.status!=='skipped' && all.filter(m=>m.status!=='skipped').length>1,'STATE','请保留至少一名成员');
      const old=JSON.parse(run.spec);
      requireThat(!s.one("SELECT 1 FROM outbox WHERE run=? AND state IN ('queued','waiting')",run.id) &&
        !s.one("SELECT 1 FROM mail WHERE (sender=? OR recipient=?) AND state IN ('open','blocked','answered','copied')",run.id,run.id) &&
        !s.one("SELECT 1 FROM artifacts WHERE run=? AND status='approval'",run.id) &&
        !s.one('SELECT 1 FROM dependencies WHERE needs=? OR run=?',run.id,run.id) &&
        !all.some(m=>JSON.parse(m.spec).reviewer===old.key || JSON.parse(m.spec).reviewOnDelivery),
        'STATE','请先处理待发、抄送、答复和审批。已有交付依赖或复核约定时请改用替换成员。');
      const remainingLinks = (links: Row | undefined) =>
        links && Object.fromEntries(Object.entries(links).filter(([key])=>key!==old.key));
      const changes=all.filter(m=>m.id!==run.id && m.status!=='skipped' && JSON.parse(m.spec).targets.includes(old.key)).map(m=>{
        const p=JSON.parse(m.spec);
        return {id:m.id,generation:m.generation,contract:p.contractHash,targets:p.targets.filter((k:string)=>k!==old.key),links:remainingLinks(p.links),broadcast:!!p.broadcast};
      });
      if (changes.length) changeRoutes(w,{id:root.id,changes});
      s.exec("UPDATE runs SET status='skipped',reason='已移出团队，保留历史' WHERE id=?",run.id);
      s.exec('UPDATE sessions SET active=0 WHERE run=?',run.id);
      s.exec('DELETE FROM paused_runs WHERE run=?',run.id);
      spec.members=spec.members.filter((m:Row)=>m.key!==old.key).map((m:Row)=>({...m,targets:m.targets?.filter((k:string)=>k!==old.key),links:remainingLinks(m.links)}));
      event=s.event('member.retired',{root:root.id,run:root.id,generation},{member:run.id,key:old.key});
    } else {
      requireThat(all.filter(m=>m.status!=='skipped').length<32,'LIMIT','团队最多 32 名在组成员');
      const key='guest_'+generation;
      requireThat(!all.some(m=>JSON.parse(m.spec).key===key),'DUPLICATE','成员标识已存在');
      const member={key,name:word(args.name,'成员名称',120),provider:args.provider,callDefaults:args.callDefaults,
        goal:args.goal ? word(args.goal,'成员职责') : spec.taskTitle,targets:[],position:args.position,standby:!(root.status==='draft'&&args.joinDraft===true),
        workspaceChoice:spec.project ? {mode:args.provider==='codex'?'read':'native'} : {mode:'isolated'}};
      spec.members.push(member);
      event=s.event('member.added',{root:root.id,run:root.id,generation},{key,name:member.name});
      w.expand(root.id,root.id,{...spec,members:[member]},event,[]);
      if(root.status!=='draft') s.exec("UPDATE runs SET status='waiting_input',reason='待邀请' WHERE parent=? AND json_extract(spec,'$.key')=?",root.id,key);
    }
    spec.contractHash=w.contract(spec);
    s.exec('UPDATE runs SET generation=?,spec=? WHERE id=?',generation,JSON.stringify(spec),root.id);
    s.exec('INSERT INTO generations VALUES(?,?,?,?,?)',root.id,generation,JSON.stringify(spec),null,now());
    return {event,generation};
  });
}
