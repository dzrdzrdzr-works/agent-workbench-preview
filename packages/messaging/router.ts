import { Store, hash, id, requireThat, type Row } from '../storage/store.ts';
import { Queue } from '../orchestrator/queue.ts';
import { word } from '../domain/contract.ts';
import { bindCall } from '../domain/call-settings.ts';
import type { CallSettings } from '../contracts/calls.ts';
import { Inputs } from '../tools/inputs.ts';
import { Artifacts } from '../tools/artifacts.ts';
import { conditionMatches, deliveryModes, selectFields, type DeliveryMode } from '../contracts/communication.ts';
import { linkRule } from '../domain/communication.ts';
import { checkWait } from './mail.ts';
import { selectedMaterials } from './materials.ts';
export class Router {
  store: Store;
  queue: Queue;
  constructor(store: Store, queue: Queue) {
    this.store = store;
    this.queue = queue;
  }
  sendPeers(to: string, alsoTo: string[], body: string, kind: 'message' | 'request',
    ctx: { sender: Row; parent: string; turn: string; hop: number; artifactId?: string }, audience?: string[]): Row {
    return this.store.tx(() => {
      const sender = this.store.need('SELECT * FROM runs WHERE id=?', ctx.sender.id);
      const spec = JSON.parse(sender.spec);
      requireThat(sender.generation === ctx.sender.generation && sender.spec === ctx.sender.spec,
        'STALE_GENERATION', '发送者配置已变更');
      const all = to === '@all';
      const group = to.startsWith('#') ? to.slice(1) : '';
      requireThat(!(all || group) || !alsoTo.length, 'INVALID', '广播无需附加收件人');
      requireThat(!(all || group || alsoTo.length) || spec.broadcast === true, 'ROUTE_DENIED', '该成员没有群发或广播权限');
      const keys: string[] = group ? this.store.all("SELECT spec FROM runs WHERE parent=? AND status<>'skipped'",sender.parent)
        .map(r=>JSON.parse(r.spec)).filter(m=>spec.targets.includes(m.key) && m.groups?.includes(group)).map(m=>m.key)
        : all ? spec.targets : [to, ...alsoTo];
      requireThat(!audience || keys.every(k => audience.includes(k)), 'ROUTE_DENIED', '本次请求限定了广播名单');
      requireThat(keys.length && new Set(keys).size === keys.length && keys.every(k => k !== spec.key && spec.targets.includes(k)),
        'ROUTE_DENIED', '收件人为空、重复或不在允许范围');
      const targets = keys.map(key => this.store.need(
        "SELECT id FROM runs WHERE parent=? AND json_extract(spec,'$.key')=?", sender.parent, key));
      if (!all && !group && targets.length === 1) return this.send(targets[0].id, body, kind, ctx);
      const event = this.store.event('message.group', {
        root: sender.root, run: sender.id, generation: sender.generation, turn: ctx.turn, contract: spec.contractHash,
      }, { audience: group ? to : all ? 'allowed' : 'selected', recipients: targets.map(t => t.id), kind }, [ctx.parent]);
      const deliveries = targets.map((target, i) => ({
        to: keys[i], ...this.send(target.id, body, kind, { ...ctx, parent: event }),
      }));
      return { event, deliveries };
    });
  }
  send(
    target: string,
    body: string,
    kind: string,
    ctx: {
      sender?: Row;
      replyTo?: string;
      hop?: number;
      parent?: string;
      turn?: string;
      wake?: boolean;
      call?: CallSettings;
      reviewTarget?: { artifactId: string; hash: string };
      attachments?: unknown;
      broadcastTargets?: string[];
      mode?: DeliveryMode;
      channel?: string;
      answers?: string[];
      answerFor?: string;
      materials?: unknown;
      artifactId?: string;
    } = {},
  ): Row {
    const r = this.store.need('SELECT * FROM runs WHERE id=?', target);
    const spec = JSON.parse(r.spec);
    if (ctx.broadcastTargets !== undefined) {
      const requested = ctx.broadcastTargets;
      requireThat(kind === 'human' && spec.broadcast === true && spec.tools.includes('workbench_send_message') &&
        (!spec.messageTypes || spec.messageTypes.includes('message')) && Array.isArray(requested) &&
        requested.length > 0 && requested.length === spec.targets.length && spec.targets.every((k: string) => requested.includes(k)),
        'ROUTE_DENIED', '广播权限或名单已变更，请核对后重新发送');
    }
    let mode=ctx.mode ?? 'direct', channel=ctx.channel ?? '', sourceArtifact: Row | undefined, signature:string|undefined;
    requireThat(Object.hasOwn(deliveryModes,mode) && typeof channel==='string' && channel.length<=60,'INVALID_ROUTE','消息方式或频道无效');
    word(body, '消息正文', 24000);
    requireThat(
      !['cancelled', 'stopping', 'unknown', 'failed','skipped'].includes(r.status),
      'TARGET_STATE',
      '目标当前无法接收新工作',
    );
    if (ctx.sender) {
      const source = JSON.parse(ctx.sender.spec);
      requireThat(!source.muted && source.phaseIndex === spec.phaseIndex, 'ROUTE_DENIED','成员已禁言或不在同一阶段');
      requireThat(
        r.root === ctx.sender.root &&
          r.parent === ctx.sender.parent &&
          source.targets.includes(spec.key),
        'ROUTE_DENIED',
        '合同未允许此通信目标',
      );
      requireThat(
        !source.messageTypes || source.messageTypes.includes(kind),
        'ROUTE_DENIED',
        '合同未允许此消息类型',
      );
      const rule=linkRule(source.links,spec.key);
      mode=kind==='reply' ? 'direct' : rule.mode ?? 'direct';
      channel=rule.channel ?? '';
      // Session continuation and unrelated settings changes must not re-open a temporary link.
      const grant=rule.once || rule.nextTurnOnly ? this.store.one(`SELECT seq FROM events WHERE run=? AND type='communication.changed'
        AND EXISTS(SELECT 1 FROM json_each(events.body,'$.renewed') WHERE value=?) ORDER BY seq DESC LIMIT 1`,
        ctx.sender.id,spec.key)?.seq ?? 0 : 0;
      if (rule.nextTurnOnly) {
        const first=this.store.one("SELECT turn FROM events WHERE run=? AND seq>? AND type='turn.dispatched' ORDER BY seq LIMIT 1",
          ctx.sender.id,grant);
        requireThat(first?.turn===ctx.turn && !!ctx.turn,'ROUTE_EXPIRED','临时连线已过期，请在通信关系中重新授权');
      }
      if (rule.once || rule.limit) {
        const n=this.store.need(`SELECT count(*) n FROM messages m JOIN events e ON e.id=m.event
          WHERE m.sender=? AND m.recipient=? AND e.seq>?`,
          ctx.sender.id,r.id,rule.once ? grant : 0).n;
        requireThat(n < (rule.once ? 1 : rule.limit!), 'ROUTE_LIMIT','该连线的发送次数已用完');
      }
      if (rule.fields || rule.condition && rule.condition!=='always') {
        const a=this.store.one(`SELECT id,hash,event FROM artifacts WHERE run=? AND status IN ('published','accepted')
          AND (? IS NULL OR id=?) ORDER BY rowid DESC LIMIT 1`,ctx.sender.id,ctx.artifactId ?? null,ctx.artifactId ?? null);
        requireThat(a,'MATERIAL_REQUIRED','本连线只转交符合规则的产物，请先发布结构化材料');
        sourceArtifact=a;
        const value=new Artifacts(this.store).read(a.hash);
        if (!conditionMatches(rule,value)) {
          const event=this.store.event('message.filtered',{root:r.root,run:ctx.sender.id,turn:ctx.turn},
            {to:r.id,artifact:a.id,condition:rule.condition},[a.event,...(ctx.parent?[ctx.parent]:[])]);
          return {event,skipped:true,reason:'条件未命中，未投递'};
        }
        if (rule.fields) {
          const selected=selectFields(value,rule.fields);
          requireThat(Object.keys(selected).length,'MATERIAL_REQUIRED','产物不含所选字段，未发送自由文本');
          body=word(JSON.stringify(selected),'选定材料',24000);
        }
      }
      signature=hash(body.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase());
      const prior=this.store.need(`SELECT count(*) n FROM messages m LEFT JOIN mail l ON l.message=m.id JOIN events e ON e.id=m.event
        WHERE m.root=? AND m.sender=? AND m.recipient=? AND m.kind=? AND coalesce(l.channel,'')=?
        AND (m.body=? OR json_extract(e.body,'$.signature')=?)`,
        r.root,ctx.sender.id,r.id,kind,channel,body,signature);
      requireThat(
        prior.n < 2,
        'NO_PROGRESS',
        '相同消息重复且没有新增内容',
      );
    }
    requireThat(r.kind==='agent' || mode==='direct','INVALID_ROUTE','子团队入口仅支持普通消息，请在子团队内设置成员规则');
    if (ctx.sender && (mode==='required' || mode==='analyze')) {
      requireThat(!spec.muted,'ROUTE_DENIED','收件人已禁言，无法回传');
      if(mode==='required') checkWait(this.store,ctx.sender.id,r.id);
    }
    const hop = ctx.hop ?? 0;
    requireThat(hop <= spec.limits.hops, 'HOP_LIMIT', '消息链达到跳数上限');
    const mid = id(),
      delivery = id(),
      job = id();
    this.queue.reserve(ctx.sender?.id ?? target, 'messages', mid);
    if (r.kind === 'team') {
      const event = this.store.event(
        'team.message.persisted',
        {
          root: r.root,
          run: target,
          turn: ctx.turn,
          generation: r.generation,
          contract: spec.contractHash,
        },
        { id: mid, kind, to: target, from: ctx.sender?.id, body, signature, senderGeneration:ctx.sender?.generation },
        ctx.parent ? [ctx.parent] : [],
      );
      this.store.exec(
        'INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)',
        mid,
        r.root,
        ctx.sender?.id ?? null,
        target,
        kind,
        body,
        ctx.replyTo ?? null,
        hop,
        event,
      );
      this.store.exec("INSERT INTO team_inbox VALUES(?,?,'queued')", mid, target);
      return { messageId: mid, deliveryId: mid, event };
    }
    const ss = this.store.need('SELECT * FROM sessions WHERE run=? AND active=1', target);
    const shared=selectedMaterials(this.store,r.root,kind==='human' ? ctx.materials ?? [] : []);
    const call = bindCall(spec, kind, ctx.call);
    const refs = {
      root: r.root,
      run: target,
      session: ss.id,
      generation: r.generation,
      contract: spec.contractHash,
      turn: ctx.turn,
    };
    const event = this.store.event(
      'message.persisted',
      refs,
      {
        id: mid,
        kind,
        from: ctx.sender?.id ?? 'human',
        to: target,
        body,
        replyTo: ctx.replyTo,
        call,
        reviewTarget: ctx.reviewTarget,
        broadcastTargets: ctx.broadcastTargets,
        senderGeneration: ctx.sender?.generation,signature,
        mode,channel,answers:ctx.answers,answerFor:ctx.answerFor,sourceArtifact:sourceArtifact?.id,
        shared:shared.items,
      },
      [...new Set([...(ctx.parent ? [ctx.parent] : []),...(sourceArtifact ? [sourceArtifact.event] : []),...shared.causes])],
    );
    this.store.exec(
      'INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)',
      mid,
      r.root,
      ctx.sender?.id ?? null,
      target,
      kind,
      body,
      ctx.replyTo ?? null,
      hop,
      event,
    );
    const state = mode==='copy' ? 'copied' : ctx.wake === false ? 'waiting' : 'queued';
    this.store.exec('INSERT INTO message_deliveries VALUES(?,?,?,?)', delivery, mid, ss.id, state);
    requireThat(ctx.attachments===undefined || Array.isArray(ctx.attachments),'INPUT_INVALID','附件格式无效');
    new Inputs(this.store).save(mid, [...(ctx.attachments ?? []),...shared.files]);
    if (mode!=='direct' || channel) this.store.exec('INSERT INTO mail VALUES(?,?,?,?,?,?,?,?,?)',
      mid,r.root,ctx.sender?.id ?? null,target,mode,channel,
      mode==='copy'?'copied':mode==='required'||mode==='analyze'?'open':'sent',null,event);
    if (mode==='copy') return {messageId:mid,deliveryId:delivery,event,copied:true};
    this.store.exec(
      'INSERT INTO outbox(id,delivery,run,session,generation,state,event) VALUES(?,?,?,?,?,?,?)',
      job,
      delivery,
      target,
      ss.id,
      r.generation,
      state,
      event,
    );
    if (ctx.replyTo)
      this.store.exec("UPDATE message_deliveries SET state='replied' WHERE message=?", ctx.replyTo);
    return { messageId: mid, deliveryId: delivery, event };
  }
}
