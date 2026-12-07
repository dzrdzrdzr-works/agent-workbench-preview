import { MemberWorkspace, ProjectSelector, projectDirectoryFor, memberDirectory } from './Projects.tsx';
import type { ProjectChoice, WorkspaceChoice } from '../../../packages/contracts/projects.ts';
import { MemberCalls, CallEditor } from './CallEditor.tsx';
import {
  guidedId,
  memberProfile,
  skillName,
  stages,
  type Stage,
  type CallSettings,
  type CallProfile,
} from '../../../packages/contracts/calls.ts';
import { tr } from './locale.ts';
import React, { useState, useEffect, useRef } from 'react';
import { ToolMark } from './Interface.tsx';
import { Plus, Trash2, ArrowRight, Check, Eye } from 'lucide-react';
import { api, executors, strategies, triggers, type RecordData as R } from './api.ts';
import { PhaseEditor, syncPhases } from './PhaseEditor.tsx';
import { deliveryModes, conditions, type LinkRule, type Phase } from '../../../packages/contracts/communication.ts';
import { FreeTeam, newMember, removeMember } from './FreeTeam.tsx';
import { RoutingBoard, ToolShelf } from './RoutingBoard.tsx';
import { PlanEditor } from './PlanEditor.tsx';
import { CheckpointPicker } from './ProcessConsole.tsx';
import type { CheckpointKind } from '../../../packages/contracts/process.ts';
export type Act = (action: string, data: R) => Promise<any>;
export { Modal } from './Dialog.tsx';
export const options = (values: Record<string, string>) =>
  Object.entries(values).map(([k, v]) => (
    <option key={k} value={k}>
      {tr(v)}
    </option>
  ));
const firstMember = () =>
  ({
    key: 'A',
    name: '执行成员',
    provider: 'codex',
    goal: '',
    targets: [],
    inputKeys: [],
    needs: [],
  }) as R;
const split = (s: string) =>
  s
    .split(/[,，]/)
    .map((i) => i.trim())
    .filter(Boolean);
function Policies({ value, set, validators = [] }: { value: R; set: (x: R) => void; validators?: R[] }) {
  const tools = [
    'send_message',
    'request_work',
    'reply',
    'publish_artifact',
    'submit_task',
    'report_progress',
  ].map((x) => 'workbench_' + x);
  return (
    <details>
      <summary>{tr('行为、共享与验收')}</summary>
      <div className="grid pad">
        <label>
          {tr('可发送的信息类型')}
          <select
            multiple
            value={value.messageTypes ?? ['message', 'request', 'reply']}
            onChange={(e) => set({ messageTypes: [...e.target.selectedOptions].map((o) => o.value) })}
          >
            {options({ message: '普通消息', request: '工作请求', reply: '请求回复' })}
          </select>
        </label>
        <label>
          {tr('可用工具 · 系统强制')}
          <select
            multiple
            value={value.tools ?? tools}
            onChange={(e) => set({ tools: [...e.target.selectedOptions].map((o) => o.value) })}
          >
            {tools.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          {tr('允许的输入字段 · 系统强制')}
          <input
            defaultValue={(value.inputKeys ?? []).join(',')}
            onBlur={(e) => set({ inputKeys: split(e.target.value) })}
            placeholder={tr('用逗号分隔')}
          />
        </label>
        <label>
          {tr('输出 JSON Schema · 系统强制')}
          <textarea
            defaultValue={JSON.stringify(
              value.schema ?? {
                type: 'object',
                properties: { summary: { type: 'string', minLength: 1 } },
                required: ['summary'],
              },
            )}
            onBlur={(e) => {
              try {
                set({ schema: JSON.parse(e.target.value), schemaError: '' });
              } catch {
                set({ schemaError: '输出 schema 不是有效 JSON' });
              }
            }}
          />
        </label>
        {value.schemaError && <small>{value.schemaError}</small>}
        <label>
          {tr('交付验收')}
          <select
            value={value.approval ? 'human' : 'auto'}
            onChange={(e) => set({ approval: e.target.value === 'human' })}
          >
            <option value="auto">{tr('结构校验通过')}</option>
            <option value="human">{tr('结构校验 + 人工批准')}</option>
          </select>
        </label>
        <label>
          {tr('独立复核成员标识')}
          <input
            defaultValue={value.reviewer ?? ''}
            onBlur={(e) => set({ reviewer: e.target.value.trim() })}
          />
        </label>
        <label>
          {tr('可信检查程序')}
          <select value={value.validator ?? ''} onChange={(e) => set({ validator: e.target.value })}>
            <option value="">{tr('只检查结构与附件')}</option>
            <option value="sum-module-v1">{tr('受保护的求和模块基线')}</option>
            {validators.map((v) => (
              <option key={v.name} value={'local:' + v.name}>
                {v.name} · v{v.version}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr('文件系统范围')}
          <select
            value={value.hard?.includes('filesystemScope') ? 'hard' : 'guidance'}
            onChange={(e) => set({ hard: e.target.value === 'hard' ? ['filesystemScope'] : [] })}
          >
            <option value="guidance">{tr('工作目录隔离 · 指导')}</option>
            <option value="hard">{tr('要求硬隔离 · 未验证时拒绝启动')}</option>
          </select>
        </label>
      </div>
    </details>
  );
}
export function TeamForm({
  state,
  initial,
  act,
  done,
}: {
  state: R;
  initial?: R;
  act: Act;
  done: () => void;
}) {
  const [name, setName] = useState(initial?.body.name ?? ''),
    [members, setMembers] = useState<R[]>(initial?.body.members?.length ? initial.body.members : [firstMember()]);
  const [strategy, setStrategy] = useState(initial?.body.strategy ?? 'parallel'),
    [trigger, setTrigger] = useState(initial?.body.trigger ?? 'manual');
  const [budget, setBudget] = useState<R>(
    initial?.body.limits ?? { slots: 4, turns: 30, hops: 6, rework: 2 },
  );
  const [defaultProject, setDefaultProject] = useState<ProjectChoice | null>(
    initial?.body.defaultProject ?? null,
  );
  const [active, select] = useState(0);
  const [templatePhases,setTemplatePhases]=useState<Phase[]|undefined>(initial?.body.phases);
  const change = (i: number, v: R) =>
    setMembers(ms => ms.map((m, j) => {
      const merged = j === i ? { ...m, ...v } : m;
      if (v.key === undefined || v.key === ms[i].key) return merged;
      const rename = (k: string) => k === ms[i].key ? v.key : k;
      const remap=(rules:R|undefined)=>rules && Object.fromEntries(Object.entries(rules).map(([k,r])=>[rename(k),r]));
      return { ...merged, targets: merged.targets?.map(rename), needs: merged.needs?.map(rename),
        links:remap(merged.links),inputRules:remap(merged.inputRules),
        reviewer: rename(merged.reviewer), when: merged.when && { ...merged.when, member: rename(merged.when.member) } };
    }));
  const add = (provider: string) => { select(members.length); setMembers([...members, newMember(members, provider)]); };
  const defs: R[] = state.definitions;
  return (
    <form
      className="form team-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (members.some((m) => m.schemaError)) return;
        const result = await act('publish', {
          kind: 'team',
          id: initial?.id,
          version: initial?.version,
          body: { ...initial?.body, name, members, strategy, trigger, limits: budget, defaultProject, phases:templatePhases,
            analysisLead:templatePhases ? members[0].key : undefined },
        });
        if (result) done();
      }}
    >
      <label data-landmark="团队设置" tabIndex={-1}>
        {tr('团队名称')}
        <input
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={tr('例如，方案核对组')}
        />
      </label>
      <div className="twocol">
        <label>
          {tr('何时启动')}
          <select value={trigger} onChange={(e) => setTrigger(e.target.value)}>
            {options(triggers)}
          </select>
        </label>
        <label>
          {tr('启动后怎样协作')}
          <select value={strategy} onChange={(e) => setStrategy(e.target.value)}>
            {options(strategies)}
          </select>
        </label>
      </div>
      <ProjectSelector
        projects={state.projects}
        value={defaultProject}
        set={setDefaultProject}
        act={act}
        label="团队默认项目"
      />
      <ToolShelf add={add} disabled={members.length >= 32} />
      {templatePhases && <PhaseEditor members={members} lead={members[0].key} phases={templatePhases} set={setTemplatePhases}/>}
      <RoutingBoard removeNode={members.length>1?i=>{setMembers(removeMember(members,i));select(0);}:undefined} independent={!!templatePhases} members={members} update={setMembers} selected={active} select={select} handoffs="edit"
        picker={!members[active].teamId && <CallEditor quick key={active + members[active].provider} provider={members[active].provider}
          value={memberProfile(members[active]).defaults}
          workspace={memberDirectory(state.projects, members[active].workspaceChoice, defaultProject, members[active].workspaceAccess === 'task-write')}
          set={defaults => change(active, { model: defaults.model ?? undefined, callDefaults: defaults })} />} />
      {members.map((m, i) => i !== active ? null : (
        <div className="panel pad grid" data-landmark="成员设置" tabIndex={-1} key={i}>
          <div className="actions push">
            <h3>
              {tr('成员')}
              {m.key}
            </h3>
            <button
              type="button"
              aria-label={'移除 ' + m.key}
              disabled={members.length === 1}
              data-disabled-reason={tr('团队至少保留一名成员。')}
              onClick={() => { setMembers(removeMember(members, i)); select(Math.max(0, i - 1)); }}
            >
              <Trash2 size={14} />
            </button>
          </div>
          <div className="twocol">
            <label>
              {tr('成员标识')}
              <input required value={m.key} onChange={(e) => change(i, { key: e.target.value })} />
            </label>
            <label>
              {tr('显示名称')}
              <input required value={m.name} onChange={(e) => change(i, { name: e.target.value })} />
            </label>
          </div>
          <label>
            {tr('执行器或子团队')}
            <select
              value={m.teamId ? 'team:' + m.teamId : m.provider}
              onChange={(e) =>
                change(
                  i,
                  e.target.value.startsWith('team:')
                    ? { teamId: e.target.value.slice(5) }
                    : {
                        provider: e.target.value,
                        teamId: undefined,
                        model: undefined,
                        callDefaults: undefined,
                        callRules: undefined,
                        workspaceAccess: undefined,
                        workspaceChoice: undefined,
                      },
                )
              }
            >
              {options(executors)}
              {defs
                .filter((d) => d.kind === 'team' && d.id !== initial?.id)
                .map((d) => (
                  <option key={d.id} value={'team:' + d.id}>
                    {tr('子团队 ·')}
                    {d.body.name}
                  </option>
                ))}
            </select>
          </label>
          {!m.teamId && (
            <>
              <div className="twocol">
                <label>
                  {tr('绑定职责')}
                  <select
                    value={m.responsibilityId ?? ''}
                    onChange={(e) => {
                      const role = defs.find((d) => d.id === e.target.value);
                      change(i, { ...(role?.body ?? {}), name: m.name, responsibilityId: role?.id });
                    }}
                  >
                    <option value="">{tr('本次配置')}</option>
                    {defs
                      .filter((d) => d.kind === 'responsibility')
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.body.name} · v{d.version}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
              {m.provider === 'codex' && (
                <label>
                  {tr('Codex 工作目录权限')}
                  <select
                    value={m.workspaceAccess ?? 'read-only'}
                    onChange={(e) => change(i, { workspaceAccess: e.target.value })}
                  >
                    <option value="read-only">{tr('只读')}</option>
                    <option value="task-write">{tr('可在任务目录内改动并检查')}</option>
                  </select>
                </label>
              )}
              <details>
                <summary>{tr('模型、档位与调用设置')}</summary>
                <MemberWorkspace
                  provider={m.provider}
                  projects={state.projects}
                  taskProject={defaultProject}
                  act={act}
                  legacyWrite={m.workspaceAccess === 'task-write'}
                  value={m.workspaceChoice}
                  set={(workspaceChoice) => change(i, { workspaceChoice })}
                />
                <MemberCalls
                  member={m}
                  profile={memberProfile(m)}
                  workspace={memberDirectory(
                    state.projects,
                    m.workspaceChoice,
                    defaultProject,
                    m.workspaceAccess === 'task-write',
                  )}
                  onChange={(p) =>
                    change(i, {
                      model: p.defaults.model ?? undefined,
                      callDefaults: p.defaults,
                      callRules: p.rules,
                    })
                  }
                />
              </details>
              <label>
                {tr('成员任务与工作职责 · 指导')}
                <textarea value={m.goal ?? ''} onChange={(e) => change(i, { goal: e.target.value })} />
              </label>
            </>
          )}
          <div className="twocol">
            <label>
              {tr('前置任务')}
              <select
                multiple
                value={m.needs ?? []}
                onChange={(e) => change(i, { needs: [...e.target.selectedOptions].map((o) => o.value) })}
              >
                {members
                  .filter((_, j) => i !== j)
                  .map((x, j) => (
                    <option key={j} value={x.key}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <Policies value={m} set={(v) => change(i, v)} validators={state.validators} />
          <details>
            <summary>{tr('规则分支')}</summary>
            <div className="grid pad">
              <label>
                {tr('条件来源成员')}
                <select
                  value={m.when?.member ?? ''}
                  onChange={(e) =>
                    change(i, {
                      when: e.target.value
                        ? { member: e.target.value, field: 'ready', equals: true }
                        : undefined,
                    })
                  }
                >
                  <option value="">{tr('总是执行')}</option>
                  {members
                    .filter((_, j) => j !== i)
                    .map((x) => (
                      <option key={x.key} value={x.key}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </label>
              {m.when && (
                <div className="twocol">
                  <label>
                    {tr('产物字段')}
                    <input
                      required
                      value={m.when.field}
                      onChange={(e) => change(i, { when: { ...m.when, field: e.target.value } })}
                    />
                  </label>
                  <label>
                    {tr('等于')}
                    <input
                      defaultValue={JSON.stringify(m.when.equals)}
                      onBlur={(e) => {
                        let v;
                        try {
                          v = JSON.parse(e.target.value);
                        } catch {
                          v = e.target.value;
                        }
                        change(i, { when: { ...m.when, equals: v } });
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          </details>
        </div>
      ))}
      <button type="button" disabled={members.length >= 32} data-disabled-reason={tr('已达到本任务的成员数量上限。')} onClick={() => add('codex')}>
        <Plus size={14} />
        {tr('添加成员')}
      </button>
      <details>
        <summary>{tr('编辑依赖图')}</summary>
        <small>{tr('连接成员以添加依赖，双击依赖线可移除。')}</small>
        <PlanEditor members={members} update={setMembers} />
      </details>
      <details>
        <summary data-landmark="团队预算">{tr('团队预算 · 系统强制')}</summary>
        <div className="twocol pad">
          {Object.entries({
            slots: '同时活动成员',
            turns: '总回合',
            hops: '消息链跳数',
            rework: '返工次数',
          }).map(([k, n]) => (
            <label key={k}>
              {tr(n)}
              <input
                type="number"
                min={k === 'rework' ? 0 : 1}
                value={budget[k]}
                onChange={(e) => setBudget({ ...budget, [k]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
      </details>
      <button className="primary" type="submit">
        {tr('保存团队版本')}
      </button>
    </form>
  );
}
export function RoleForm({
  initial,
  act,
  done,
  validators,
}: {
  initial?: R;
  act: Act;
  done: () => void;
  validators: R[];
}) {
  const [form, set] = useState<R>(initial?.body ?? { name: '', goal: '' });
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          !form.schemaError &&
          (await act('publish', {
            kind: 'responsibility',
            id: initial?.id,
            version: initial?.version,
            body: form,
          }))
        )
          done();
      }}
    >
      <label>
        {tr('职责名称')}
        <input
          autoFocus
          required
          value={form.name}
          onChange={(e) => set({ ...form, name: e.target.value })}
        />
      </label>
      <label>
        {tr('关注的问题与完成条件')}
        <textarea required value={form.goal} onChange={(e) => set({ ...form, goal: e.target.value })} />
      </label>
      <Policies value={form} set={(v) => set({ ...form, ...v })} validators={validators} />
      <button className="primary">{tr('保存职责版本')}</button>
    </form>
  );
}
export function TaskForm({
  state,
  act,
  done,
  preset,
  initialTeamId,
  initialProjectId,
  initialTitle,board,
  mode,
}: {
  state: R;
  act: Act;
  done: (id: string) => void;
  preset?: R;
  initialTeamId?: string;
  initialProjectId?: string;
  initialTitle?: string;board?:R;
  mode?: string;
}) {
  const teams: R[] = state.definitions.filter((d: R) => d.kind === 'team');
  const first = teams.find((t) => t.id === initialTeamId) ?? teams.find((t) => t.id !== guidedId);
  const [memberCalls, setMemberCalls] = useState<
    Record<string, CallProfile & { workspace?: WorkspaceChoice }>
  >({});
  const initialProject = state.projects.find((p: R) => p.id === initialProjectId && !p.archived);
  const [project, setProject] = useState<ProjectChoice | null>(
    board ? board.project : initialProject
      ? { projectId: initialProject.id, revision: initialProject.revision }
      : (first?.body.defaultProject ?? null),
  );
  const [singleWorkspace, setSingleWorkspace] = useState<WorkspaceChoice | undefined>(undefined);
  const [title, setTitle] = useState(preset?.title ?? initialTitle ?? ''),
    [team, setTeam] = useState(first?.id ?? ''),
    [strategy, setStrategy] = useState(preset?.strategy ?? first?.body.strategy ?? 'parallel'),
    [trigger, setTrigger] = useState(mode ? 'manual' : (preset?.trigger ?? first?.body.trigger ?? 'manual')),
    [provider, setProvider] = useState('codex'),
    [singleCall, setSingleCall] = useState<CallSettings>({}),
    [inputs, setInputs] = useState('{}'),
    [preview, setPreview] = useState<R | null>(null),
    [error, setError] = useState('');
  const [free, setFree] = useState(mode === 'free' || mode === 'analysis');
  const [phases,setPhases]=useState<Phase[]|undefined>();
  const [caps,setCaps]=useState<R>({});
  const [freeStrategy, setFreeStrategy] = useState(board?.strategy ?? 'dependency');
  const [entry, setEntry] = useState(board?.members[0]?.key ?? 'A');
  const [templateName, setTemplateName] = useState('');
  const [savedName, setSavedName] = useState('');
  const [analysis, setAnalysis] = useState(mode === 'analysis');
  const [lead, setLead] = useState(board?.members[0]?.key ?? 'A');
  const [roster, setRoster] = useState<R[]>(() => {if(board)return board.members;
    const a = newMember([], 'codex');
    return [a, newMember([a], 'google')];
  });
  const reviewRef=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(preview || error)reviewRef.current?.scrollIntoView({block:'start'});},[preview,error]);
  const [afterRun, setAfterRun] = useState('');
  const [checkpoints, setCheckpoints] = useState<CheckpointKind[]>(preset?.checkpoints ?? []);
  const [date, setDate] = useState(''),
    [period, setPeriod] = useState(0);
  const bound = teams.find((t) => t.id === team);
  const firstKey = roster.some(m => m.key === entry) ? entry : roster[0].key;
  const ordered = [roster.find(m => m.key === firstKey)!, ...roster.filter(m => m.key !== firstKey)];
  const editable: R[] = free ? [] : (preset?.members ?? bound?.body.members ?? []).filter(
    (m: R) => !m.teamId && !m.embedded,
  );
  function updateWorkspace(m: R, workspace: WorkspaceChoice | undefined) {
    setPreview(null);
    setMemberCalls((prev) => ({
      ...prev,
      [m.key]: { ...(prev[m.key] ?? memberProfile(m)), workspace: workspace ?? m.workspaceChoice },
    }));
  }
  function draft() {
    if (free && roster.some(m => !m.name.trim())) throw Error(tr('请为每个成员填写显示名称'));
    if (free && !analysis && freeStrategy === 'coordinator' && ordered[0].needs.length)
      throw Error(tr('先启动的成员不能等待其他人的交付，请调整入口或自动转交连线。'));
    return {
      ...(preset ?? {}),
      title,
      afterRun,
      teamId: preset || free ? undefined : team || undefined,
      teamVersion: preset || free ? undefined : bound?.version,
      memberCalls: free ? {} : memberCalls,
      project,
      analysisLead: free && analysis ? lead : undefined,
      phases: free && analysis ? phases : undefined,
      limits: free ? caps : preset?.limits,
      strategy: free ? (analysis ? 'dependency' : freeStrategy) : strategy,
      trigger,
      checkpoints,
      inputs: JSON.parse(inputs),
      due: date ? new Date(date).getTime() : undefined,
      periodMs: period * 60000,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      members: free ? ordered.map(m => ({ ...m, goal: m.goal.trim() || title,
        workspaceChoice: m.workspaceChoice ?? (project ? { mode: m.provider === 'codex' ? 'read' : 'native' } : undefined),
      })) : preset?.members ??
        (team
          ? undefined
          : [
              {
                ...firstMember(),
                goal: title,
                provider,
                model: singleCall.model ?? undefined,
                callDefaults: singleCall,
                workspaceChoice:
                  singleWorkspace ??
                  (project ? { mode: provider === 'codex' ? 'read' : 'native' } : undefined),
              },
            ]),
    };
  }
  return (
    <form
      className="form task-form"
      onChange={() => setPreview(null)}
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          setError('');
          const data = draft();
          if (!preview) {
            setPreview(
              await api('preview', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(data),
              }),
            );
            return;
          }
          const r = await act('create', {
            ...data,
            teamVersion: preview.teamVersion ?? data.teamVersion,
          });
          if (r) done(r.id);
        } catch (err) {
          setError(String(err));
        }
      }}
    >
      <section className="setup-block" data-landmark="项目与目标" tabIndex={-1}>
      <h3 className="task-step"><span>1</span>{tr('选择工作项目')}</h3>
      {preset?.topicOf && <p className="notice">{tr('独立话题将创建新任务和新会话，只沿用所选成员、模型和成员间的消息规则。不会复制旧对话或交付。请填写新问题。')}</p>}
      <p className="field-help">{tr('代码任务选择本机项目；暂不选项目时使用独立任务目录。')}</p>
      <ProjectSelector
        projects={state.projects}
        value={project}
        set={(p) => { setProject(p); setPreview(null); }}
        act={act}
      />
      <h3 className="task-step"><span>2</span>{tr('说明要交付什么')}</h3>
      <label>
        {tr('任务目标')}
        <textarea
          autoFocus
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          rows={2}
          placeholder={tr('例如：修复项目中的一个报错，并给出实际测试结果')}
        />
      </label>
      </section>
      <section className="setup-block" data-landmark="协作方式" tabIndex={-1}>
      <h3 className="task-step"><span>3</span>{tr('选择执行成员或团队')}</h3>
      {!preset && <div className="route-modes">
        <button type="button" aria-pressed={free} onClick={() => { if (!free) setTrigger('manual'); setFree(true); setPreview(null); }}>{tr('自由组队')}</button>
        <button type="button" aria-pressed={!free} onClick={() => { setFree(false); setPreview(null); }}>{tr('单成员或团队模板')}</button>
      </div>}
      {free && <FreeTeam phases={phases} state={state} act={act} project={project} members={roster}
        phaseEditor={analysis && <PhaseEditor members={roster} lead={lead} phases={phases} set={v=>{setPhases(v);setPreview(null);}}/>}
        update={rows => { setRoster(rows); if(phases)setPhases(syncPhases(phases,rows.map(m=>m.key))); setPreview(null); }} analysis={analysis}
        setAnalysis={on => { setAnalysis(on); setPreview(null); }} lead={lead} setLead={key => { setLead(key); setPreview(null); }} />}
      {free && !analysis && <>
        <label>{tr('谁先开始')}<select value={freeStrategy} onChange={e => setFreeStrategy(e.target.value)}>
          <option value="dependency">{tr('所有没有前置任务的成员')}</option>
          <option value="coordinator">{tr('先启动团队入口')} · {ordered[0].name}</option>
          <option value="manual">{tr('等我发消息给指定成员')}</option>
        </select></label>
        <label>{tr('团队入口')}<select value={firstKey} onChange={e => { setEntry(e.target.value); setPreview(null); }}>
          {roster.map(m => <option key={m.key} value={m.key}>{m.name}</option>)}
        </select></label>
      </>}
      {free && <details><summary>{tr('讨论预算')}</summary><div className="twocol">
        {Object.entries({turns:'模型回合上限',messages:'团队消息上限',hops:'连续转发跳数',slots:'同时活动成员'}).map(([key,label])=>
          <label key={key}>{tr(label)}<input type="number" min={1} max={10000} placeholder={tr('使用默认预算')} value={caps[key] ?? ''}
            onChange={e=>{setCaps({...caps,[key]:e.target.value?Number(e.target.value):undefined});setPreview(null);}}/></label>)}
      </div></details>}
      {free && (!analysis || phases) && <>
        <details><summary>{tr('另存为可复用团队')}</summary>
          <label>{tr('模板名称')}<input value={templateName} onChange={e => setTemplateName(e.target.value)} /></label>
          <button type="button" disabled={!templateName.trim()} data-disabled-reason={tr('请先填写团队名称。')} onClick={async () => {
            const saved = await act('publish', { kind: 'team', body: { name: templateName, strategy: analysis?'dependency':freeStrategy,
              phases:analysis?phases:undefined,analysisLead:analysis?lead:undefined,limits:caps,
              trigger: 'manual', defaultProject: project, members: ordered.map(m => ({ ...m, goal: m.goal.trim() || undefined,
                workspaceChoice: m.workspaceChoice ?? (project ? { mode: m.provider === 'codex' ? 'read' : 'native' } : undefined) })) } });
            if (saved) { setSavedName(templateName); setTemplateName(''); }
          }}>{tr('保存团队模板')}</button>
          {savedName && <p role="status">{tr('已保存')} · {savedName}</p>}
        </details>
      </>}
      {!preset && !free && (
        <label>
          {tr('执行团队')}
          <select
            value={team}
            onChange={(e) => {
              setTeam(e.target.value);
              setMemberCalls({});
              if (!initialProjectId && !project)
                setProject(teams.find((t) => t.id === e.target.value)?.body.defaultProject ?? null);
              const b = teams.find((t) => t.id === e.target.value)?.body;
              if (b) {
                setStrategy(b.strategy);
                setTrigger(b.trigger);
              }
            }}
          >
            <option value="">{tr('单成员任务')}</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.body.name} · v{t.version}
              </option>
            ))}
          </select>
        </label>
      )}
      {!free && !preset && team !== guidedId && (
        <button className="preset-choice" type="button" onClick={() => {
          const guided = teams.find((t) => t.id === guidedId);
          if (!guided) return;
          setTeam(guidedId);
          setMemberCalls({});
          setStrategy(guided.body.strategy);
          setTrigger(guided.body.trigger);
          setPreview(null);
        }}>{tr('使用 Gemini 指导 Codex')}</button>
      )}
      {!free && !team && !preset && (
        <>
          <label>
            {tr('执行器')}
            <select
              aria-label={tr('执行器')}
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value);
                setSingleCall({});
                setSingleWorkspace(undefined);
              }}
            >
              {options(executors)}
            </select>
          </label>
          <MemberWorkspace
            key={'workspace-' + provider}
            provider={provider}
            projects={state.projects}
            taskProject={project}
            act={act}
            value={
              singleWorkspace ??
              (project ? { mode: provider === 'codex' ? 'read' : 'native' } : undefined)
            }
            set={(x) => {
              setSingleWorkspace(x ?? { mode: 'isolated' });
              setPreview(null);
            }}
          />
          <CallEditor
            key={provider}
            provider={provider}
            value={singleCall}
            set={(config) => {
              setSingleCall(config);
              setPreview(null);
            }}
            workspace={
              singleWorkspace?.mode === 'isolated'
                ? undefined
                : projectDirectoryFor(state.projects, singleWorkspace?.project ?? project)
            }
          />
        </>
      )}
      {!free && team === guidedId && (
        <p className="preset-flow">
          {tr('Gemini 拆解并派单 → Codex 执行 → Gemini 验收；未通过时返工，最多一轮。')}
        </p>
      )}
      {editable.map((m) => {
        const profile = memberCalls[m.key] ?? memberProfile(m);
        return (
          <details key={team + m.key} className="call-member">
            <summary>
              {m.name} · {tr('调用设置')}
            </summary>
            <MemberWorkspace
              key={m.provider}
              provider={m.provider}
              value={profile.workspace ?? m.workspaceChoice}
              set={(x) => updateWorkspace(m, x)}
              projects={state.projects}
              taskProject={project}
              legacyWrite={m.workspaceAccess === 'task-write'}
              act={act}
            />
            <MemberCalls
              member={m}
              workspace={memberDirectory(
                state.projects,
                profile.workspace ?? m.workspaceChoice,
                project,
                m.workspaceAccess === 'task-write',
              )}
              profile={profile}
              onChange={(p) => {
                setPreview(null);
                setMemberCalls((prev) => ({
                  ...prev,
                  [m.key]: { ...p, workspace: prev[m.key]?.workspace },
                }));
              }}
            />
          </details>
        );
      })}
      </section>
      <section className="setup-block" data-landmark="启动与检查" tabIndex={-1}>
      <section className="task-checkpoints panel pad" aria-label={tr('执行检查点')}>
        <h3>{tr('在哪些步骤等你确认')}</h3>
        <p>{tr('勾选后，工作台会在这些位置等待放行。未勾选时按原有规则自动执行。')}</p>
        <CheckpointPicker value={checkpoints} onChange={value => { setCheckpoints(value); setPreview(null); }} />
      </section>
      <details className="task-advanced">
        <summary>{tr('启动规则与高级输入（可选）')}</summary>
        <div className="grid">
          <div className="twocol">
            <label>
              {tr('何时启动')}
              <select value={trigger} onChange={(e) => setTrigger(e.target.value)}>
                {options(triggers)}
              </select>
            </label>
            {!free && <label>
              {tr('启动后怎样协作')}
              <select value={strategy} onChange={(e) => setStrategy(e.target.value)}>
                {options(strategies)}
              </select>
            </label>}
          </div>
          {trigger === 'dependency' && (
            <label>
              {tr('前置团队任务')}
              <select required value={afterRun} onChange={(e) => setAfterRun(e.target.value)}>
                <option value="">{tr('选择前置任务')}</option>
                {state.runs
                  .filter((r: R) => !r.parent)
                  .map((r: R) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {trigger === 'time' && (
            <div className="twocol">
              <label>
                {tr('首次触发 ·')}
                {Intl.DateTimeFormat().resolvedOptions().timeZone}
                <input
                  required
                  type="datetime-local"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <label>
                {tr('重复间隔（分钟，0 为单次）')}
                <input min="0" type="number" value={period} onChange={(e) => setPeriod(+e.target.value)} />
              </label>
            </div>
          )}
          <details>
            <summary>{tr('指定输入字段')}</summary>
            <label>
              {tr('任务数据 JSON')}
              <textarea value={inputs} onChange={(e) => setInputs(e.target.value)} />
            </label>
          </details>
        </div>
      </details>
      </section>
      <section className="setup-block review-block">
      <h3 ref={reviewRef} data-landmark="预览" tabIndex={-1} className="task-step"><span>4</span>{tr('预览后创建任务')}</h3>
      <p className="field-help">{tr(trigger === 'manual'
        ? '先预览成员、目录和预算。创建后保存为草稿，返回工作台点击“启动”才会调用模型。'
        : '先预览成员、目录和预算。创建后按选定触发条件运行，请确认启动规则。')}</p>
      {error && <p className="notice">{error}</p>}
      {preview && (
        <div className="panel pad grid launch-preview">
          <h3>{tr('启动预览')}</h3>
          {preview.nodes.map((n: R, i: number) => (
            <div key={i} className="preview-entry">
              <ToolMark provider={n.provider}/>
              <div><b>{n.name}</b>
              {n.muted && <small>{tr('已禁言')}</small>}
              {!!n.targets?.length && <small>{n.broadcast ? tr('可广播') : tr('可发给')} → {n.targets.map((key:string)=>{
                const rule:LinkRule=n.links?.[key] ?? {};
                return key+'（'+tr(deliveryModes[rule.mode ?? 'direct'])+(rule.fields?' · '+rule.fields.join('/'):'')+'）';
              }).join('、')}</small>}
              {!!n.needs?.length && <small>{tr('等待交付')} · {n.needs.join('、')}</small>}
              {Object.entries(n.inputRules ?? {}).map(([key,value])=>{
                const rule=value as LinkRule;
                return <small key={key}>{key} → {tr(conditions[rule.condition ?? 'always'])} · {rule.fields?.join('/') ?? tr('完整交付')}</small>;
              })}
              <small>
                {tr(n.reason)} · {n.model ?? executors[n.provider] ?? '团队'}
                {n.workspace?.binding && (
                  <span className="stage-preview path-text">
                    {n.workspace.binding.directory} ·{' '}
                    {tr(
                      n.workspace.mode === 'native'
                        ? '执行器原生权限'
                        : n.workspace.mode === 'write'
                          ? 'Codex 工作区写入'
                          : '只读',
                    )}
                  </span>
                )}
                {n.defaults?.effort ? ' · ' + n.defaults.effort : ''}
                {Object.entries(n.stages ?? {}).map(([k, v]) => (
                  <span className="stage-preview" key={k}>
                    {tr(stages[k as Stage])} · {(v as CallSettings).model ?? n.model ?? tr('执行器默认')}{' '}
                    · {(v as CallSettings).effort ?? n.defaults?.effort ?? tr('执行器默认')} ·{' '}
                    {skillName(
                      (v as CallSettings).skill === undefined
                        ? n.defaults?.skill
                        : (v as CallSettings).skill,
                    )}
                  </span>
                ))}
              </small></div>
            </div>
          ))}
          <small>
            {tr('并发')}
            {preview.limits.slots}
            {tr('· 回合上限')}
            {preview.limits.turns}
            {tr('· 全部必需产物验收后交付')}
          </small>
        </div>
      )}
      </section>
      <footer className="setup-footer">
        <div><strong>{free ? tr(analysis?'独立交叉分析':'自由组队') : preset?.topicOf?tr('独立话题'):bound?.body.name ?? tr('单成员任务')}</strong>
          <small>{preview?preview.nodes.length+' '+tr('个执行节点')+' · ':''}{tr(triggers[trigger] ?? trigger)}</small></div>
        <button className="primary">{preview?<Check size={16}/>:<Eye size={16}/>}{preview ? tr('创建任务') : tr('预览启动计划')}<ArrowRight size={16}/></button>
      </footer>
    </form>
  );
}
