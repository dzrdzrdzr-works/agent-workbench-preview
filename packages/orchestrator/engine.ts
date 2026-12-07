import { Inputs } from '../tools/inputs.ts';
import { NativePermissions } from '../tools/native-permissions.ts';
import { ensureBoundDirectory } from '../domain/projects.ts';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { Store, id, hash, requireThat, type Row } from '../storage/store.ts';
import { Queue } from './queue.ts';
import { Router } from '../messaging/router.ts';
import { answer, copiedInbox, returnedAnswers, waiting } from '../messaging/mail.ts';
import { dependencyInputs } from './dependency-inputs.ts';
import { Artifacts, validateSchema } from '../tools/artifacts.ts';
import { Broker } from '../tools/broker.ts';
import { execute, type Execute } from '../adapters/execute.ts';
import { safeError } from '../adapters/process.ts';
import { toolSpecs, type ToolDefinition } from '../contracts/tools.ts';
import { review } from '../tools/review.ts';
import { bindCall } from '../domain/call-settings.ts';
import { processSecrets } from '../adapters/process-events.ts';
import { redactProcessData, redactProcessText } from '../contracts/process.ts';
import { withAccount, type AccountContext } from '../adapters/account-context.ts';
import type { NativeIdentity } from '../adapters/account-check.ts';
export class Engine {
  store: Store;
  queue: Queue;
  router: Router;
  artifacts: Artifacts;
  broker: Broker;
  adapter: Execute;
  running = new Map<string, { controller: AbortController; done: Promise<void>; run: string }>();
  permissions: NativePermissions;
  steering = new Map<string, { turn: string; job: Row; send: (body: string) => Promise<unknown> }>();
  timer?: NodeJS.Timeout;
  closing = false;
  constructor(store: Store, adapter: Execute = execute) {
    this.store = store;
    this.permissions = new NativePermissions(this.store);
    this.queue = new Queue(store);
    this.router = new Router(store, this.queue);
    this.artifacts = new Artifacts(store);
    this.broker = new Broker();
    this.adapter = adapter;
  }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 250);
  }
  onTick() {}
  async beforeModelDispatch(_job: Row, _turn: string, _signal: AbortSignal) {}
  assertModelDispatch(job: Row, _turn: string) { this.queue.check(job); }
  assertToolExecution(_job: Row, _turn: string, _key: string, _name: string) {}
  async beforeToolCall(_job: Row, _turn: string, _key: string, _name: string, _args: Row, _signal: AbortSignal) { return true; }
  async beforeWorkflowDelivery(_job: Row, _turn: string, _candidate: Row, _signal: AbortSignal) { return true; }
  extraTools(_run: Row): ToolDefinition[] { return []; }
  callExtraTool(_run: Row, _name: string, _args: Row, _key: string): Row { return { ok: false, code: 'TOOL_DENIED' }; }
  accountContext(_spec: Row): AccountContext | undefined { return undefined; }
  bindAccountContext(_session: string, _context: AccountContext, _refs: Row) {}
  verifyAccountIdentity(_session: string, _context: AccountContext, _identity: NativeIdentity, _refs: Row): Row { return {}; }
  assertAccountIdentity(_context: AccountContext, _turn: string) {}
  requestSteer(run: string, body: string) {
    const h = this.steering.get(run);
    requireThat(h, 'UNSUPPORTED', '当前会话没有可补充的活动回合');
    this.queue.check(h.job);
    const key = id(),
      event = this.store.event('steer.requested', { ...h.job, turn: h.turn }, { id: key, body }, [
        this.store.need('SELECT event FROM model_turns WHERE id=?', h.turn).event,
      ]);
    this.store.exec("INSERT INTO steers VALUES(?,?,?,?,'queued',?)", key, run, h.turn, body, event);
    return { id: key, status: 'queued' };
  }
  driveSteers() {
    for (const msg of this.store.all("SELECT * FROM steers WHERE state='queued'")) {
      const h = this.steering.get(msg.run);
      if (!h || h.turn !== msg.turn) continue;
      try {
        this.queue.check(h.job);
      } catch {
        continue;
      }
      if (
        !this.store.exec("UPDATE steers SET state='sent' WHERE id=? AND state='queued'", msg.id).changes
      )
        continue;
      const finish = (state: string) =>
        this.store.tx(() => {
          this.store.exec('UPDATE steers SET state=? WHERE id=?', state, msg.id);
          this.store.event('steer.' + state, { ...h.job, turn: h.turn }, { id: msg.id }, [msg.event]);
        });
      void h.send(msg.body).then(
        () => finish('accepted'),
        (e) => finish(e.confirmed ? 'rejected' : 'unknown'),
      );
    }
  }
  tick() {
    if (this.closing) return;
    for (const h of this.running.values())
      if (this.store.one("SELECT id FROM runs WHERE id=? AND status='stopping'", h.run))
        h.controller.abort();
    this.queue.recover();
    this.onTick();
    this.driveSteers();
    while (this.running.size < 16) {
      const job = this.queue.claim();
      if (!job) break;
      const controller = new AbortController();
      const done = this.turn(job, controller).finally(() => this.running.delete(job.id));
      this.running.set(job.id, { controller, done, run: job.run });
    }
  }
  async close() {
    this.permissions.cancelAll();
    this.closing = true;
    clearInterval(this.timer);
    for (const handle of this.running.values()) handle.controller.abort();
    await Promise.allSettled([...this.running.values()].map((h) => h.done));
    await this.broker.close();
  }
  tool(job: Row, localTurn: string, callId: string, name: string, args: Row, checkpointDenied = false) {
    const s = this.store;
    try {
      return s.tx(() => {
        this.queue.check(job);
        requireThat(typeof callId === 'string' && callId.length > 0, 'INVALID', '需要执行器调用编号');
        const cached = s.one('SELECT * FROM operations WHERE turn=? AND native=?', localTurn, callId);
        const digest = hash(JSON.stringify(args));
        if (cached) {
          requireThat(cached.args_hash === digest && cached.tool === name, 'CONFLICT', '回执参数冲突');
          return cached.receipt ? JSON.parse(cached.receipt) : { ok: false, code: 'EFFECT_UNKNOWN' };
        }
        const r = s.need('SELECT * FROM runs WHERE id=?', job.run),
          spec = JSON.parse(r.spec);
        const t = s.need('SELECT * FROM model_turns WHERE id=?', localTurn);
        const manifest = JSON.parse(t.manifest);
        const op = id();
        const refs = { ...job, turn: localTurn };
        const e = s.event('tool.called', refs, { operation: op, name, nativeCallId: callId, input: redactProcessData(args, processSecrets()) }, [t.event]);
        s.exec(
          'INSERT INTO operations VALUES(?,?,?,?,?,?,?,?)',
          op,
          localTurn,
          callId,
          name,
          'intent',
          digest,
          null,
          e,
        );
        let receipt: Row;
        try {
          receipt = s.tx(() => {
            const extra = this.extraTools(r).find(t => t.name === name);
            const schema = extra?.inputSchema ?? toolSpecs.find((t) => t.name === name)?.inputSchema;
            requireThat(schema && (extra || spec.tools.includes(name)), 'TOOL_DENIED', '此工具不在合同允许范围');
            requireThat(validateSchema(schema, args).pass, 'INVALID', '工具参数不符合 schema');
            this.queue.reserve(job.run, 'tools', op);
            requireThat(!checkpointDenied, 'CHECKPOINT_DENIED', '本次工作台工具动作被检查点拒绝，未执行');
            this.assertToolExecution(job, localTurn, callId, name);
            if (extra) return this.callExtraTool(r, name, args, op);
            if (['workbench_request_work', 'workbench_send_message', 'workbench_reply'].includes(name)) {
              const reply = name === 'workbench_reply',
                kind = reply ? 'reply' : name === 'workbench_request_work' ? 'request' : 'message';
              const body = redactProcessText(args.body, processSecrets(), 24000);
              const context = { sender: r, turn: localTurn, parent: e, hop: manifest.message.hop + 1, artifactId:args.artifactId };
              if (kind !== 'reply')
                return { ok: true, ...this.router.sendPeers(args.to, args.alsoTo ?? [], body, kind, context, manifest.messaging?.requestedAudience) };
              const previous = s.need(
                'SELECT * FROM messages WHERE id=? AND recipient=?', args.reply_to, r.id,
              );
              requireThat(manifest.message.id === previous.id,
                'REPLY_DENIED', '只能回复实际交付的成员消息');
              const mail=s.one('SELECT mode FROM mail WHERE message=?',previous.id);
              if (mail && mail.mode !== 'direct') return answer(s,previous.id,r.id,body,e);
              requireThat(previous.sender,'REPLY_DENIED','本条消息没有指定回复对象');
              const sent = this.router.send(previous.sender, body, kind, { ...context, replyTo: args.reply_to });
              return { ok: true, ...sent };
            }
            if (name === 'workbench_publish_artifact' || name === 'workbench_submit_task') {
              const submit = name === 'workbench_submit_task';
              requireThat(!submit || !waiting(s,r.id),'WAITING_FOR_REPLIES','请结束本回合，等必答成员回复后再交付');
              if (submit && spec.reviewOnDelivery)
                requireThat(
                  manifest.reviewTarget,
                  'REVIEW_REQUIRED',
                  '本成员需收到真实候选后再提交最终复核',
                );
              if (submit && manifest.reviewTarget) {
                const v = args.value?.review;
                requireThat(
                  v &&
                    v.artifactId === manifest.reviewTarget.artifactId &&
                    v.hash === manifest.reviewTarget.hash &&
                    typeof v.approved === 'boolean' &&
                    typeof v.reason === 'string' &&
                    v.reason.trim(),
                  'STALE_APPROVAL',
                  '复核须引用当前候选的 ID、hash 和判断依据',
                );
                if (!v.approved) {
                  const note = this.artifacts.publish(job, localTurn, '复核意见', args.value, e, false);
                  return review(
                    s,
                    v.artifactId,
                    v.hash,
                    false,
                    { ...r, turn: localTurn },
                    v.reason,
                    note.event,
                  );
                }
              }
              const rejected = submit
                ? s.one(
                    "SELECT id,status FROM artifacts WHERE run=? AND name='交付结果' ORDER BY version DESC LIMIT 1",
                    r.id,
                  )
                : null;
              if (rejected?.status === 'rejected')
                this.queue.reserve(job.run, 'rework', 'rework-' + rejected.id);
              const result = this.artifacts.publish(
                job,
                localTurn,
                submit ? '交付结果' : args.name,
                args.value,
                e,
                submit,
              );
              if (result.ok && submit && args.value.review) {
                const v = args.value.review;
                requireThat(
                  typeof v.approved === 'boolean' && typeof v.reason === 'string',
                  'INVALID',
                  '复核须提供决定与理由',
                );
                review(
                  s,
                  v.artifactId,
                  v.hash,
                  v.approved,
                  { ...r, turn: localTurn },
                  v.reason,
                  result.event,
                );
              }
              if (result.status === 'approval' && spec.reviewer) {
                const reviewer = s.need(
                  "SELECT * FROM runs WHERE parent=? AND json_extract(spec,'$.key')=?",
                  r.parent,
                  spec.reviewer,
                );
                requireThat(reviewer.id !== r.id, 'REVIEW_DENIED', '成员不能自我复核');
                const request =
                  '复核此候选，并用 workbench_submit_task 提交 {summary,review:{artifactId,hash,approved,reason}}。候选 ' +
                  JSON.stringify({
                    artifactId: result.artifactId,
                    hash: result.hash,
                    value: args.value,
                  });
                this.router.send(reviewer.id, request, 'review', {
                  parent: result.event,
                  turn: localTurn,
                  reviewTarget: { artifactId: result.artifactId, hash: result.hash },
                });
              }
              return result;
            }
            s.event('progress.reported', refs, { text: redactProcessText(args.body, processSecrets(), 24000) }, [e]);
            return { ok: true };
          });
        } catch (err) {
          receipt = { ok: false, code: (err as Row).code ?? 'INVALID', message: safeError(err) };
        }
        const re = s.event(
          receipt.ok ? 'tool.receipt' : 'tool.denied',
          refs,
          { operation: op, name, ...receipt },
          [e, ...(receipt.event ? [receipt.event] : [])],
        );
        receipt.receiptId = re;
        s.exec(
          'UPDATE operations SET state=?,receipt=? WHERE id=?',
          receipt.ok ? 'confirmed' : 'rejected',
          JSON.stringify(receipt),
          op,
        );
        return receipt;
      });
    } catch (err) {
      return { ok: false, code: (err as Row).code ?? 'TOOL_ERROR', message: safeError(err) };
    }
  }
  async turn(job: Row, controller: AbortController) {
    const s = this.store,
      ss = s.need('SELECT * FROM sessions WHERE id=?', job.session),
      r = s.need('SELECT * FROM runs WHERE id=?', job.run),
      spec = JSON.parse(r.spec);
    const m = s.need(
      'SELECT m.*,e.body AS delivery_meta FROM messages m JOIN message_deliveries d ON d.message=m.id JOIN outbox o ON o.delivery=d.id JOIN events e ON e.id=o.event WHERE d.id=?',
      job.delivery,
    );
    const inputs = Object.fromEntries(
      Object.entries(spec.inputs ?? {}).filter(([k]) => spec.inputKeys.includes(k)),
    );
    const related=dependencyInputs(s,r.id,spec);
    const roster = s
      .all("SELECT name,spec FROM runs WHERE parent=? AND status<>'skipped'", r.parent)
      .map(x=>({name:x.name,spec:JSON.parse(x.spec)}))
      .filter(x=>x.spec.phaseIndex===spec.phaseIndex)
      .map(x=>({key:x.spec.key,name:x.name,groups:x.spec.groups ?? [],standby:!!x.spec.standby}));
    const copies=copiedInbox(s,r.id);
    const attachments = new Inputs(s),
      attachmentInfo = [...attachments.list(m.id),...copies.flatMap(c=>attachments.list(c.id))];
    const delivery = JSON.parse(m.delivery_meta),
      call = delivery.call ?? bindCall(spec, m.kind);
    const savedBaseline = s.one(
      "SELECT body FROM events WHERE session=? AND type='provider.call.baseline' ORDER BY seq LIMIT 1",
      ss.id,
    );
    const baseline = savedBaseline ? JSON.parse(savedBaseline.body) : undefined;
    const requestedModel = Object.hasOwn(call, 'model')
      ? (call.model ?? undefined)
      : (spec.model ?? (baseline ? undefined : (ss.model ?? undefined)));
    const handoff = spec.accountHandoff && !s.one("SELECT id FROM events WHERE session=? AND type='provider.accepted'", ss.id)
      ? s.one('SELECT context,digest,event FROM account_handoffs WHERE id=? AND run=? AND session=?', spec.accountHandoff, r.id, ss.id) : undefined;
    const extraTools = this.extraTools(r);
    const manifest = {
      ...(handoff ? { continuation: { ...JSON.parse(handoff.context), digest: handoff.digest, sourceEvent: handoff.event } } : {}),
      member: spec.key,
      goal: spec.goal,
      task: spec.taskTitle,
      call,
      stage: m.kind,
      attachments: attachmentInfo,
      reviewTarget: delivery.reviewTarget,
      project: spec.workspace?.binding
        ? { name: spec.workspace.binding.name, relativeDirectory: spec.workspace.binding.subdirectory }
        : undefined,
      workspaceAccess: spec.workspaceAccess ?? 'read-only',
      inputs,
      message: {
        id: m.id, kind: m.kind, body: m.body, from: m.sender, hop: m.hop,
        fromMember: m.sender ? s.one("SELECT json_extract(spec,'$.key') AS key FROM runs WHERE id=?", m.sender)?.key : undefined,
      },
      dependencies: related,
      copiedMessages:copies,
      sharedMaterials:delivery.shared ?? [],
      returnedAnswers:returnedAnswers(s,r.id,delivery.answers ?? []),
      reportPolicy:spec.pauseOnDispute || spec.pauseWithoutEvidence ? {
        pauseOnDispute:!!spec.pauseOnDispute,pauseWithoutEvidence:!!spec.pauseWithoutEvidence,
        instructions:'Include disagreements and evidence as arrays of specific strings. Use empty arrays if none. Cite the actual source or check and preserve unresolved disagreements.',
      } : undefined,
      roster,
      allowedRecipients: spec.muted ? [] : spec.targets,
      messaging: {
        mode:delivery.mode ?? 'direct',channel:delivery.channel,muted:!!spec.muted,
        links:Object.fromEntries(Object.entries(spec.links ?? {}).filter(([k])=>spec.targets.includes(k))),
        ruleHelp:'Only use allowed recipients. Use request_work to invite an allowed standby member when needed. #group addresses permitted members of a named group with broadcast permission. Filtered links use your published artifact fields instead of free text. Copy is passive. For required or analyze, reply to this message or submit a report whose summary will be returned. For work, submit without replying. After sending a required request, end this turn and wait for returnedAnswers.',
        requestedAudience: delivery.broadcastTargets,
        types: spec.messageTypes ?? ['message', 'request', 'reply'],
        broadcast: spec.broadcast === true,
        instructions: spec.broadcast
          ? 'Use to for one key, to plus alsoTo for several, or to="@all" for every allowed recipient. Never include yourself. Check each receipt. Do not echo broadcasts.'
          : 'Address one allowed member per directed message. Do not echo incoming messages.',
      },
      allowedTools: [...spec.tools, ...extraTools.map(tool => tool.name)],
      outputSchema: spec.schema,
      contract: spec.contractHash,
      scope: 'Explicit Workbench input; provider-internal context unobserved.',
      processPolicy: { checkpoints: this.queue.ancestors(job.run).flatMap(a => JSON.parse(a.spec).checkpoints ?? []), rootContract: JSON.parse(s.need('SELECT spec FROM runs WHERE id=?', r.root).spec).contractHash },
    };
    const localTurn = id(),
      refs = { ...job, turn: localTurn };
    const event = s.tx(() => {
      const e = s.event(
        'turn.prepared',
        refs,
        { attempt: job.attempt, provider: ss.provider, message: m.id },
        [m.event, job.event, ...related.map((a) => a.event)],
      );
      s.exec(
        'INSERT INTO model_turns(id,attempt,session,model,manifest,state,event) VALUES(?,?,?,?,?,?,?)',
        localTurn,
        job.attempt,
        ss.id,
        requestedModel ?? baseline?.model ?? null,
        JSON.stringify(manifest),
        'prepared',
        e,
      );
      return e;
    });
    let sent = false,
      accepted = false,
      last = event;
    let lateLogged = false;

    let partial = '',
      timer: ReturnType<typeof setTimeout> | undefined;
    const blocked = new Set<string>();
    const flush = () => {
      timer = undefined;
      if (!partial || controller.signal.aborted) return;
      try {
        this.queue.check(job);
        s.tx(() => {
          s.exec('UPDATE model_turns SET reply=? WHERE id=?', redactProcessText(partial, processSecrets(), 180000, true), localTurn);
          s.event('turn.output.updated', refs, { length: partial.length });
        });
      } catch {
        /* A turn which no longer owns its lease may not publish output. */
      }
    };
    const heartbeat = setInterval(() => {
      try {
        const cur = this.queue.check(job, true);
        if (cur.status === 'stopping') controller.abort();
        s.exec(
          'UPDATE outbox SET until_ms=? WHERE id=? AND fence=?',
          Date.now() + 25000,
          job.id,
          job.fence,
        );
      } catch {
        controller.abort();
      }
    }, 5000);
    const acceptedBy = (native: string) => {
      if (accepted) return;
      try {
        s.tx(() => {
          this.queue.check(job);
          last = s.event('provider.accepted', refs, { native }, [last]);
          for (const c of copies) {
            s.exec("UPDATE mail SET state='seen' WHERE message=? AND state='copied'",c.id);
            s.exec("UPDATE message_deliveries SET state='included' WHERE message=? AND state='copied'",c.id);
          }
          s.exec("UPDATE outbox SET state='accepted' WHERE id=?", job.id);
          s.exec(
            "UPDATE model_turns SET state='processing',native=?,event=? WHERE id=?",
            native,
            last,
            localTurn,
          );
          s.exec(
            "UPDATE message_deliveries SET state='processing' WHERE id=? AND state<>'replied'",
            job.delivery,
          );
        });
        accepted = true;
      } catch {
        controller.abort();
      }
    };
    try {
      if (spec.workspace?.binding) ensureBoundDirectory(spec.workspace, ss.cwd, s.dir);
      else mkdirSync(ss.cwd, { recursive: true });
      const resolvedAccount = this.accountContext(spec);
      const account = resolvedAccount ? { ...resolvedAccount, run: job.run, root: job.root, purpose: '任务执行' } : undefined;
      if (account) s.tx(() => { this.queue.check(job); this.bindAccountContext(ss.id, account, refs); });
      const transfer = spec.handoffMode === 'adapter_output';
      const instruction = transfer
        ? 'The workbench is using workflow handoff mode. Respond with a JSON object matching outputSchema. Do not call tools or claim to message anyone.'
        : 'You are an independent workbench member. Follow task, member goal, and this call’s goal and selected skill guidance. Use workbench tools for requests and replies; text alone does not deliver anything. Submit your own result with workbench_submit_task matching outputSchema. After requesting work, end the turn and await an actual response. Do not fabricate other members. ' +
          (spec.workspaceAccess === 'task-write'
            ? 'Use native coding tools in your authorized working directory as needed. Report real file changes and checks.'
            : spec.workspace?.mode === 'native'
              ? 'Use project tools allowed by your native executor and report the real actions taken.'
              : 'Only use the supplied workbench tools.');
      const prompt = instruction + '\n' + JSON.stringify(manifest);
      const result = await withAccount(account, () => this.adapter({
        toolDefinitions: extraTools.length ? [...toolSpecs.filter(tool => spec.tools.includes(tool.name)), ...extraTools] : undefined,
        account: account ? { id: account.id, name: account.name, isolated: account.isolated } : undefined,
        nativeMcpTools: spec.nativeMcpTools === true,
        resetUnusedNative: ss.native && !spec.resumeFrom && !spec.forkFrom && !s.one("SELECT id FROM events WHERE session=? AND type='turn.dispatched'", ss.id) ? () => s.tx(() => {
          this.queue.check(job); requireThat(!s.one("SELECT id FROM events WHERE session=? AND type='turn.dispatched'", ss.id), 'NATIVE_ALREADY_USED', '此会话已有派发，不能按空连接重建');
          const previousNative = ss.native; s.exec('UPDATE sessions SET native=NULL WHERE id=?', ss.id); ss.native = null;
          s.event('session.unused.restarted', refs, { previousNative, basis: '原生明确报告无记录，且工作台没有发出模型请求' });
        }) : undefined,
        accountIdentity: identity => s.tx(() => { this.queue.check(job); return account ? this.verifyAccountIdentity(ss.id, account, identity, refs) : {}; }),
        provider: ss.provider,
        cwd: ss.cwd,
        native: ss.native ?? spec.resumeFrom ?? null,
        forkFrom: ss.native ? undefined : spec.forkFrom,
        outputSchema: transfer ? spec.schema : undefined,
        model: requestedModel,
        call,
        attachments: attachmentInfo.map((f) => attachments.read(f)),
        output: (delta) => {
          partial = (partial + delta).slice(0, 180000);
          timer ??= setTimeout(flush, 850);
        },
        beforeDispatch: () => this.beforeModelDispatch(job, localTurn, controller.signal),
        beforeTool: async (key, name, args) => {
          if (!await this.beforeToolCall(job, localTurn, key, name, args, controller.signal)) blocked.add(key);
        },
        baseModel: spec.model,
        baseline,
        workspaceRead: spec.workspace?.mode === 'read',
        workspacePermissionProfile: spec.workspace?.permissionProfile,
        additionalDirectories: spec.workspace?.additional?.map((x: Row) => x.directory),
        approveNative: (p) =>
          this.permissions.wait(job, localTurn, p, controller.signal, () => {
            this.queue.check(job);
            controller.signal.throwIfAborted();
          }),
        workspaceWrite: spec.provider === 'codex' && spec.workspaceAccess === 'task-write' && !transfer,
        prompt,
        signal: controller.signal,
        broker: this.broker,
        session: (native, model) =>
          s.tx(() => {
            this.queue.check(job);
            requireThat(!ss.native || ss.native === native, 'SESSION_MISMATCH', '原生会话编号不一致');
            s.exec(
              'UPDATE sessions SET native=?,model=coalesce(?,model) WHERE id=?',
              native,
              model ?? null,
              ss.id,
            );
            s.exec(
              'UPDATE model_turns SET model=coalesce(?,model) WHERE id=?',
              model ?? null,
              localTurn,
            );
            last = s.event(ss.native ? 'session.resumed' : 'session.created', refs, { native, model }, [
              last,
            ]);
          }),
        dispatch: () =>
          s.tx(() => {
            this.assertModelDispatch(job, localTurn);
            if (account) this.assertAccountIdentity(account, localTurn);
            sent = true;
            last = s.event('turn.dispatched', refs, {}, [last]);
            s.exec("UPDATE outbox SET state='dispatching' WHERE id=?", job.id);
            s.exec("UPDATE model_turns SET state='dispatching',event=? WHERE id=?", last, localTurn);
          }),
        accepted: acceptedBy,
        control: (_, send) => this.steering.set(job.run, { turn: localTurn, job, send }),
        tool: (key, name, args) => this.tool(job, localTurn, key, name, args, blocked.has(key)),
        notice: (type, data) => {
          try {
            this.queue.check(job, true);
            s.event(type, refs, redactProcessData(data, processSecrets()), [last]);
          } catch {
            if (!lateLogged) {
              lateLogged = true;
              s.event('process.late.ignored', refs, { type, reason: '租约或世代已经失效，通知未应用到当前执行' }, [event]);
            }
            controller.abort();
          }
        },
      }));
      if (transfer && !controller.signal.aborted) {
        let candidate: Row | undefined;
        try { const value = JSON.parse(result.text); if (value && typeof value === 'object' && !Array.isArray(value)) candidate = value; } catch { /* Parsing is checked below. */ }
        if (candidate && !await this.beforeWorkflowDelivery(job, localTurn, candidate, controller.signal)) throw Object.assign(new Error('工作流候选提交被检查点拒绝'), { confirmed: true });
      }
      s.tx(() => {
        this.queue.check(job, true);
        const stopped = controller.signal.aborted;
        const end = s.event(
          stopped ? 'turn.cancelled' : 'turn.completed',
          refs,
          { length: result.text.length, usage: result.usage ?? null },
          [last, ...s.all('SELECT event FROM operations WHERE turn=?', localTurn).map((o) => o.event)],
        );
        s.exec(
          'UPDATE model_turns SET state=?,reply=?,usage=?,event=? WHERE id=?',
          stopped ? 'cancelled' : 'completed',
          redactProcessText(result.text, processSecrets(), 180000),
          JSON.stringify(result.usage ?? null),
          end,
          localTurn,
        );
        if (!stopped && transfer) {
          let candidate;
          try {
            candidate = JSON.parse(result.text);
          } catch {
            candidate = null;
          }
          if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
            const ev = s.event('workflow.forwarded', refs, { mode: 'adapter_output' }, [end]);
            this.artifacts.publish(job, localTurn, '交付结果', candidate, ev, true);
          } else {
            s.event('validation.rejected', refs, { reason: '执行器输出不是 JSON 对象' }, [end]);
            this.settle(job, 'processed', 'failed', '结构化交付解析失败', true);
            return;
          }
        }
        const a = s.one(
          "SELECT a.status FROM artifacts a JOIN events e ON e.id=a.event WHERE a.run=? AND a.name='交付结果' AND e.generation=? ORDER BY a.version DESC LIMIT 1",
          r.id,
          job.generation,
        );
        const pending = s.one("SELECT state FROM outbox WHERE run=? AND session=? AND generation=? AND id<>? AND state IN ('queued','waiting') ORDER BY CASE state WHEN 'queued' THEN 0 ELSE 1 END LIMIT 1", r.id, ss.id, job.generation, job.id);
        const status = stopped
          ? 'cancelled'
          : a?.status === 'accepted'
            ? pending ? pending.state === 'queued' ? 'queued' : 'waiting_input' : 'succeeded'
            : a?.status === 'approval'
              ? 'approval'
              : a?.status === 'rejected'
                ? 'rework'
                : 'waiting_input';
        this.settle(
          job,
          stopped ? 'cancelled' : 'processed',
          status,
          stopped ? '已结束本次执行' : '',
          true,
        );
      });
    } catch (err) {
      s.tx(() => {
        try {
          this.queue.check(job, true);
        } catch {
          return;
        }
        const stop = controller.signal.aborted;
        if (!sent && (err as Row).code === 'PROCESS_PAUSED' && !stop) {
          s.exec("UPDATE model_turns SET state='deferred' WHERE id=?", localTurn);
          s.exec("UPDATE run_attempts SET state='deferred' WHERE id=?", job.attempt);
          s.exec("UPDATE outbox SET state='queued',fence=fence+1,owner=NULL,until_ms=NULL,attempt=NULL WHERE id=?", job.id);
          s.exec("UPDATE message_deliveries SET state='queued' WHERE id=?", job.delivery);
          this.queue.release(job.attempt, 'slots'); this.queue.release(job.attempt, 'turns');
          if (s.one('SELECT run FROM paused_runs WHERE run=?', job.run)) s.exec("UPDATE paused_runs SET previous='queued' WHERE run=?", job.run);
          else s.exec("UPDATE runs SET status='queued',reason='暂停发生在派发前，等待恢复' WHERE id=?", job.run);
          s.event('dispatch.deferred', refs, { reason: '暂停前未派发，旧尝试保留' }, [last]);
          return;
        }
        const unknown = sent && !stop && !(err as Row).confirmed;
        const state = (err as Row).stopUnknown
            ? 'unknown'
            : stop || (err as Row).code === 'PROCESS_REJECTED'
              ? 'cancelled'
              : unknown
                ? 'unknown'
                : 'failed',
          why = safeError(err);
        s.event('turn.' + state, refs, { reason: why }, [last]);
        s.exec('UPDATE model_turns SET state=? WHERE id=?', state, localTurn);
        this.settle(job, state, state, why, state !== 'unknown');
        if (!sent) this.queue.release(job.attempt, 'turns');
      });
    } finally {
      clearTimeout(timer);
      clearInterval(heartbeat);
      this.steering.delete(job.run);
      s.exec("UPDATE steers SET state='expired' WHERE turn=? AND state='queued'", localTurn);
    }
  }
  settle(job: Row, state: string, status: string, reason: string, release: boolean) {
    const s = this.store;
    s.exec('UPDATE outbox SET state=?,until_ms=NULL WHERE id=?', state, job.id);
    s.exec('UPDATE run_attempts SET state=? WHERE id=?', state, job.attempt);
    s.exec("UPDATE message_deliveries SET state=? WHERE id=? AND state<>'replied'", state, job.delivery);
    if (s.one('SELECT run FROM paused_runs WHERE run=?', job.run))
      s.exec('UPDATE paused_runs SET previous=? WHERE run=?', status, job.run);
    else s.exec('UPDATE runs SET status=?,reason=? WHERE id=?', status, reason, job.run);
    if (release) this.queue.release(job.attempt, 'slots');
  }
  makeSession(run: string, provider: string, model: string | null, generation = 1) {
    const session = id();
    this.store.exec(
      'INSERT INTO sessions VALUES(?,?,?,?,?,?,?,1)',
      session,
      run,
      provider,
      model,
      null,
      join(this.store.dir, 'sessions', session),
      generation,
    );
    return session;
  }
}
