import React, { useState } from 'react';
import { api, executors, type RecordData as R } from './api.ts';
import type { Act } from './Forms.tsx';
import { tr } from './locale.ts';
import { help } from './ControlHints.tsx';
import { ProjectSelector, projectDirectoryFor } from './Projects.tsx';
import { useExecutor, ExecutorOptions } from './ExecutorOptions.tsx';
import { CallEditor } from './CallEditor.tsx';
import type { CallSettings } from '../../../packages/contracts/calls.ts';
import type { Project, ProjectChoice } from '../../../packages/contracts/projects.ts';

export function NativeSession({
  act,
  done,
  projects,
}: {
  act: Act;
  done: (id: string) => void;
  projects: Project[];
}) {
  const [provider, set] = useState('codex'),
    [native, select] = useState(''),
    [workspace, setWorkspace] = useState(''),
    [call, setCall] = useState<CallSettings>({});
  const [project, setProject] = useState<ProjectChoice | null>(null),
    [records, list] = useState<R[]>([]),
    [goal, input] = useState(''),
    [operation, choose] = useState('resume'),
    [error, fail] = useState(''),
    [busy, loading] = useState(false);
  const query = useExecutor(provider),
    features = query.data?.evidence?.features ?? [];
  const offered = (key: string) =>
    features.some((f: R) => f.id === key && ['ready', 'declared'].includes(f.state));
  const capabilityReason = (key: string) => query.isFetching ? '正在读取可用状态…' :
    features.find((f: R) => f.id === key)?.state === 'missing' ? '当前执行器未提供这一原生会话能力。' :
      '这一原生会话能力还未核验，请先检测执行器。';
  const fullPath = workspace || projectDirectoryFor(projects, project);
  const reset = () => {
    list([]);
    select('');
    setWorkspace('');
    fail('');
  };
  async function sessions() {
    loading(true);
    fail('');
    try {
      const found = await api('native-sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider, project }),
      });
      list(found);
      if (!found.length) fail(tr('没有符合条件的原生会话'));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      loading(false);
    }
  }
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await act('native_session', {
          provider,
          native,
          workspace,
          project,
          call,
          goal,
          fork: operation === 'fork',
        });
        if (r) done(r.id);
      }}
    >
      <p data-landmark="选择工具" tabIndex={-1} className="muted">{tr('恢复原会话会使用该执行器已有的历史。')}</p>
      <label>
        {tr('执行器')}
        <select
          value={provider}
          onChange={(e) => {
            set(e.target.value);
            reset();
            setCall({});
            choose('resume');
          }}
        >
          {Object.entries(executors).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <ProjectSelector
        projects={projects}
        act={act}
        value={project}
        set={(p) => {
          setProject(p);
          reset();
        }}
        label="按项目选择原生会话"
        none="全部原生会话"
      />
      <div className="actions">
        <button type="button" disabled={busy || !offered('list')} {...help('从当前执行器读取最近的会话。', busy ? '正在读取…' : capabilityReason('list'))} onClick={sessions}>
          {busy ? tr('正在读取…') : tr('读取最近会话编号')}
        </button>
        {offered('fork') && (
          <label>
            {tr('会话方式')}
            <select value={operation} onChange={(e) => choose(e.target.value)}>
              <option value="resume">{tr('恢复原会话')}</option>
              <option value="fork">{tr('创建原生分支')}</option>
            </select>
          </label>
        )}
      </div>
      {records.length > 0 && (
        <select
          aria-label={tr('原生会话')}
          value={native}
          onChange={(e) => {
            select(e.target.value);
            setWorkspace(records.find((r) => r.id === e.target.value)?.cwd ?? '');
          }}
        >
          <option value="">{tr('选择会话')}</option>
          {records.map((r) => (
            <option key={r.id} value={r.id}>
              {r.updated ?? ''} · {r.cwd ?? ''} · {r.id}
            </option>
          ))}
        </select>
      )}
      <label data-landmark="会话与目录" tabIndex={-1}>
        {tr('原生会话编号')}
        <input required value={native} onChange={(e) => select(e.target.value)} />
      </label>
      <label>
        {tr('原会话工作目录')}
        <input
          value={fullPath ?? ''}
          onChange={(e) => setWorkspace(e.target.value)}
          placeholder={tr('部分执行器要求原始绝对路径')}
        />
      </label>
      <h3 data-landmark="调用设置" tabIndex={-1}>{tr('调用设置')}</h3>
      <CallEditor provider={provider} value={call} set={setCall} workspace={fullPath} />
      <label>
        {tr('任务目标')}
        <textarea required value={goal} onChange={(e) => input(e.target.value)} />
      </label>
      <ExecutorOptions provider={provider} />
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <button className="primary" disabled={!!query.data?.evidence && !offered(operation)} {...help('把选中的原生会话加入新任务草稿。',capabilityReason(operation))}>
        {tr('建立待启动任务')}
      </button>
    </form>
  );
}
