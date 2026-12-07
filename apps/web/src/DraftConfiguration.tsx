import React, { useState } from 'react';
import type { CallProfile } from '../../../packages/contracts/calls.ts';
import { memberProfile } from '../../../packages/contracts/calls.ts';
import type { WorkspaceChoice } from '../../../packages/contracts/projects.ts';
import { currentChoice, MemberWorkspace, ProjectSelector, memberDirectory } from './Projects.tsx';
import { MemberCalls } from './CallEditor.tsx';
import type { Act } from './Forms.tsx';
import type { RecordData as R } from './api.ts';
import { tr } from './locale.ts';

export function DraftConfiguration({
  root,
  state,
  act,
  close,
  memberId,
}: {
  root: R;
  state: R;
  act: Act;
  close: () => void;
  memberId?: string;
}) {
  const [project, setProject] = useState(currentChoice(root)),
    [title, rename] = useState(root.name);
  const [patches, setPatches] = useState<
    Record<string, Partial<CallProfile> & { workspace?: WorkspaceChoice | null }>
  >({});
  const all: R[] = state.runs.filter((m: R) => m.root === root.id && m.kind === 'agent');
  const patch = (m: R, data: Partial<CallProfile> & { workspace?: WorkspaceChoice | null }) =>
    setPatches((prev) => ({ ...prev, [m.id]: { ...prev[m.id], ...data } }));
  const members = memberId ? all.filter((m) => m.id === memberId) : all;
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await act('configure_draft', { id: root.id, project, title, members: patches })) close();
      }}
    >
      <label data-landmark="项目与目标" tabIndex={-1}>
        {tr('任务目标')}
        <input required value={title} onChange={(e) => rename(e.target.value)} />
      </label>
      <ProjectSelector projects={state.projects} value={project} set={setProject} act={act} />
      <h3 data-landmark="成员设置" tabIndex={-1}>{tr('成员设置')} · {members.length}</h3>
      {members.map((m) => {
        const p = patches[m.id] ?? {},
          base = memberProfile(m.spec),
          workspace = Object.hasOwn(p, 'workspace')
            ? (p.workspace ?? undefined)
            : m.spec.workspaceChoice;
        return (
          <details key={m.id} className="call-member" open={memberId === m.id}>
            <summary>
              {m.name} · {tr('调用设置')}
            </summary>
            {m.spec.resumeFrom || m.spec.forkFrom ? (
              <p className="muted">{tr('原生会话沿用原工作目录。')}</p>
            ) : (
              <MemberWorkspace
                provider={m.spec.provider}
                projects={state.projects}
                taskProject={project}
                value={workspace}
                legacyWrite={m.spec.workspaceAccess === 'task-write'}
                act={act}
                set={(value) => patch(m, { workspace: value ?? null })}
              />
            )}
            <MemberCalls
              member={m.spec}
              workspace={
                m.spec.resumeFrom || m.spec.forkFrom
                  ? state.sessions.find((ss: R) => ss.run === m.id && ss.active)?.workspace
                  : memberDirectory(
                      state.projects,
                      workspace,
                      project,
                      m.spec.workspaceAccess === 'task-write',
                    )
              }
              profile={{ defaults: p.defaults ?? base.defaults, rules: p.rules ?? base.rules }}
              onChange={(value) => patch(m, value)}
            />
          </details>
        );
      })}
      <button className="primary">{tr('保存草稿设置')}</button>
    </form>
  );
}
