import { Inputs } from '../tools/inputs.ts';
import { Engine } from './engine.ts';
import { join } from 'node:path';
import { Projects, existingDirectory, projectDirectory } from '../domain/projects.ts';
import { settings, rules } from '../domain/call-settings.ts';
import { applyTaskProfiles } from '../domain/call-settings.ts';
import { id, now, hash, requireThat, Fault, type Row } from '../storage/store.ts';
import { freezeMember, limits, word, acyclic, strategies, triggers } from '../domain/contract.ts';
import { publishDefinition } from '../domain/definitions.ts';
import { teamSchema } from '../contracts/tools.ts';
import { review } from '../tools/review.ts';
import { schedule, tickSchedules, branchAllowed } from './scheduling.ts';
import { control } from './lifecycle.ts';
import { exportIntent, drainEffects, reconcileEffect } from '../tools/effects.ts';
import { requestBackup } from '../storage/backup.ts';
import { setLocation } from '../adapters/settings.ts';
import { validateSchema } from '../tools/artifacts.ts';
import { ProcessControl, validCheckpoints } from './process-control.ts';
import { Accounts } from './accounts.ts';
import type { AccountContext } from '../adapters/account-context.ts';
import type { NativeIdentity } from '../adapters/account-check.ts';
import { ChatHistory } from '../adapters/chat-history.ts';
import { createNativeTeam } from './native-team.ts';
import { changeRoutes, messageMany } from './communication.ts';
import { membership } from './membership.ts';
import { analysisTeam } from '../domain/analysis-team.ts';
import { flushMail, waive } from '../messaging/mail.ts';
import { dependencyInputs, prerequisites } from './dependency-inputs.ts';
import { Configuration, type ConfigurationRequest } from './configuration.ts';
import { configurationTools } from '../contracts/configuration.ts';
export class Workbench extends Engine {
  projects = new Projects(this.store);
  process = new ProcessControl(this);
  accounts = new Accounts(this.store);
  chatHistory = new ChatHistory(this.store.dir);
  configuration = new Configuration(this);
  override extraTools(run: Row) {
    const scope = this.configuration.scope(run);
    return scope ? configurationTools.filter(tool => scope.allowStart || tool.name !== 'workbench_start_draft') : [];
  }
  override callExtraTool(run: Row, name: string, args: Row, key: string) {
    const scope = this.configuration.scope(run);
    requireThat(scope, 'TOOL_DENIED', '此成员没有配置工作台的权限');
    return this.configuration.call(name, args, key, scope);
  }
  override accountContext(spec: Row) { return this.accounts.runtime(spec.provider, spec.accountProfile); }
  override bindAccountContext(session: string, context: AccountContext, refs: Row) { this.accounts.bind(session, context, refs); }
  override verifyAccountIdentity(session: string, context: AccountContext, identity: NativeIdentity, refs: Row) { return this.accounts.verify(session, context, identity, refs); }
  override assertAccountIdentity(context: AccountContext, turn: string) { this.accounts.assertDispatch(context, turn); }
  override beforeModelDispatch(job: Row, turn: string, signal: AbortSignal) { return this.process.dispatch(job, turn, signal); }
  override assertModelDispatch(job: Row, turn: string) { this.process.assertDispatch(job, turn); }
  override assertToolExecution(job: Row, turn: string, key: string, name: string) { this.process.assertTool(job, turn, key, name); }
  override beforeToolCall(job: Row, turn: string, key: string, name: string, args: Row, signal: AbortSignal) { return this.process.tool(job, turn, key, name, args, signal); }
  override beforeWorkflowDelivery(job: Row, turn: string, candidate: Row, signal: AbortSignal) { return this.process.workflow(job, turn, candidate, signal); }
  state() {
    const s = this.store;
    return {
      revision: s.revision(),
      externalEffects: s.all('SELECT id,run,artifact,state,path,receipt FROM external_effects'),
      runtime: { pid: process.pid, uptime: process.uptime(), checked: new Date().toISOString() },
      runs: s.all('SELECT * FROM runs ORDER BY rowid').map((r) => ({ ...r, spec: JSON.parse(r.spec) })),
      sessions: s
        .all(
          "SELECT s.id,s.run,s.provider,s.model,s.native,s.generation,s.active,s.cwd AS workspace,(SELECT e.body FROM events e WHERE e.session=s.id AND e.type='provider.identity' ORDER BY e.seq DESC LIMIT 1) identity FROM sessions s",
        )
        .map((v) => ({ ...v, identity: v.identity ? JSON.parse(v.identity) : null })),
      events: s.events(0, undefined, -1),
      projects: this.projects.list(),
      permissionRequests: this.permissions.list(),
      processGates: s.all("SELECT id,root,run,turn,generation,kind,state FROM process_gates WHERE state='waiting'"),
      accounts: this.accounts.list(),
      providers: s.all('SELECT body FROM provider_checks').map((r) => JSON.parse(r.body)),
      definitions: s
        .all(
          'SELECT d.* FROM definitions d JOIN (SELECT id,max(version) version FROM definitions GROUP BY id) v USING(id,version)',
        )
        .map((d) => ({ ...d, body: JSON.parse(d.body) })),
      deliveries: s
        .all(
          `SELECT d.*,m.sender,m.recipient,m.kind,m.body,m.reply_to,m.event,l.mode,l.channel,l.state AS response,l.answer,
            (SELECT e.id FROM causes c JOIN events e ON e.id=c.parent
             WHERE c.child=m.event AND e.type='message.group' LIMIT 1) AS batch
            FROM message_deliveries d JOIN messages m ON m.id=d.message LEFT JOIN mail l ON l.message=m.id`,
        )
        .map((d) => ({ ...d, attachments: new Inputs(s).list(d.message) })),
      turns: s
        .all(
          "SELECT t.*,(SELECT e.body FROM events e WHERE e.turn=t.id AND e.type='provider.call.applied' ORDER BY e.seq DESC LIMIT 1) AS applied FROM model_turns t",
        )
        .map((t) => ({
          ...t,
          manifest: JSON.parse(t.manifest),
          applied: t.applied ? JSON.parse(t.applied) : null,
          usage: t.usage ? JSON.parse(t.usage) : null,
        })),
      artifacts: s.all("SELECT a.*,json_extract(e.body,'$.holds') AS holds FROM artifacts a JOIN events e ON e.id=a.event")
        .map(a=>({...a,id:a.id,holds:JSON.parse(a.holds ?? '[]')})),
      budgets: s.all('SELECT * FROM budgets'),
      dependencies: s.all('SELECT * FROM dependencies'),
      schedules: s.all('SELECT * FROM schedules'),
      validators: s.all(
        'SELECT name,max(version) version FROM trusted_validators GROUP BY name ORDER BY name',
      ),
      validations: s.all('SELECT * FROM validations'),
      operations: s.all('SELECT id,turn,tool,state,event FROM operations'),
    };
  }
  artifact(aid: string) {
    return this.artifacts.read(this.store.need('SELECT hash FROM artifacts WHERE id=?', aid).hash);
  }
  preview(args: Row) {
    const s = this.store;
    s.db.exec('SAVEPOINT plan_preview');
    try {
      const { id: root } = this.create({ ...args, trigger: 'manual' });
      this.launch(root);
      const r = s.need('SELECT spec FROM runs WHERE id=?', root);
      return {
        limits: JSON.parse(r.spec).limits,
        teamVersion: JSON.parse(r.spec).teamVersion,
        project: JSON.parse(r.spec).project,
        nodes: s
          .all('SELECT * FROM runs WHERE root=? AND parent IS NOT NULL ORDER BY rowid', root)
          .map((n) => {
            const p = JSON.parse(n.spec);
            return {
              name: n.name,
              provider: p.provider,
              model: p.model,
              defaults: p.callDefaults ?? {},
              stages: p.callRules ?? {},
              workspaceAccess: p.workspaceAccess ?? 'read-only',
              workspace: p.workspace,
              inputs: p.inputKeys,
              targets: p.targets,
              links:p.links, inputRules:p.inputRules, muted:p.muted, groups:p.groups,
              broadcast: p.broadcast,
              key: p.key,
              needs: p.needs,
              analysisPhase: p.analysisPhase,
              reason: n.reason || (n.status === 'queued' ? '触发后立即派发' : '随团队启动'),
              goal: p.goal,
              responsibilityName: p.responsibilityName,
              responsibilityVersion: p.responsibilityVersion,
            };
          }),
      };
    } finally {
      s.db.exec('ROLLBACK TO plan_preview');
      s.db.exec('RELEASE plan_preview');
    }
  }
  create(args: Row, configurationAssistant?: ConfigurationRequest) {
    const title = word(args.title, '任务目标');
    const root = id(),
      s = this.store;
    const template = args.teamId
      ? args.teamVersion === undefined
        ? s.need(
            "SELECT * FROM definitions WHERE id=? AND kind='team' ORDER BY version DESC LIMIT 1",
            args.teamId,
          )
        : s.need(
            "SELECT * FROM definitions WHERE id=? AND kind='team' AND version=?",
            args.teamId,
            args.teamVersion,
          )
      : null;
    const { configurationAssistant: _reserved, ...source } = template
      ? { ...JSON.parse(template.body), teamId: template.id, teamVersion: template.version }
      : args;
    if (source.inputSchema)
      requireThat(
        validateSchema(source.inputSchema, args.inputs ?? {}).pass,
        'INPUT_SCHEMA',
        '团队输入不符合合同',
      );
    const strategy = args.strategy ?? source.strategy ?? 'parallel',
      trigger = args.trigger ?? source.trigger ?? 'manual';
    requireThat(
      strategies.includes(strategy) && triggers.includes(trigger),
      'INVALID',
      '启动或协作方式无效',
    );
    const spec = {
      ...source,
      ...(configurationAssistant ? { configurationAssistant } : {}),
      title,
      taskTitle: title,
      key: 'team',
      strategy,
      trigger,
      limits: limits(source.limits ?? {}, args.limits ?? {}),
      inputs: args.inputs ?? {},
      schema: source.schema ?? { type: 'object', required: ['results'] },
      members: applyTaskProfiles(source.members ?? [], args.memberCalls),
      checkpoints: validCheckpoints(args.checkpoints ?? source.checkpoints ?? []),
      workdir: undefined as string | undefined,
      contractHash: '',
    };
    const projectChoice = Object.hasOwn(args, 'project') ? args.project : source.defaultProject;
    if (source.analysisLead) {
      spec.members = analysisTeam(spec.members, source.analysisLead,source.phases);
      spec.strategy = 'dependency';
      if (args.limits?.turns === undefined) spec.limits.turns = Math.max(spec.limits.turns, spec.members.length);
      requireThat(spec.limits.turns >= spec.members.length, 'LIMIT', '回合预算不足以完成所有分析阶段');
      // Replays already contain the expanded stages.
      delete (spec as Row).analysisLead;
    }
    const project = projectChoice ? this.projects.bind(projectChoice) : undefined;
    Object.assign(spec, { project, projectChoice: projectChoice ?? null });
    if (args.workdir) {
      requireThat(
        spec.members.some((m: Row) => m.provider === 'codex' && m.workspaceAccess === 'task-write'),
        'INVALID_PATH',
        '团队未启用 Codex 工作目录写入',
      );
      spec.workdir = projectDirectory(args.workdir, s.dir);
    }
    spec.contractHash = hash(JSON.stringify(spec));
    requireThat(
      Array.isArray(spec.members) && spec.members.length >= 1 && spec.members.length <= 32,
      'INVALID',
      '团队需要 1–32 个成员',
    );
    s.exec(
      'INSERT INTO runs(id,root,parent,name,kind,status,spec,created) VALUES(?,?,NULL,?,?,?,?,?)',
      root,
      root,
      title,
      'team',
      'draft',
      JSON.stringify(spec),
      now(),
    );
    s.exec('INSERT INTO budgets(run) VALUES(?)', root);
    const rootEvt = s.event(
      'task.created',
      { root, run: root, generation: 1, contract: spec.contractHash },
      { title, strategy, trigger, checkpoints: spec.checkpoints },
    );
    this.expand(root, root, spec, rootEvt, []);
    if (trigger === 'task') this.launch(root);
    if (trigger === 'time') {
      schedule(s, root, args);
      s.exec("UPDATE runs SET status='waiting_trigger',reason='等待定时时间' WHERE id=?", root);
    }
    if (trigger === 'dependency') {
      const prerequisite = s.need(
        'SELECT id FROM runs WHERE id=? AND parent IS NULL',
        args.afterRun ?? '',
      );
      s.exec('INSERT INTO dependencies VALUES(?,?)', root, prerequisite.id);
      s.exec("UPDATE runs SET status='waiting_dependency',reason='等待前置团队验收' WHERE id=?", root);
    }
    return { id: root };
  }
  expand(parent: string, root: string, group: Row, parentEvent: string, stack: string[]) {
    const s = this.store,
      keys: string[] = [],
      deps: [string, string][] = [];
    const mapping = new Map<string, string>();
    for (const [index, raw] of group.members.entries()) {
      const member: Row = { ...raw };
      if (member.responsibilityId) {
        const role = member.responsibilityVersion === undefined ? s.need(
          "SELECT * FROM definitions WHERE id=? AND kind='responsibility' ORDER BY version DESC LIMIT 1", member.responsibilityId,
        ) : s.need(
          "SELECT * FROM definitions WHERE id=? AND kind='responsibility' AND version=?", member.responsibilityId, member.responsibilityVersion,
        );
        const body = JSON.parse(role.body);
        Object.assign(member, { ...body, ...raw, responsibilityName: body.name, responsibilityVersion: role.version });
      }
      if (member.definitionId) {
        const d = s.need(
          "SELECT * FROM definitions WHERE id=? AND kind IN ('agent','responsibility') ORDER BY version DESC LIMIT 1",
          member.definitionId,
        );
        Object.assign(member, { ...JSON.parse(d.body), ...raw, definitionVersion: d.version });
      }
      const key = word(member.key, '成员标识', 80);
      keys.push(key);
      const run = id();
      mapping.set(key, run);
      const needs = member.needs ?? [];
      for (const n of needs) deps.push([key, n]);
      if (['sequence', 'review'].includes(group.strategy) && index)
        deps.push([key, group.members[index - 1].key]);
      if (group.strategy === 'review' && index > 0)
        member.goal =
          (member.goal || group.taskTitle) +
          '\n独立复核前置产物，引用其版本和判断依据。允许没有发现，完成本轮后提交结果。';
      if (member.when) {
        requireThat(member.when.field && member.when.member, 'INVALID', '条件分支需要成员和字段');
        deps.push([key, member.when.member]);
      }
      const childTeam = member.embedded
        ? {
            id: 'snapshot-' + run,
            version: member.teamVersion ?? 1,
            body: JSON.stringify(member.embedded),
          }
        : member.teamId
          ? s.need(
              "SELECT * FROM definitions WHERE id=? AND kind='team' ORDER BY version DESC LIMIT 1",
              member.teamId,
            )
          : null;
      requireThat(
        !childTeam || (!stack.includes(childTeam.id) && stack.length < 2),
        'CYCLE',
        '嵌套团队引用循环或超出 3 层',
      );
      const inheritedInputs = Object.fromEntries(
        Object.entries(member.branchInputs ?? group.inputs ?? {}).filter(([k]) =>
          (member.inputKeys ?? []).includes(k),
        ),
      );
      if (member.validator?.startsWith('local:')) {
        const name = member.validator.slice(6);
        const registered = member.validatorHash
          ? s.need(
              'SELECT hash FROM trusted_validators WHERE name=? AND hash=?',
              name,
              member.validatorHash,
            )
          : s.need(
              'SELECT hash FROM trusted_validators WHERE name=? ORDER BY version DESC LIMIT 1',
              name,
            );
        member.validatorHash = registered.hash;
      }
      const spec: Row = childTeam
        ? {
            ...JSON.parse(childTeam.body),
            key,
            teamId: childTeam.id,
            teamVersion: childTeam.version,
            definitionVersion: childTeam.version,
            inputs: inheritedInputs,
            taskTitle: group.taskTitle,
            project: group.project,
            workdir: group.workdir,
            limits: limits(group.limits, JSON.parse(childTeam.body).limits ?? {}),
            contractHash: '',
          }
        : freezeMember({ ...member, key, inputs: inheritedInputs, taskTitle: group.taskTitle }, group);
      if (childTeam) {
        spec.schema ??= teamSchema;
        if (group.workspaceAccess === 'read-only') spec.workspaceAccess = 'read-only';
        for (const permission of ['tools', 'targets', 'inputKeys']) {
          const parentList = group[permission];
          if (Array.isArray(parentList))
            spec[permission] = (spec[permission] ?? parentList).filter((k: string) =>
              parentList.includes(k),
            );
        }
        spec.hard = [...(group.hard ?? []), ...(spec.hard ?? [])];
        spec.contractHash = hash(JSON.stringify(spec));
      }

      if (!childTeam) {
        spec.workspace = this.projects.workspace(
          spec.provider,
          spec.workspaceChoice,
          group.project,
          spec.workspaceAccess === 'task-write',
        );
        if (spec.workspace.binding)
          spec.workspaceAccess = spec.workspace.mode === 'write' ? 'task-write' : 'read-only';
        else if (spec.workspaceChoice?.mode === 'isolated') spec.workspaceAccess = 'read-only';
        spec.contractHash = this.contract(spec);
      }
      if (spec.schema) validateSchema(spec.schema, {});
      if (!childTeam) this.accounts.get(spec.provider, spec.accountProfile);

      s.exec(
        'INSERT INTO runs(id,root,parent,name,kind,status,spec,created) VALUES(?,?,?,?,?,?,?,?)',
        run,
        root,
        parent,
        member.name ?? key,
        childTeam ? 'team' : 'agent',
        'draft',
        JSON.stringify(spec),
        now(),
      );
      s.exec('INSERT INTO budgets(run) VALUES(?)', run);
      const ev = s.event(
        'task.bound',
        { root, run, generation: 1, contract: spec.contractHash },
        {
          parent,
          key,
          definition: member.definitionId ?? childTeam?.id,
          version: spec.definitionVersion ?? 1,
          goal: spec.goal,
          control: { key: spec.key, reviewer: spec.reviewer ?? null, strategy: spec.strategy ?? null, provider: spec.provider ?? null },
        },
        [parentEvent],
      );
      if (childTeam) this.expand(run, root, spec, ev, [...stack, childTeam.id]);
      else {
        const session = this.makeSession(run, spec.provider, spec.model ?? null);
        const directory =
          spec.workspace?.binding?.directory ??
          (spec.provider === 'codex' && spec.workspaceAccess === 'task-write'
            ? group.workdir
            : undefined);
        if (directory) s.exec('UPDATE sessions SET cwd=? WHERE id=?', directory, session);
      }
    }
    acyclic(keys, deps);
    for (const [target, source] of deps)
      s.exec(
        'INSERT OR IGNORE INTO dependencies VALUES(?,?)',
        mapping.get(target)!,
        mapping.get(source)!,
      );
  }
  launch(run: string, cause?: string) {
    const s = this.store,
      r = s.need('SELECT * FROM runs WHERE id=?', run);
    requireThat(
      ['draft', 'waiting_dependency', 'waiting_trigger', 'waiting_input', 'queued'].includes(r.status),
      'STATE',
      '任务当前无法启动',
    );
    const plan=JSON.parse(r.spec);
    const before=prerequisites(s,run,plan);
    if (!before.ready) {
      s.exec("UPDATE runs SET status='waiting_dependency',reason='等待前置产物验收' WHERE id=?", run);
      return;
    }
    if (!branchAllowed(this, r)) {
      s.exec("UPDATE runs SET status='skipped',reason='条件分支未命中' WHERE id=?", run);
      s.event('branch.skipped', { root: r.root, run }, { condition: JSON.parse(r.spec).when });
      return;
    }
    const spec = JSON.parse(r.spec),
      refs = { root: r.root, run, generation: r.generation, contract: spec.contractHash };
    const conditional=before.rows.length>0 && before.rows.every(n=>{
      const condition=spec.inputRules?.[n.key]?.condition;
      return condition && condition!=='always';
    });
    if ((spec.skipWhenEmpty || conditional) && !dependencyInputs(s,run,spec).length) {
        s.exec("UPDATE message_deliveries SET state='skipped' WHERE id IN (SELECT delivery FROM outbox WHERE run=? AND state IN ('waiting','queued'))",run);
        s.exec("UPDATE outbox SET state='skipped',fence=fence+1 WHERE run=? AND state IN ('waiting','queued')",run);
        s.exec("UPDATE runs SET status='skipped',reason='本阶段没有符合条件的材料' WHERE id=?",run);
        s.event('phase.skipped',refs,{reason:'没有符合条件的材料'});
        return;
    }
    const pe = s.one('SELECT id FROM events WHERE run=? ORDER BY seq DESC LIMIT 1', run);
    const accepted = s.all(
      "SELECT a.event FROM dependencies d JOIN artifacts a ON a.run=d.needs WHERE d.run=? AND a.status='accepted'",
      run,
    );
    const event = s.event('task.started', refs, { strategy: spec.strategy ?? null }, [
      ...(pe ? [pe.id] : []),
      ...(cause ? [cause] : []),
      ...accepted.map((a) => a.event),
    ]);
    if (r.kind === 'agent') {
      s.exec("UPDATE runs SET status='queued',reason='' WHERE id=?", run);
      const wait = s.exec("UPDATE outbox SET state='queued' WHERE run=? AND state='waiting'", run);
      if (!wait.changes && !s.one("SELECT 1 FROM outbox WHERE run=? AND generation=? AND state='queued'", run, r.generation))
        this.router.send(run, spec.initialMessage || spec.goal || spec.taskTitle, 'assignment', {
          parent: event,
          call: spec.initialCall,
        });
      return;
    }
    s.exec("UPDATE runs SET status='running',reason='' WHERE id=?", run);
    const members = s.all("SELECT * FROM runs WHERE parent=? AND status<>'skipped' ORDER BY rowid", run);
    members.forEach((m, i) => {
      if ((JSON.parse(m.spec).standby || spec.strategy === 'manual' || (spec.strategy === 'coordinator' && i > 0)) &&
        !s.one('SELECT 1 FROM dependencies WHERE run=?', m.id) &&
        !s.one("SELECT 1 FROM outbox WHERE run=? AND state='waiting'", m.id))
        s.exec("UPDATE runs SET status='waiting_input',reason='等待定向派发' WHERE id=?", m.id);
      else this.launch(m.id);
    });
  }
  onTick() {
    this.process.refresh();
    const s = this.store;
    tickSchedules(this);
    drainEffects(s, this.queue.owner);
    flushMail(this.router);
    for (const pending of s.all("SELECT r.id,r.root,r.generation FROM runs r WHERE r.kind='agent' AND r.status='succeeded' AND EXISTS (SELECT 1 FROM outbox o JOIN sessions ss ON ss.id=o.session WHERE o.run=r.id AND o.generation=r.generation AND ss.active=1 AND o.state='queued') AND NOT EXISTS (SELECT 1 FROM outbox active WHERE active.run=r.id AND active.state IN ('leased','dispatching','accepted','unknown'))")) {
      s.exec("UPDATE runs SET status='queued',reason='仍有已经保存的后续消息' WHERE id=?", pending.id);
      s.event('dispatch.pending', { root: pending.root, run: pending.id, generation: pending.generation }, { reason: '已有后续消息仍待处理，未把上一份产物通过算成全部结束' });
    }
    for (const row of s.all(
      "SELECT i.*,m.body,m.event,m.kind,m.hop FROM team_inbox i JOIN messages m ON m.id=i.message WHERE i.state='queued'",
    )) {
      const team = s.need('SELECT * FROM runs WHERE id=?', row.team);
      const parents = this.queue.ancestors(team.id).slice(1);
      if (
        parents.some((a) => a.status !== 'running') ||
        ['paused', 'cancelled', 'stopping', 'failed', 'unknown'].includes(team.status)
      )
        continue;
      s.tx(() => {
        const entry = s.need('SELECT id FROM runs WHERE parent=? ORDER BY rowid LIMIT 1', team.id);
        this.router.send(entry.id, row.body, 'team_forward', {
          parent: row.event,
          hop: row.hop,
          wake: team.status === 'running',
        });
        if (['draft', 'waiting_input'].includes(team.status)) this.launch(team.id, row.event);
        s.exec("UPDATE team_inbox SET state='forwarded' WHERE message=?", row.message);
      });
    }
    for (const r of s.all("SELECT * FROM runs WHERE kind='agent' AND status='rework'")) {
      if (
        this.queue
          .ancestors(r.id)
          .slice(1)
          .some((p) => p.status !== 'running')
      )
        continue;
      const a = s.one(
        "SELECT * FROM artifacts WHERE run=? AND name='交付结果' ORDER BY version DESC LIMIT 1",
        r.id,
      );
      if (!a) continue;
      try {
        s.tx(() => {
          this.queue.reserve(r.id, 'rework', 'rework-' + a.id);
          const checks = s.all(
            'SELECT check_type,details FROM validations WHERE artifact=? AND passed=0',
            a.id,
          );
          const answerFor=s.one(`SELECT coalesce(json_extract(e.body,'$.answerFor'),d.message) AS id
            FROM model_turns t JOIN run_attempts a ON a.id=t.attempt JOIN outbox o ON o.id=a.job
            JOIN message_deliveries d ON d.id=o.delivery JOIN events e ON e.id=o.event WHERE t.id=?`,a.turn)?.id;
          this.router.send(
            r.id,
            '请依据验收和复核意见修正候选并重新提交。' +
              JSON.stringify({
                artifact: a.id,
                checks,
                reviews: s.all('SELECT reason FROM reviews WHERE artifact=? AND approved=0', a.id),
              }),
            'rework',
            { parent: a.event, answerFor },
          );
          s.exec("UPDATE runs SET status='queued',reason='等待有限返工' WHERE id=?", r.id);
        });
      } catch (err) {
        if (!String((err as Row).code).startsWith('BUDGET_')) throw err;
        s.tx(() => {
          s.exec("UPDATE runs SET status='failed',reason='已达到返工或消息预算' WHERE id=?", r.id);
          s.event('rework.exhausted', { root: r.root, run: r.id }, { artifact: a.id }, [a.event]);
        });
      }
    }
    for (const r of s.all("SELECT * FROM runs WHERE status='waiting_dependency'")) {
      const {blocked,ready}=prerequisites(s,r.id,JSON.parse(r.spec));
      if (blocked) {
        s.tx(() => {
          s.exec(
            'UPDATE runs SET status=?,reason=? WHERE id=?',
            blocked.status === 'skipped' ? 'skipped' : 'failed',
            '前置任务未交付',
            r.id,
          );
          s.event('dependency.blocked', { root: r.root, run: r.id }, { state: blocked.status });
        });
        continue;
      }
      if (
        this.queue
          .ancestors(r.id)
          .slice(1)
          .every((a) => a.status === 'running') &&
        ready
      )
        s.tx(() => this.launch(r.id));
    }
    for (const r of s.all(
      "SELECT * FROM runs WHERE kind='team' AND status IN ('running','stopping') ORDER BY rowid DESC",
    )) {
      const children = s
        .all('SELECT status,id,name,spec FROM runs WHERE parent=? ORDER BY rowid', r.id)
        .filter(c => c.status!=='skipped' && !(c.status==='waiting_input' && JSON.parse(c.spec).standby &&
          !s.one('SELECT 1 FROM outbox WHERE run=?',c.id)));
      if (r.status === 'stopping') {
        if (children.every((c) => ['cancelled', 'failed', 'succeeded', 'unknown'].includes(c.status)))
          s.tx(() => {
            const status = children.some((c) => c.status === 'unknown') ? 'unknown' : 'cancelled';
            s.exec('UPDATE runs SET status=? WHERE id=?', status, r.id);
            s.event('team.' + status, { root: r.root, run: r.id });
          });
        continue;
      }
      if (
        children.some((c) => ['failed', 'unknown', 'cancelled'].includes(c.status)) &&
        children.every((c) =>
          ['failed', 'unknown', 'cancelled', 'succeeded', 'waiting_input'].includes(c.status),
        )
      ) {
        const state = children.some((c) => c.status === 'unknown') ? 'unknown' : 'failed';
        s.tx(() => {
          s.exec(
            'UPDATE runs SET status=?,reason=? WHERE id=?',
            state,
            '必需成员尚未交付，请查看对应记录',
            r.id,
          );
          s.event('team.' + state, { root: r.root, run: r.id });
        });
        continue;
      }
      if (
        children.length &&
        children.every((c) => c.status === 'succeeded') &&
        !s.one("SELECT 1 FROM mail l JOIN runs n ON n.id=l.recipient WHERE n.parent=? AND l.state IN ('open','blocked','answered')",r.id) &&
        !s.one("WITH RECURSIVE tree(id) AS (SELECT id FROM runs WHERE id=? UNION ALL SELECT n.id FROM runs n JOIN tree t ON n.parent=t.id) SELECT o.id FROM outbox o JOIN tree t ON t.id=o.run WHERE o.state IN ('leased','dispatching','accepted','unknown') LIMIT 1", r.id) &&
        !s.one(
          "SELECT x.id FROM external_effects x JOIN runs n ON n.id=x.run WHERE n.root=? AND x.state IN ('sent','unknown','ready')",
          r.root,
        )
      )
        s.tx(() => {
          const outputs = children.map((c) =>
            s.need(
              "SELECT * FROM artifacts WHERE run=? AND name='交付结果' AND status='accepted' ORDER BY version DESC LIMIT 1",
              c.id,
            ),
          );
          const value = {
            results: outputs.map((a, i) => ({
              member: children[i].name,
              artifact: a.id,
              hash: a.hash,
              value: this.artifacts.read(a.hash),
            })),
          };
          const spec = JSON.parse(r.spec),
            refs = { root: r.root, run: r.id, generation: r.generation, contract: spec.contractHash };
          const provenance = outputs.flatMap((a) => [
            a.event,
            ...s
              .all(
                'SELECT event FROM validations WHERE artifact=? AND passed=1 UNION SELECT event FROM reviews WHERE artifact=? AND approved=1',
                a.id,
                a.id,
              )
              .map((x) => x.event),
          ]);
          const parent = s.event(
            'team.collected',
            refs,
            { children: children.map((c) => c.id) },
            provenance,
          );
          const result = this.artifacts.publish(
            refs,
            null as unknown as string,
            '交付结果',
            value,
            parent,
            true,
          );
          s.exec(
            'UPDATE runs SET status=?,reason=? WHERE id=?',
            result.ok ? 'succeeded' : 'failed',
            result.errors.join(', '),
            r.id,
          );
          if (result.status === 'accepted')
            for (const req of s.all(
              "SELECT m.* FROM team_inbox i JOIN messages m ON m.id=i.message WHERE i.team=? AND i.state='forwarded' AND m.kind='request' AND m.sender IS NOT NULL",
              r.id,
            )) {
              this.router.send(
                req.sender,
                JSON.stringify({ team: r.name, artifact: result.artifactId, hash: result.hash, value }),
                'team_result',
                { parent: result.event, replyTo: req.id, hop: req.hop + 1 },
              );
              s.exec("UPDATE team_inbox SET state='replied' WHERE message=?", req.id);
            }
        });
    }
  }

  contract(spec: Row) {
    const { contractHash: _old, ...data } = spec;
    return hash(JSON.stringify(data));
  }
  configureDraft(args: Row) {
    const s = this.store,
      root = s.need('SELECT * FROM runs WHERE id=? AND parent IS NULL', args.id);
    requireThat(
      root.status === 'draft' &&
        !s.one(
          'SELECT ss.id FROM sessions ss JOIN runs r ON r.id=ss.run WHERE r.root=? AND ss.native IS NOT NULL',
          root.id,
        ) &&
        !s.one(
          "SELECT o.id FROM outbox o JOIN runs r ON r.id=o.run WHERE r.root=? AND o.state<>'waiting'",
          root.id,
        ),
      'STATE',
      '项目与成员权限只能在草稿派发前修改',
    );
    const original = JSON.parse(root.spec),
      choice = Object.hasOwn(args, 'project') ? args.project : original.projectChoice;
    const project = choice ? this.projects.bind(choice) : undefined;
    const title = args.title === undefined ? root.name : word(args.title, '任务目标');
    const all = s.all("SELECT * FROM runs WHERE root=? AND status<>'skipped' ORDER BY rowid", root.id),
      patches = args.members ?? {};
    requireThat(
      patches &&
        typeof patches === 'object' &&
        !Array.isArray(patches) &&
        Object.keys(patches).every((k) => all.some((m) => m.id === k && m.kind === 'agent')),
      'INVALID_PROJECT',
      '成员设置包含无效成员',
    );
    return s.tx(() => {
      for (const run of all) {
        const spec = JSON.parse(run.spec);
        spec.taskTitle = title;
        if (run.kind === 'team') {
          spec.project = project;
          if (!run.parent) {
            spec.title = title;
            spec.projectChoice = choice ?? null;
            if (Object.hasOwn(args, 'project')) spec.workdir = undefined;
          }
        } else {
          const patch = patches[run.id];
          if (patch) {
            requireThat(
              Object.keys(patch).every((k) => ['workspace', 'defaults', 'rules', 'goal'].includes(k)),
              'INVALID_CALL',
              '草稿设置字段无效',
            );
            if (Object.hasOwn(patch, 'workspace')) spec.workspaceChoice = patch.workspace ?? undefined;
            if (Object.hasOwn(patch, 'goal')) {
              requireThat(typeof patch.goal === 'string' && patch.goal.length <= 4000, 'INVALID', '成员职责无效');
              spec.goal = patch.goal;
            }
            if (Object.hasOwn(patch, 'defaults')) {
              spec.callDefaults = settings(patch.defaults, spec.provider);
              spec.model = spec.callDefaults.model ?? undefined;
            }
            if (Object.hasOwn(patch, 'rules')) spec.callRules = rules(patch.rules, spec.provider);
          }
          const session = s.need('SELECT id,cwd FROM sessions WHERE run=? AND active=1', run.id);
          if (!spec.resumeFrom && !spec.forkFrom) {
            const canWrite = spec.workspaceAccess === 'task-write' || spec.workspace?.mode === 'write';
            spec.workspace = this.projects.workspace(
              spec.provider,
              spec.workspaceChoice,
              project,
              canWrite,
            );
            spec.workspaceAccess =
              spec.workspace.mode === 'write' || (!spec.workspaceChoice && canWrite && !project)
                ? 'task-write'
                : 'read-only';
            const legacy =
              !Object.hasOwn(args, 'project') && spec.workspaceAccess === 'task-write'
                ? original.workdir
                : undefined;
            s.exec(
              'UPDATE sessions SET cwd=?,model=? WHERE id=?',
              spec.workspace.binding?.directory ?? legacy ?? join(s.dir, 'sessions', session.id),
              spec.model ?? null,
              session.id,
            );
          } else requireThat(!patch?.workspace, 'STATE', '既有原生会话需要保留原工作目录');
        }
        spec.contractHash = this.contract(spec);
        s.exec(
          'UPDATE runs SET name=?,spec=? WHERE id=?',
          run.parent ? run.name : title,
          JSON.stringify(spec),
          run.id,
        );
      }
      const event = s.event(
        'task.configuration.saved',
        { root: root.id, run: root.id },
        { project: project?.id ?? null, title },
      );
      return { id: root.id, event };
    });
  }
  command(action: string, args: Row): Row {
    const s = this.store;
    if (action === 'configuration_assistant') return this.configuration.startAssistant(args);
    if (action === 'configuration_save_preview') return this.configuration.savePreview(args);
    if (action === 'change_routes') return changeRoutes(this, args);
    if(action==='canvas_position'){
      const member=s.need('SELECT root FROM runs WHERE id=?',args.id);
      requireThat(Number.isFinite(args.x)&&Number.isFinite(args.y),'INVALID','节点坐标无效');
      return {event:s.event('canvas.position',{root:member.root,run:args.id},{x:args.x,y:args.y})};
    }
    if (action === 'membership') return membership(this,args);
    if (action === 'waive_reply') return waive(s,args.id,args.message);
    if (action === 'message_many') return messageMany(this, args);
    if (action === 'account_create') return this.accounts.create(args);
    if (action === 'account_toggle') return this.accounts.toggle(args.id, args.disabled === true);
    if (action === 'native_team') return createNativeTeam(this, this.chatHistory, args);
    if (action === 'native_unbind') {
      const run = s.need("SELECT * FROM runs WHERE id=? AND kind='agent'", args.id);
      requireThat(run.generation === args.generation, 'STALE_GENERATION', '聊天绑定已经变化，请重新读取');
      requireThat(!s.one("SELECT o.id FROM outbox o JOIN runs r ON r.id=o.run WHERE r.root=? AND o.state IN ('leased','dispatching','accepted','unknown')", run.root), 'ACTIVE_TURN', '先停稳原任务并核对未知执行，再解除绑定');
      requireThat(!s.one("SELECT id FROM outbox WHERE run=? AND state IN ('queued','waiting')", run.id), 'PENDING_MESSAGES', '此聊天仍有未处理消息，请先处理或明确取消后再解除绑定');
      const session = s.need('SELECT * FROM sessions WHERE run=? AND active=1', run.id);
      requireThat(session.native || JSON.parse(run.spec).resumeFrom, 'NO_NATIVE_SESSION', '此成员还没有原生聊天绑定');
      s.exec('UPDATE sessions SET active=0 WHERE id=?', session.id);
      s.exec("UPDATE runs SET status=CASE WHEN status IN ('succeeded','failed','cancelled') THEN status ELSE 'cancelled' END,reason='原生绑定已解除，聊天与工作台历史保留' WHERE id=?", run.id);
      s.exec('DELETE FROM paused_runs WHERE run=?', run.id);
      s.event('native.binding.released', { root: run.root, run: run.id, session: session.id, generation: run.generation }, { historyPreserved: true });
      return { id: run.id };
    }
    if (action === 'process_control') return this.process.command(args);
    if (action === 'process_checkpoints') return this.process.configure(args.id, args.checkpoints);
    if (action === 'project_save') return { project: this.projects.save(args) };
    if (action === 'project_archive') return { project: this.projects.archive(args) };
    if (action === 'native_permission') return this.permissions.respond(args.id, args.optionId);
    if (action === 'configure_draft') return this.configureDraft(args);
    if (action === 'publish') {
      if (args.kind === 'team' && args.body?.defaultProject)
        this.projects.bind(args.body.defaultProject);
      return publishDefinition(s, args);
    }
    if (action === 'native_session') {
      const native = word(args.native, '原生会话编号', 160);
      requireThat(/^[a-zA-Z0-9_-]+$/.test(native), 'INVALID', '请输入执行器会话 ID');
      requireThat(
        args.fork === undefined || typeof args.fork === 'boolean',
        'INVALID',
        '会话使用方式无效',
      );
      if (!args.fork)
        requireThat(
          !s.one(
            "SELECT 1 FROM sessions ss JOIN runs r ON ss.run=r.id WHERE ss.active=1 AND ss.provider=? AND (ss.native=? OR json_extract(r.spec,'$.resumeFrom')=?)",
            args.provider,
            native,
            native,
          ),
          'SESSION_EXISTS',
          '请从现有工作台会话继续',
        );
      const goal = word(args.goal, '任务目标');
      let workspace: string | undefined;
      if (args.workspace) workspace = existingDirectory(args.workspace);
      if (args.project) {
        const selected = this.projects.bind(args.project);
        requireThat(
          !workspace || workspace === selected.directory,
          'PROJECT_WORKTREE',
          '原生会话的原目录与所选项目已不同',
        );
        workspace = selected.directory;
      }
      const created = this.create({
        title: goal,
        trigger: 'manual',
        project: args.project,
        members: [
          {
            key: 'A',
            name: '会话成员',
            provider: args.provider,
            model: args.model,
            callDefaults: args.call,
            goal,
            handoffMode: 'adapter_output',
            tools: [],
            schema: {
              type: 'object',
              properties: { summary: { type: 'string' } },
              required: ['summary'],
              additionalProperties: false,
            },
            [args.fork ? 'forkFrom' : 'resumeFrom']: native,
          },
        ],
      });
      if (workspace)
        s.exec(
          'UPDATE sessions SET cwd=? WHERE run IN (SELECT id FROM runs WHERE parent=?)',
          workspace,
          created.id,
        );
      return created;
    }
    if (action === 'steer') {
      requireThat(
        !args.call || Object.keys(args.call).length === 0,
        'ALREADY_DISPATCHED',
        '活动回合参数已冻结。请将新的调用设置随下一条消息发送',
      );
      return this.requestSteer(args.id, word(args.body, '补充消息'));
    }
    if (action === 'provider_path') return setLocation(s, args.provider, args.path);
    if (action === 'backup') return requestBackup(s);
    if (action === 'export') return exportIntent(s, args.id);
    if (action === 'reconcile_effect')
      return reconcileEffect(s, args.id, args.decision, word(args.reason, '核对说明'));
    if (
      [
        'pause',
        'resume',
        'stop',
        'replace',
        'retry',
        'branch',
        'reconcile',
        'continue_session',
      ].includes(action)
    )
      return control(this, action, args);
    if (action === 'approve') return review(s, args.id, args.hash, true, null, '用户批准此版本');
    if (action === 'return_report') return review(s,args.id,args.hash,false,null,word(args.reason,'返工原因'));
    if (action === 'share') {
      const from = s.need("SELECT * FROM runs WHERE id=? AND kind='agent'", args.from),
        to = s.need("SELECT * FROM runs WHERE id=? AND root=? AND kind='agent'", args.to, from.root);
      const cfg = JSON.parse(from.spec);
      requireThat(
        Array.isArray(args.keys) &&
          args.keys.length > 0 &&
          args.keys.every(
            (k: string) => cfg.inputKeys.includes(k) && Object.hasOwn(cfg.inputs ?? {}, k),
          ),
        'INPUT_DENIED',
        '只能选择源成员可见的输入字段',
      );
      const selected = Object.fromEntries(args.keys.map((k: string) => [k, cfg.inputs[k]]));
      const ev = s.event(
        'sharing.authorized',
        { root: from.root, run: from.id, contract: cfg.contractHash },
        { from: from.id, to: to.id, keys: args.keys },
      );
      return this.router.send(to.id, JSON.stringify(selected), 'approved_fields', {
        parent: ev,
        wake: to.status !== 'draft',
      });
    }
    if (action === 'create') return this.create(args);
    if (action === 'start') {
      this.launch(args.id);
      return { id: args.id };
    }
    if (action === 'message') {
      const r = s.need('SELECT * FROM runs WHERE id=?', args.id);
      if (r.kind === 'team') {
        const selected = s.need("SELECT * FROM runs WHERE parent=? AND status<>'skipped' ORDER BY rowid LIMIT 1", r.id);
        const ev = s.event(
          'team.inbox',
          { run: r.id, root: r.root },
          { body: word(args.body, '消息'), recipient: selected.id },
          args.cause ? [args.cause] : [],
        );
        const result = this.command('message', { ...args, id: selected.id, cause: ev });
        if (!result.copied && r.status === 'draft' && JSON.parse(r.spec).trigger === 'message') this.launch(r.id, ev);
        return result;
      }
      const result = this.router.send(r.id, word(args.body, '消息'), 'human', {
        broadcastTargets: args.broadcastTargets,
        mode:args.mode,channel:args.channel,materials:args.materials,
        wake: r.status !== 'draft',
        parent: args.cause,
        call: args.call,
        attachments: args.attachments,
      });
      const root = s.need('SELECT * FROM runs WHERE id=?', r.root);
      if (!result.copied && !args.cause && root.status === 'draft' && JSON.parse(root.spec).trigger === 'message')
        this.launch(root.id, result.event);
      return result;
    }
    throw new Fault('UNSUPPORTED', '此操作不受支持');
  }
}
