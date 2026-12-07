import { now, requireThat, type Row } from '../storage/store.ts';
import { word, acyclic } from '../domain/contract.ts';
import type { Workbench } from './workbench.ts';
import { validateCommunication } from '../domain/communication.ts';

// A change is explicit, generation-bound and atomic across every edited sender.
// Preserve the native session and the content of any not-yet-dispatched messages.
export function changeRoutes(w: Workbench, args: Row) {
  const s = w.store;
  return s.tx(() => {
    const parent = s.need("SELECT * FROM runs WHERE id=? AND kind='team'", args.id);
    const scope = JSON.parse(parent.spec);
    const members = s.all("SELECT * FROM runs WHERE parent=? AND status<>'skipped'", parent.id);
    const keys = members.map(m => JSON.parse(m.spec).key);
    requireThat(Array.isArray(args.changes) && args.changes.length > 0, 'INVALID', '请选择要调整的发送者');
    const updated: Row[] = [];
    if(args.changes.some((c:Row)=>c.needs!==undefined)){
      requireThat(parent.status==='draft' && !parent.parent && ['parallel','dependency','manual','coordinator'].includes(scope.strategy) &&
        members.every(m=>m.kind==='agent' && !JSON.parse(m.spec).analysisPhase && !JSON.parse(m.spec).when &&
          !JSON.parse(m.spec).reviewer && !JSON.parse(m.spec).sourceChat) &&
        !s.one('SELECT id FROM messages WHERE root=?',parent.id),'STATE','只有尚未投递消息的普通草稿可以修改交付依赖');
      const edges:[string,string][]=[];
      for(const m of members){
        const old=JSON.parse(m.spec), requested=args.changes.find((c:Row)=>c.id===m.id);
        const needs=requested?.needs ?? old.needs ?? [];
        requireThat(Array.isArray(needs)&&new Set(needs).size===needs.length,'INVALID','交付依赖重复或无效');
        for(const k of needs)edges.push([old.key,k]);
      }
      acyclic(keys,edges);
    }
    for (const change of args.changes) {
      const run = members.find(m => m.id === change.id && m.kind === 'agent');
      requireThat(run && !updated.some(r => r.id === run.id), 'INVALID', '发送者不存在或重复');
      const old = JSON.parse(run.spec);
      requireThat(run.generation === change.generation && old.contractHash === change.contract,
        'STALE_GENERATION', '成员配置已更新，请重新打开通信图');
      requireThat(!old.analysisPhase || old.phaseIndex!==undefined, 'STATE', '固定交叉分析按阶段交付，不能在阶段中开放通信');
      const { targets, broadcast } = change;
      requireThat(Array.isArray(targets) && new Set(targets).size === targets.length &&
        targets.every(k => k !== old.key && keys.includes(k) && (!Array.isArray(scope.targets) || scope.targets.includes(k))) &&
        typeof broadcast === 'boolean' && (!broadcast || scope.broadcast !== false),
        'ROUTE_DENIED', '只能选择上层允许的同组其他成员');
      requireThat(!['unknown', 'stopping', 'cancelled', 'failed', 'skipped'].includes(run.status) &&
        !s.one("SELECT 1 FROM outbox WHERE run=? AND state IN ('leased','dispatching','accepted','unknown')", run.id) &&
        !s.one("SELECT 1 FROM artifacts WHERE run=? AND status='approval'", run.id),
        'ACTIVE_TURN', '请等该成员的当前回合、待核对投递或审批结束，再保存通信关系');
      const session = s.need('SELECT id FROM sessions WHERE run=? AND active=1', run.id).id;
      const next = { ...old, targets, broadcast, links:change.links ?? old.links,
        groups:change.groups ?? old.groups, muted:change.muted ?? old.muted };
      if(change.needs!==undefined){
        next.needs=change.needs;
        next.inputRules=change.inputRules ?? {};
        s.exec('DELETE FROM dependencies WHERE run=?',run.id);
        for(const key of next.needs)s.exec('INSERT INTO dependencies VALUES(?,?)',run.id,members.find(m=>JSON.parse(m.spec).key===key)!.id);
      }
      requireThat(targets.every(k=>members.some(m=>{
        const p=JSON.parse(m.spec);return p.key===k && p.phaseIndex===old.phaseIndex;
      })),'ROUTE_DENIED','不能越过阶段直接发消息');
      validateCommunication(next);
      requireThat(!next.muted || !s.one("SELECT 1 FROM mail WHERE recipient=? AND sender IS NOT NULL AND state='open'",run.id),
        'PENDING_REPLY','成员尚有答复任务，请先完成或解除等待');
      next.contractHash = w.contract(next);
      const generation = run.generation + 1, spec = JSON.stringify(next);
      s.exec('INSERT OR IGNORE INTO generations VALUES(?,?,?,?,?)', run.id, run.generation, run.spec, session, now());
      s.exec('INSERT INTO generations VALUES(?,?,?,?,?)', run.id, generation, spec, session, now());
      s.exec('UPDATE runs SET generation=?,spec=? WHERE id=?', generation, spec, run.id);
      s.exec('UPDATE sessions SET generation=? WHERE id=?', generation, session);
      const pending = s.exec("UPDATE outbox SET generation=?,fence=fence+1 WHERE run=? AND session=? AND generation=? AND state IN ('waiting','queued')",
        generation, run.id, session, run.generation);
      const renewed=targets.filter(k=>!old.targets.includes(k) || change.renew?.includes(k) ||
        (!!next.links?.[k]?.once && !old.links?.[k]?.once) ||
        (!!next.links?.[k]?.nextTurnOnly && !old.links?.[k]?.nextTurnOnly));
      const event = s.event('communication.changed',
        { root: run.root, run: run.id, session, generation, contract: next.contractHash },
        { previousGeneration: run.generation, targets, broadcast, links:next.links, groups:next.groups, muted:next.muted, renewed, pending: Number(pending.changes) });
      updated.push({ id: run.id, generation, event });
    }
    return { updated };
  });
}

export function messageMany(w: Workbench, args: Row) {
  const s = w.store;
  return s.tx(() => {
    const root = s.need('SELECT * FROM runs WHERE id=? AND parent IS NULL', args.id);
    const members = s.all("SELECT * FROM runs WHERE root=? AND kind='agent' AND status<>'skipped' ORDER BY rowid", root.id);
    const ids = args.recipients;
    requireThat(Array.isArray(ids) && ids.length && new Set(ids).size === ids.length &&
      ids.every(id => members.some(m => m.id === id)) && (!args.all || members.length === ids.length),
      'INVALID', '请核对本次实际收件人，名单为空、重复或已变更');
    const body = word(args.body, '消息');
    const event = s.event('message.group', { root: root.id, run: root.id },
      { audience: args.all ? 'all' : 'selected', recipients: ids, kind: 'human' });
    const deliveries = ids.map(id => {
      const member = members.find(m => m.id === id)!;
      const mode=args.modes && Object.hasOwn(args.modes,id) ? args.modes[id] : args.mode;
      const options={id,body,attachments:args.attachments,cause:event,mode,channel:args.channel,materials:args.materials};
      requireThat(!['cancelled', 'failed', 'unknown', 'stopping', 'skipped'].includes(member.status),
        'TARGET_STATE', member.name + ' 无法接收，未向任何人投递。请重新选择收件人。');
      if (member.status === 'succeeded' && mode!=='copy') {
        requireThat(!s.one("SELECT 1 FROM outbox WHERE run=? AND state IN ('waiting','queued')", id),
          'ACTIVE_TURN', '该成员仍有待处理消息，请稍后重试');
        return w.command('continue_session', options);
      }
      return { id, ...w.command('message', options) };
    });
    if (deliveries.some(d=>!d.copied) && root.status === 'draft' && JSON.parse(root.spec).trigger === 'message') w.launch(root.id, event);
    return { event, deliveries };
  });
}
