import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Copy, Send, Square } from 'lucide-react';
import { api, executors, strategies, formatTime, type RecordData as R } from './api.ts';
import { CallEditor } from './CallEditor.tsx';
import { help } from './ControlHints.tsx';
import { Blank, MemberResponsibility, PageTitle, Status, ToolMark } from './Interface.tsx';
import { tr } from './locale.ts';
import type { CallSettings } from '../../../packages/contracts/calls.ts';
import { configurationMcpName } from '../../../packages/contracts/configuration.ts';
import type { Act } from './Forms.tsx';

const active = ['draft', 'queued', 'leased', 'running'];
const actionNames: Record<string, string> = {
  workbench_config_options: '读取可配选项', workbench_read_responsibility: '读取职责模板', workbench_preview_config: '预览配置', workbench_create_draft: '创建草稿',
  workbench_update_draft: '调整草稿', workbench_task_status: '读取任务状态', workbench_start_draft: '启动任务',
};

export function ConfigurationAssistant({ state, act, go }: { state: R; act: Act; go: (id: string) => void }) {
  const options = useQuery<R>({ queryKey: ['configuration-options'], queryFn: () => api('configuration'), staleTime: 30000 });
  const requests = useQuery<R[]>({ queryKey: ['configuration-requests'], queryFn: () => api('configuration/requests'),
    refetchInterval: query => query.state.data?.some(x => active.includes(x.memberStatus)) ? 1250 : 5000 });
  const [preferences, updatePreferences] = useState<{ provider: string; call: CallSettings }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('aw-configuration-assistant') || '{}');
      if (typeof saved.provider === 'string' && saved.call && typeof saved.call === 'object') return saved;
    } catch { /* Keep the local defaults if preferences are unreadable. */ }
    return { provider: '', call: {} };
  });
  const [instruction, setInstruction] = useState('');
  const [targetChoice, setTarget] = useState<string>();
  const [allowStart, setAllowStart] = useState(false);
  const [planResponsibilities, setPlanResponsibilities] = useState(true);
  const [current, setCurrent] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { localStorage.setItem('aw-configuration-assistant', JSON.stringify(preferences)); }, [preferences]);

  const history = requests.data ?? [];
  const selected = current ? history.find(item => item.id === current) : history[0];
  const available: R[] = (options.data?.executors ?? []).filter((row: R) => row.available);
  const provider = available.some(row => row.id === preferences.provider) ? preferences.provider :
    available.find(row => row.id === 'codex')?.id || available[0]?.id || '';
  const call = preferences.provider === provider ? preferences.call : {};
  const tasks: R[] = state.runs.filter((row: R) => !row.parent && !row.spec.configurationAssistant);
  const taskTarget = targetChoice ?? selected?.drafts?.at(-1)?.id ?? selected?.target ?? '';
  const inFlight = selected && active.includes(selected.memberStatus);
  const blocked = busy || inFlight ? '配置助手在处理当前请求，请稍候。' :
    options.isLoading ? '正在读取执行器。' : !provider ? '请先连接一个可用的本机执行器。' :
      !instruction.trim() ? '请先填写配置要求。' : undefined;
  const preview = selected?.actions?.findLast((action: R) => action.ok && action.plan);
  const mcpConfig = options.data?.mcp ? JSON.stringify({ mcpServers: { [configurationMcpName]: options.data.mcp } }, null, 2) : '';

  async function send() {
    if (blocked) return;
    setBusy(true);
    try {
      const result = await act('configuration_assistant', { instruction: instruction.trim(), provider, call,
        target: taskTarget || undefined, allowStart, planResponsibilities });
      if (result) {
        setCurrent(result.id);
        setInstruction('');
        setAllowStart(false);
        await requests.refetch();
      }
    } finally { setBusy(false); }
  }

  return <>
    <PageTitle title="配置助手" description="说清你想要的结果。助手拆分成员职责和验收条件，再规划模型、启动顺序与连线。"/>
    <div className="configuration-layout">
      <div className="grid configuration-input">
        <form className="panel pad grid" onSubmit={e => { e.preventDefault(); void send(); }}>
          <label>{tr('助手执行器')}<select aria-label={tr('助手执行器')} value={provider} onChange={e => updatePreferences({ provider: e.target.value, call: {} })}>
            {!provider && <option value="">{tr('选择工具')}</option>}
            {available.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
          <label>{tr('关联任务')}<select aria-label={tr('关联任务')} value={taskTarget} onChange={e => setTarget(e.target.value)}>
            <option value="">{tr('从新配置开始')}</option>
            {tasks.slice().reverse().map(task => <option key={task.id} value={task.id}>{task.name}</option>)}
          </select></label>
          {provider && <details><summary>{tr('助手模型与推理档位')}</summary>
            <CallEditor quick showEffort provider={provider} value={call} set={call => updatePreferences({ provider, call })}/>
          </details>}
          {!!options.data?.responsibilities?.length && <details><summary>{tr('可复用职责')} · {options.data.responsibilities.length}</summary>
            <ul>{options.data.responsibilities.map((role: R) => <li key={role.id}>{role.name} · v{role.version}</li>)}</ul>
          </details>}
          <label>{tr('配置要求')}<textarea aria-label={tr('配置要求')} rows={5} maxLength={6000} value={instruction}
            placeholder={tr('例如，我要一份可复核的报告。请分配整理与复核的职责，写清各自交付和验收条件，先保存草稿。')}
            onChange={e => setInstruction(e.target.value)}/></label>
          <label className="route-check"><input type="checkbox" checked={planResponsibilities} onChange={e => setPlanResponsibilities(e.target.checked)}/>
            {tr('按职责拆分工作')}</label>
          <label className="route-check"><input type="checkbox" checked={allowStart} onChange={e => setAllowStart(e.target.checked)}/>
            {tr('允许助手按本次要求启动任务')}</label>
          <div className="actions">
            <button className="primary" type="submit" disabled={!!blocked} {...help('把配置要求发给所选的本机 Agent。', blocked)}><Send size={15}/>{tr('发给配置助手')}</button>
            {inFlight && <button type="button" onClick={async () => { await act('stop', { id: selected.id }); await requests.refetch(); }}><Square size={14}/>{tr('停止本次助手')}</button>}
          </div>
          {options.error && <small role="alert">{options.error.message}</small>}
        </form>
        <details className="panel pad configuration-mcp">
          <summary>{tr('外部 Agent 接入 · MCP')}</summary>
          <p>{tr('把下面的 MCP 配置加到外部 Agent 中。使用当前系统用户的桌面会话，打开工作台后即可读取配置和创建草稿。')}</p>
          {mcpConfig && <><pre>{mcpConfig}</pre><button type="button" onClick={async () => {
            await navigator.clipboard.writeText(mcpConfig); setCopied(true);
          }}><Copy size={14}/>{tr(copied ? '已复制' : '复制 MCP 配置')}</button></>}
        </details>
      </div>
      <div className="grid configuration-results">
        {history.length > 0 && <label>{tr('助手请求记录')}<select aria-label={tr('助手请求记录')} value={selected?.id ?? current} onChange={e => { setCurrent(e.target.value); setTarget(undefined); }}>
          {!selected && <option value={current}>{tr('正在读取…')}</option>}
          {history.map(row => <option key={row.id} value={row.id}>{formatTime(row.created)} · {String(row.instruction).slice(0, 62)}</option>)}
        </select></label>}
        {requests.error && <p role="alert" className="notice">{requests.error.message}</p>}
        {selected ? <section className="panel pad grid">
          <div className="cardhead"><span className="row"><ToolMark provider={selected.provider} small/>{executors[selected.provider]}{selected.model && ' · ' + selected.model}</span><Status state={selected.memberStatus}/></div>
          <p className="wrapped configuration-instruction">{selected.instruction}</p>
          {selected.summary && <p className="wrapped configuration-answer">{selected.summary}</p>}
          {selected.reason && <small>{selected.reason}</small>}
          {!!selected.actions?.length && <div className="configuration-acts">
            {selected.actions.map((action: R) => <div key={action.id} className="listrow">
              <span>{tr(actionNames[action.name] ?? action.name)}</span>
              <small>{action.ok ? tr('已确认') : action.message ?? tr('失败')}</small>
              {action.taskId && <button type="button" onClick={() => go(action.taskId)}>{tr('打开任务')}<ArrowRight size={14}/></button>}
            </div>)}
          </div>}
          {preview && <section className="grid configuration-preview" aria-label={tr('配置预览')}>
            <strong>{preview.plan.title} · {tr(strategies[preview.plan.strategy] ?? '依赖调度')}</strong>
            {preview.nodes.map((node: R) => <details className="configuration-member" key={node.key} open={preview.nodes.length <= 4}>
              <summary><strong>{node.name}</strong> · {executors[node.provider]}{node.model && ' · ' + node.model}</summary>
              <small>{tr(node.reason)}{node.targets?.length ? ' · → ' + node.targets.join('、') : ''}</small>
              <MemberResponsibility goal={node.goal ?? preview.plan.members.find((member: R) => member.key === node.key)?.goal}
                name={node.responsibilityName} version={node.responsibilityVersion}/>
            </details>)}
            {!selected.drafts?.length && <button type="button" disabled={inFlight || busy}
              {...help('把这份校验过的预览保存为草稿。','配置助手在处理当前请求，请稍候。')}
              onClick={async () => {
                setBusy(true);
                try { await act('configuration_save_preview', { id: selected.id, preview: preview.id }); await requests.refetch(); }
                finally { setBusy(false); }
              }}>{tr('保存预览为草稿')}</button>}
          </section>}
          {selected.drafts?.map((task: R) => <div className="listrow" key={task.id}>
            <strong>{task.name}</strong><Status state={task.status}/><button type="button" onClick={() => go(task.id)}>{tr('打开任务画布')}<ArrowRight size={14}/></button>
          </div>)}
        </section> : <Blank title="配置助手尚无回执" hint="发出要求后，在这里查看实际工具回执和草稿。"/>}
      </div>
    </div>
  </>;
}
