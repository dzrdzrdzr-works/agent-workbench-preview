import { setTimeout as delay } from 'node:timers/promises';
import { checkpointKinds, checkpointLabels, redactProcessData, type CheckpointKind } from '../contracts/process.ts';
import { processSecrets } from '../adapters/process-events.ts';
import { Store, id, now, hash, requireThat, type Row } from '../storage/store.ts';
import { freezeMember, word } from '../domain/contract.ts';
import { settings } from '../domain/call-settings.ts';
import type { Workbench } from './workbench.ts';
import { accountSwitchAvailability, switchAccount } from './account-switch.ts';

export function validCheckpoints(value: unknown): CheckpointKind[] {
  requireThat(Array.isArray(value) && value.length <= checkpointKinds.length && value.every(x => checkpointKinds.includes(x)), 'INVALID_CHECKPOINT', '检查点设置无效');
  return [...new Set(value)] as CheckpointKind[];
}
export class ProcessControl {
  private waiting = new Map<string, { finish: (decision: string) => void; active: () => void }>();
  private w: Workbench;
  constructor(w: Workbench) { this.w = w; }
  private get s(): Store { return this.w.store; }
  policy(run: string) {
    return [...new Set(this.w.queue.ancestors(run).flatMap(r => JSON.parse(r.spec).checkpoints ?? []))] as CheckpointKind[];
  }
  assertDispatch(job: Row, turn: string) {
    this.w.queue.check(job);
    const paused = this.w.queue.ancestors(job.run).some(r => r.status === 'paused');
    requireThat(!paused, 'PROCESS_PAUSED', '运行已暂停，模型请求尚未派发');
    if (this.policy(job.run).includes('before_dispatch')) requireThat(this.s.one("SELECT id FROM process_gates WHERE turn=? AND generation=? AND kind='before_dispatch' AND native_key='dispatch' AND state='allowed'", turn, job.generation), 'CHECKPOINT_REQUIRED', '模型请求必须先通过检查点');
  }
  assertTool(job: Row, turn: string, key: string, name: string) {
    const policy = this.policy(job.run);
    const kind = name === 'workbench_submit_task' && policy.includes('before_delivery') ? 'before_delivery' : policy.includes('before_tool') ? 'before_tool' : undefined;
    if (kind) requireThat(this.s.one("SELECT id FROM process_gates WHERE turn=? AND generation=? AND kind=? AND native_key=? AND state='allowed'", turn, job.generation, kind, key), 'CHECKPOINT_REQUIRED', '工作台工具必须先通过检查点');
  }
  async dispatch(job: Row, turn: string, signal: AbortSignal) {
    const paused = () => this.w.queue.ancestors(job.run).some(r => r.status === 'paused');
    if (paused()) this.s.event('process.dispatch.waiting', { ...job, turn }, { reason: '上层暂停，等待恢复后派发' });
    while (paused()) { this.w.queue.check(job); signal.throwIfAborted(); await delay(100, undefined, { signal }); }
    if (this.policy(job.run).includes('before_dispatch')) {
      const allowed = await this.gate(job, turn, 'before_dispatch', 'dispatch', {}, signal);
      requireThat(allowed, 'PROCESS_REJECTED', '本次模型派发已被用户拒绝');
    }
    while (paused()) { this.w.queue.check(job); signal.throwIfAborted(); await delay(100, undefined, { signal }); }
  }
  async tool(job: Row, turn: string, key: string, name: string, args: Row, signal: AbortSignal) {
    requireThat(typeof key === 'string' && key.length > 0 && key.length <= 512, 'INVALID', '工具调用编号无效');
    if (this.s.one('SELECT id FROM operations WHERE turn=? AND native=?', turn, key)) return true;
    const kind = name === 'workbench_submit_task' && this.policy(job.run).includes('before_delivery')
      ? 'before_delivery' : this.policy(job.run).includes('before_tool') ? 'before_tool' : undefined;
    return kind ? this.gate(job, turn, kind, key, { tool: name, input: args }, signal) : true;
  }
  async workflow(job: Row, turn: string, candidate: Row, signal: AbortSignal) {
    return this.policy(job.run).includes('before_delivery') ? this.gate(job, turn, 'before_delivery', 'workflow-output', { tool: '工作流转交候选', input: candidate }, signal) : true;
  }
  private async gate(job: Row, turn: string, kind: CheckpointKind, nativeKey: string, details: Row, signal: AbortSignal): Promise<boolean> {
    this.w.queue.check(job); signal.throwIfAborted();
    const previous = this.s.one('SELECT * FROM process_gates WHERE turn=? AND kind=? AND native_key=?', turn, kind, nativeKey);
    if (previous && previous.state !== 'waiting') return previous.state === 'allowed';
    requireThat(!previous, 'CHECKPOINT_BUSY', '同一执行动作正在等待处理');
    const request = id();
    requireThat(this.s.need("SELECT count(*) n FROM process_gates WHERE root=? AND state='waiting'", job.root).n < 64, 'CHECKPOINT_LIMIT', '等待检查点达到上限');
    const safe = redactProcessData(details, processSecrets());
    this.s.tx(() => {
      const event = this.s.event('process.gate.waiting', { ...job, turn }, { gate: request, kind, title: checkpointLabels[kind], ...safe });
      this.s.exec("INSERT INTO process_gates VALUES(?,?,?,?,?,?,?,'waiting',?,?,NULL)", request, job.root, job.run, turn, job.generation, kind, nativeKey, JSON.stringify(safe), event);
    });
    return new Promise<boolean>((resolve) => {
      const active = () => { this.w.queue.check(job); signal.throwIfAborted(); };
      const finish = (decision: string) => {
        if (!this.waiting.delete(request)) return;
        signal.removeEventListener('abort', cancelled);
        try { active(); } catch { decision = 'expired'; }
        this.s.tx(() => {
          const event = this.s.event('process.gate.closed', { ...job, turn }, { gate: request, kind, decision }, [this.s.need('SELECT event FROM process_gates WHERE id=?', request).event]);
          this.s.exec('UPDATE process_gates SET state=?,decision_event=? WHERE id=? AND state=\'waiting\'', decision, event, request);
        });
        resolve(decision === 'allowed');
      };
      const cancelled = () => finish('cancelled');
      this.waiting.set(request, { finish, active });
      signal.addEventListener('abort', cancelled, { once: true });
      if (signal.aborted) cancelled();
    });
  }
  respond(gate: string, decision: string) {
    requireThat(['allowed', 'denied'].includes(decision), 'INVALID', '检查点决定无效');
    const pending = this.waiting.get(gate);
    requireThat(pending, 'CHECKPOINT_EXPIRED', '检查点不属于当前活动执行，请核对状态');
    pending.active();
    requireThat(this.s.need('SELECT state FROM process_gates WHERE id=?', gate).state === 'waiting', 'CHECKPOINT_EXPIRED', '检查点已经结束');
    this.s.afterCommit(() => pending.finish(decision));
    return { id: gate, decision };
  }
  configure(rootId: string, points: unknown) {
    const root = this.s.need('SELECT * FROM runs WHERE id=? AND parent IS NULL', rootId);
    requireThat(root.status === 'draft' && !this.s.one('SELECT t.id FROM model_turns t JOIN sessions ss ON ss.id=t.session JOIN runs r ON r.id=ss.run WHERE r.root=?', root.id), 'STATE', '检查点只能在首次派发前设置；运行后的变更请创建显式分支');
    const spec = { ...JSON.parse(root.spec), checkpoints: validCheckpoints(points) };
    spec.contractHash = this.w.contract(spec);
    this.s.exec('UPDATE runs SET spec=? WHERE id=?', JSON.stringify(spec), root.id);
    this.s.event('process.policy.changed', { root: root.id, run: root.id, generation: root.generation, contract: spec.contractHash }, { checkpoints: spec.checkpoints, effective: '首次派发前' });
    return { id: root.id };
  }
  available(run: Row) {
    const active = this.s.one("SELECT * FROM outbox WHERE run=? AND state IN ('leased','dispatching','accepted','unknown')", run.id);
    const terminal = ['succeeded', 'failed', 'cancelled', 'unknown', 'stopping'].includes(run.status);
    const liveTree = run.kind === 'team' ? this.s.one("WITH RECURSIVE tree(id) AS (SELECT id FROM runs WHERE id=? UNION ALL SELECT r.id FROM runs r JOIN tree t ON r.parent=t.id) SELECT o.id FROM outbox o JOIN tree t ON t.id=o.run WHERE o.state IN ('leased','dispatching','accepted') LIMIT 1", run.id) : active;
    const rootBusy = this.s.one("SELECT o.id FROM outbox o JOIN runs r ON r.id=o.run WHERE r.root=? AND o.state IN ('leased','dispatching','accepted','unknown')", run.root);
    const rootPaused = this.w.queue.ancestors(run.id).some(r => r.status === 'paused' || r.status === 'draft');
    const bound = this.s.one('SELECT id FROM sessions WHERE run=? AND active=1', run.id);
    return {
      account_switch: accountSwitchAvailability(this.w, run),
      pause: { enabled: !terminal && run.status !== 'paused', strength: 'runtime', reason: '只暂停新派发，已开始的调用继续' },
      resume: { enabled: run.status === 'paused', strength: 'runtime', reason: '恢复后按已有规则继续派发' },
      stop: { enabled: !['stopping', 'cancelled'].includes(run.status) && (!terminal || !!liveTree) && (run.status !== 'unknown' || run.kind === 'team' && !!liveTree), strength: liveTree ? 'provider' : 'runtime', reason: run.status === 'unknown' ? '只停止已知活动句柄，未知回合仍须核对' : liveTree ? '请求取消并等待受管执行结束；不撤销外部动作' : '取消尚未派发的工作' },
      steer: { enabled: this.w.steering.has(run.id), strength: 'provider', reason: this.w.steering.has(run.id) ? '向当前原生回合追加；接受不代表一定采纳' : '此回合没有原生追加句柄，可以发送后续消息' },
      amend: { enabled: run.kind === 'agent' && !!bound && !rootBusy && rootPaused && ['draft', 'paused', 'queued', 'waiting_input', 'waiting_dependency', 'rework'].includes(run.status), strength: 'runtime', reason: '需要草稿或暂停且无活动／未知回合；新建世代和干净会话，只影响后续派发' },
      replace: { enabled: run.kind === 'agent' && !!bound && !active && !['unknown', 'stopping'].includes(run.status), strength: 'runtime', reason: '新建干净会话，只移交明确选中的合格产物' },
    };
  }
  command(args: Row) {
    const root = this.s.need('SELECT * FROM runs WHERE id=? AND parent IS NULL', args.root);
    const action = word(args.action, '控制动作', 40);
    requireThat(['pause', 'resume', 'stop', 'steer', 'message', 'gate', 'native_permission', 'amend', 'replace', 'reconcile', 'retry', 'approve', 'account_switch'].includes(action), 'INVALID_ACTION', '控制动作未接入');
    requireThat(args.view !== 'history', 'READ_ONLY_HISTORY', '历史视图只读，请先返回当前过程');
    if (args.scope === 'team') requireThat(args.tree === this.tree(root.id), 'STALE_GENERATION', '团队成员或合同已变化，请刷新后重新选择');
    const targets: Row[] = args.scope === 'team' ? [root] : (Array.isArray(args.targets) ? args.targets : []).map((t: Row) => this.s.need('SELECT * FROM runs WHERE id=? AND root=?', t.id, root.id));
    requireThat(targets.length >= 1 && targets.length <= 64 && new Set(targets.map(r => r.id)).size === targets.length, 'INVALID_TARGET', '请选择有效且不重复的目标');
    const batch = id();
    const results = [];
    for (const target of targets) {
      const op = id();
      const expected = args.scope === 'team' ? args.generation : args.targets.find((t: Row) => t.id === target.id)?.generation;
      let state = 'requested', related: string | null = null, result: Row = {};
      const event = this.s.event('process.control.requested', { root: root.id, run: target.id, generation: target.generation }, { operation: op, batch, action, expectedGeneration: Number.isSafeInteger(expected) ? expected : null });
      try {
        result = this.s.tx(() => {
          requireThat(expected === target.generation, 'STALE_GENERATION', '目标已进入新的执行世代，请刷新后重试');
          const expectedContract = args.scope === 'team' ? undefined : args.targets.find((t: Row) => t.id === target.id)?.contract;
          if (expectedContract) requireThat(expectedContract === JSON.parse(target.spec).contractHash, 'STALE_CONTRACT', '成员合同已变化，请刷新后重新选择');
          if (args.turn && ['stop', 'steer'].includes(action)) requireThat(this.s.one("SELECT t.id FROM model_turns t JOIN run_attempts a ON a.id=t.attempt JOIN outbox o ON o.id=a.job WHERE t.id=? AND o.run=? AND o.state IN ('leased','dispatching','accepted')", args.turn, target.id), 'STALE_TURN', '当前活动回合已变化，操作没有发送');
          const options = this.available(target);
          if (action in options) requireThat(options[action as keyof typeof options].enabled, 'CONTROL_UNAVAILABLE', options[action as keyof typeof options].reason);
          if (['pause', 'resume', 'stop', 'steer'].includes(action)) return this.w.command(action, { id: target.id, body: args.body });
          if (action === 'message') return this.w.command('message', { id: target.id, body: word(args.body, '后续指令'), call: args.call });
          if (action === 'gate') {
            const gate = this.s.need('SELECT * FROM process_gates WHERE id=? AND run=? AND generation=?', args.gate, target.id, target.generation);
            return this.respond(gate.id, args.decision);
          }
          if (action === 'native_permission') {
            const request = this.s.need('SELECT * FROM native_permissions WHERE id=? AND run=?', args.request, target.id);
            return this.w.permissions.respond(request.id, args.optionId);
          }
          if (action === 'amend') return this.amend(target, args);
          if (action === 'account_switch') return switchAccount(this.w, target, args);
          if (action === 'replace') return this.w.command('replace', { ...args.change, id: target.id });
          if (action === 'reconcile') return this.w.command('reconcile', { id: target.id, decision: args.decision, reason: word(args.body, '核对依据') });
          if (action === 'retry') return this.w.command('retry', { id: target.id, start: false });
          if (action === 'approve') {
            this.s.need('SELECT id FROM artifacts WHERE id=? AND run=?', args.artifact, target.id);
            return this.w.command('approve', { id: args.artifact, hash: args.hash });
          }
          throw Error('未支持的控制动作');
        });
        related = action === 'steer' ? result.id : action === 'gate' ? args.gate : action === 'native_permission' ? args.request : null;
        if (!['stop', 'steer', 'gate', 'native_permission'].includes(action)) state = 'confirmed';
        if (action === 'stop' && this.s.need('SELECT status FROM runs WHERE id=?', target.id).status === 'cancelled') state = 'confirmed';
      } catch (err) { state = 'rejected'; result = { reason: (err as Error).message, code: (err as Row).code ?? 'CONTROL_REJECTED' }; }
      const safe = redactProcessData(result, processSecrets());
      const generation = this.s.need('SELECT generation FROM runs WHERE id=?', target.id).generation;
      this.s.exec('INSERT INTO process_controls VALUES(?,?,?,?,?,?,?,?,?,?,?)', op, batch, root.id, target.id, generation, action, state, related, JSON.stringify(safe), now(), event);
      this.s.event('process.control.' + state, { root: root.id, run: target.id, generation }, { operation: op, batch, action, result: safe }, [event]);
      results.push({ id: op, run: target.id, state, result: safe });
      if (args.scope === 'team' && state !== 'rejected' && ['pause', 'resume', 'stop'].includes(action)) {
        for (const child of this.s.all("SELECT * FROM runs WHERE root=? AND kind='agent' ORDER BY rowid", root.id)) {
          const childOp = id();
          const childState = action !== 'stop' ? 'confirmed' : child.status === 'cancelled' ? 'confirmed' : child.status === 'unknown' ? 'unknown' : ['succeeded', 'failed'].includes(child.status) && !this.s.one("SELECT id FROM outbox WHERE run=? AND state IN ('leased','dispatching','accepted')", child.id) ? 'no_change' : 'requested';
          const childResult = action === 'pause' ? { coveredBy: root.id, effect: '上级暂停后续派发，不取消该成员正在执行的调用' } : action === 'resume' ? { coveredBy: root.id, effect: '上级恢复；成员自身的暂停或检查点仍然生效' } : { coveredBy: root.id, memberState: child.status, effect: '逐成员等待受管执行结束；不撤销外部动作' };
          const childEvent = this.s.event('process.control.' + childState, { root: root.id, run: child.id, generation: child.generation }, { operation: childOp, batch, action, result: childResult }, [event]);
          this.s.exec('INSERT INTO process_controls VALUES(?,?,?,?,?,?,?,?,?,?,?)', childOp, batch, root.id, child.id, child.generation, action, childState, null, JSON.stringify(childResult), now(), childEvent);
          results.push({ id: childOp, run: child.id, state: childState, result: childResult });
        }
      }
    }
    return { id: batch, results };
  }
  private amend(run: Row, args: Row) {
    const s = this.s, spec = JSON.parse(run.spec), previous = s.need('SELECT * FROM sessions WHERE run=? AND active=1', run.id);
    const shrink = (key: string) => {
      const next = args.change?.[key] ?? spec[key];
      requireThat(Array.isArray(next) && next.every((v: string) => spec[key].includes(v)), 'PERMISSION_EXPANSION', '此处只能收紧既有范围，扩大权限请重新配置任务');
      return next;
    };
    const inputKeys = shrink('inputKeys');
    const override = args.change?.inputs ?? {};
    requireThat(override && typeof override === 'object' && !Array.isArray(override) && Object.keys(override).every(k => inputKeys.includes(k)), 'INPUT_SCOPE', '输入包含未授权字段');
    const next = freezeMember({ ...spec, resumeFrom: undefined, forkFrom: undefined, accountHandoff: undefined, goal: args.change?.goal === undefined ? spec.goal : word(args.change.goal, '成员目标'), tools: shrink('tools'), targets: shrink('targets'), inputKeys, inputs: Object.fromEntries(Object.entries({ ...spec.inputs, ...override }).filter(([k]) => inputKeys.includes(k))), callDefaults: settings({ ...spec.callDefaults, ...(args.change?.call ?? {}) }, spec.provider) });
    next.contractHash = this.w.contract(next);
    const generation = run.generation + 1;
    s.exec('INSERT OR IGNORE INTO generations VALUES(?,?,?,?,?)', run.id, run.generation, run.spec, previous.id, now());
    s.exec("UPDATE message_deliveries SET state='cancelled' WHERE id IN (SELECT delivery FROM outbox WHERE run=? AND state IN ('queued','waiting'))", run.id);
    s.exec("UPDATE outbox SET state='cancelled',fence=fence+1 WHERE run=? AND state IN ('queued','waiting')", run.id);
    s.exec('UPDATE sessions SET active=0 WHERE id=?', previous.id);
    const session = this.w.makeSession(run.id, spec.provider, next.model ?? null, generation);
    s.exec('UPDATE sessions SET cwd=? WHERE id=?', previous.cwd, session);
    const root = s.need('SELECT status FROM runs WHERE id=?', run.root);
    const state = run.status === 'draft' ? 'draft' : run.status === 'waiting_dependency' ? 'waiting_dependency' : 'waiting_input';
    s.exec('UPDATE runs SET spec=?,generation=?,status=?,reason=? WHERE id=?', JSON.stringify(next), generation, state, '新世代；历史保留，后续使用干净会话', run.id);
    s.exec('DELETE FROM paused_runs WHERE run=?', run.id);
    s.exec('INSERT INTO generations VALUES(?,?,?,?,?)', run.id, generation, JSON.stringify(next), session, now());
    const event = s.event('process.member.amended', { root: run.root, run: run.id, generation, session, contract: next.contractHash }, { previousGeneration: run.generation, newSession: true, effect: '仅后续调用', changed: Object.keys(args.change ?? {}) });
    if (!['draft', 'waiting_dependency'].includes(state) && root.status !== 'draft') this.w.router.send(run.id, args.body || next.goal || spec.taskTitle, 'assignment', { parent: event });
    return { id: run.id, generation, session, effect: '仅后续调用，原生历史未移交' };
  }
  refresh() {
    for (const row of this.s.all("SELECT * FROM process_controls WHERE state='requested'")) {
      let state: string | undefined, result: Row = {};
      if (row.action === 'stop') {
        const run = this.s.need('SELECT status,generation FROM runs WHERE id=?', row.run);
        const oldReceipt = this.s.one("SELECT id FROM events WHERE run=? AND generation=? AND type='turn.cancelled' AND observed>=? LIMIT 1", row.run, row.generation, row.requested);
        if (oldReceipt || run.status === 'cancelled' && run.generation === row.generation) { state = 'confirmed'; result = { basis: '受管执行结束', event: oldReceipt?.id ?? null, remoteSideEffects: '已发生的外部动作不回滚' }; }
        else if (run.status === 'unknown') { state = 'unknown'; result = { reason: '执行结果或停止未确认，请核对' }; }
        else if (run.generation !== row.generation) { state = 'unknown'; result = { reason: '目标已经进入新世代；此请求不会作用于新会话，请查看旧执行记录' }; }
        else if (['failed', 'succeeded'].includes(run.status)) { state = 'no_change'; result = { reason: '目标已结束，没有新增取消效果' }; }
      } else if (row.action === 'steer') {
        const request = this.s.one('SELECT state FROM steers WHERE id=?', row.related);
        if (request && request.state !== 'queued' && request.state !== 'sent') { state = request.state === 'accepted' ? 'confirmed' : request.state === 'unknown' ? 'unknown' : 'rejected'; result = { nativeState: request.state, effect: '执行器接受不等于采纳，查看后续输出' }; }
      } else if (row.action === 'gate') {
        const gate = this.s.one('SELECT state FROM process_gates WHERE id=?', row.related);
        if (gate && gate.state !== 'waiting') { state = ['allowed', 'denied'].includes(gate.state) ? 'confirmed' : 'rejected'; result = { decision: gate.state }; }
      } else if (row.action === 'native_permission') {
        const request = this.s.one('SELECT state FROM native_permissions WHERE id=?', row.related);
        if (request && request.state !== 'waiting') { state = ['allow_once', 'reject_once'].includes(request.state) ? 'confirmed' : 'rejected'; result = { decision: request.state, effect: '仅本次审批，不代表工具执行成功' }; }
      }
      if (state) this.s.tx(() => { this.s.exec('UPDATE process_controls SET state=?,result=? WHERE id=?', state, JSON.stringify(result), row.id); this.s.event('process.control.' + state, { root: row.root, run: row.run, generation: row.generation }, { operation: row.id, batch: row.batch, action: row.action, result }, [row.event]); });
    }
    for (const gate of this.s.all("SELECT g.* FROM process_gates g JOIN model_turns t ON t.id=g.turn JOIN run_attempts a ON a.id=t.attempt JOIN outbox o ON o.id=a.job WHERE g.state='waiting' AND (o.state NOT IN ('leased','dispatching','accepted') OR o.until_ms<=?)", Date.now())) {
      const pending = this.waiting.get(gate.id);
      if (pending) { pending.finish('expired'); continue; }
      this.s.exec("UPDATE process_gates SET state='expired' WHERE id=?", gate.id);
      this.s.event('process.gate.closed', { root: gate.root, run: gate.run, turn: gate.turn, generation: gate.generation }, { gate: gate.id, kind: gate.kind, decision: 'expired', reason: '原租约已失效，不恢复旧审批' }, [gate.event]);
    }
  }
  canRespond(gate: string) { try { const pending = this.waiting.get(gate); if (!pending) return false; pending.active(); return true; } catch { return false; } }
  tree(root: string) { return hash(JSON.stringify(this.s.all('SELECT id,generation,spec FROM runs WHERE root=? ORDER BY id', root).map(r => [r.id, r.generation, JSON.parse(r.spec).contractHash]))); }
}
