import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Radio, RefreshCw, TerminalSquare, ChevronRight } from 'lucide-react';
import { api, executors, formatTime, type RecordData as R } from './api.ts';
import { ToolMark } from './Interface.tsx';
import { help } from './ControlHints.tsx';
import { tr } from './locale.ts';
export const useConnections = () => useQuery<R>({ queryKey: ['connections'], queryFn: () => api('connections'), refetchInterval: 5000, retry: false });
function toolName(item: R) {
  return item.provider === 'google' ? 'Antigravity（反重力）' : item.provider === 'gemini' ? 'Gemini CLI' : executors[item.provider] ?? item.name;
}
function connectedCounts(data?: R) {
  const connected: R[] = data?.agents?.filter((item: R) => item.connected === true) ?? [];
  const names = [...new Set<string>(connected.map(toolName))];
  return { tools: names.length, sessions: connected.length, names };
}
function knownTools(data?: R): R[] {
  return data?.tools ?? [...new Map<string, R>((data?.agents ?? []).map((item: R) => [item.provider, { ...item, state: item.connected ? 'connected' : item.state }])).values()];
}
const toolStates: Record<string, string> = { connected: '已连接', connecting: '正在连接', unknown: '待核对', found: '已发现 · 空闲', missing: '未找到程序', closed: '未连接' };
const sidebarNames: Record<string, string> = { google: '反重力', gemini: 'Gemini CLI', dsh: 'DSH', copilot: 'Copilot CLI' };
const sidebarStates: Record<string, string> = { ...toolStates, found: '已发现', connecting: '连接中', missing: '未发现' };
export function AgentConnectionStatus({ open }: { open: () => void }) {
  const query = useConnections(), counts = connectedCounts(query.data);
  const number = query.error ? '?' : query.data ? counts.sessions : '…';
  return <section className="agent-connections" aria-label={tr('Agent 工具连接状态')}>
    <span className="agent-connection-label"><Radio size={15} />{tr('当前活动连接')}</span>
    <div className="agent-connection-names">{query.error ? <span className="muted">{tr('连接状态待核对')}</span> : !query.data ? <span className="muted">{tr('正在读取连接状态…')}</span> : counts.names.length ? counts.names.map(name => <strong className="agent-connected-tool" key={name}><i />{name}</strong>) : <span className="muted">{tr('暂无活动连接')}</span>}</div>
    <button className="agent-connection-count" aria-label={tr('查看 Agent 工具连接详情')} onClick={open}><strong>{number}</strong><span>{tr('条活动连接')} · {tr('涉及')} {query.error || !query.data ? '—' : counts.tools} {tr('个工具')} · {tr('详情')}</span></button>
  </section>;
}
export function ConnectionSummary({ open }: { open: () => void }) {
  const query = useConnections(), data = query.data;
  const counts = connectedCounts(data);
  const ssh = data?.ssh, hosts = ssh?.items?.map((item: R) => item.host) ?? [];
  return <div className="connection-summary">
    <button className="sidebar-tools-heading" aria-label={tr('查看当前连接')} title={tr('详情')} onClick={open}><Radio size={15} /><strong>{tr('Agent 工具')}</strong><ChevronRight size={14} /></button>
    <div className="sidebar-tool-list" aria-label={tr('工具接入状态')}>
      {knownTools(data).map(item => <button className={'sidebar-tool-row ' + (query.error ? 'unknown' : item.state)} key={item.provider} title={toolName(item)} onClick={open}><ToolMark provider={item.provider} small/><strong className="sidebar-tool-name">{sidebarNames[item.provider] ?? toolName(item)}</strong><span className="sidebar-tool-state">{tr(query.error ? '待核对' : sidebarStates[item.state] ?? '待核对')}</span></button>)}
      {!knownTools(data).length && <span className="muted">{tr(query.error ? '连接状态待核对' : !data ? '正在读取连接状态…' : '未发现 Agent 工具')}</span>}
    </div>
    <span className="connection-total" {...help('只统计工作台正在保持的原生执行器连接。执行器空闲时仍可用于新任务。')}>{query.error ? tr('连接状态待核对') : !data ? tr('正在读取…') : <><span className="connection-primary">{counts.sessions} {tr('条活动连接')}</span>{' '}<span className="connection-scope">· {tr('涉及')} {counts.tools} {tr('个 Agent 工具')}</span>
      {data.tools && <span className="connection-discovered">{tr('已发现')} {knownTools(data).filter(item => item.installed || item.state === 'found').length} {tr('种本机工具')}</span>}</>}</span>
    <button className="sidebar-ssh" onClick={open}><TerminalSquare size={12} /><span>SSH：{!data ? tr('正在读取…') : !ssh?.available || ssh.stale ? tr('状态待核对') : hosts.join('、') || tr('暂无进程')}</span></button>
  </div>;
}
export function ConnectionsPanel() {
  const query = useConnections(), data = query.data;
  const agents: R[] = data?.agents ?? [], ssh = data?.ssh;
  const counts = connectedCounts(data);
  return <div className="form connection-panel">
    <div className="actions push"><p>{tr('按实际原生协议连接和本机 SSH 观测显示，每五秒刷新。')}</p><button onClick={() => query.refetch()}><RefreshCw size={14} />{tr('刷新')}</button></div>
    {query.error && <p className="notice" role="alert">{query.error.message}</p>}
    <h3 data-landmark="连接概况" tabIndex={-1}>{tr('Agent 执行器连接')}</h3>
    <div className="connection-totals" role="status">{query.error ? tr('连接状态待核对') : data ? <><strong>{counts.sessions} {tr('条活动连接')}</strong><span>{tr('涉及')} {counts.tools} {tr('个 Agent 工具')}</span></> : tr('正在读取连接状态…')}</div>
    <p>{tr('已连接表示工作台收到原生协议握手回执；模型是否作答、工具是否完成，另看任务过程。')}</p>
    <h3 data-landmark="本机工具" tabIndex={-1}>{tr('本机工具接入')}</h3>
    <p>{tr('已发现只表示本机有可用程序入口，尚未验证登录或模型作答。空闲时保留工具名称。')}</p>
    <div className="tool-inventory">{knownTools(data).map(item => <article className="panel pad" key={item.provider}><span className="tool-title"><ToolMark provider={item.provider}/><strong>{toolName(item)}</strong></span><span className={'pill ' + (query.error?'unknown':item.state==='connected'?'accepted':item.state==='found'?'discovered':'unknown')}>{tr(query.error ? '待核对' : toolStates[item.state] ?? '待核对')}</span></article>)}</div>
    {!agents.length && <p className="muted">{tr(data ? '当前没有工作台保持的 Agent 连接。' : '正在读取…')}</p>}
    {agents.map(item => <article className="panel pad connection-card" key={item.id}><div className="row"><strong>{toolName(item)}</strong><span className={'pill ' + (item.connected ? 'accepted' : item.state)}>{tr(item.connected ? '原生协议已连接' : item.state === 'closed' ? '执行器已关闭' : item.state === 'unknown' ? '连接待核对' : '正在连接')}</span></div><p>{item.account}</p>{item.identity && <p>{item.identity}</p>}<small>{item.purpose} · {item.protocol ?? tr('尚无握手回执')}</small>{item.pid && <small>PID {item.pid}</small>}<small>{tr('最近协议消息')}：{item.lastActivity ? formatTime(item.lastActivity) : tr('未上报')}</small></article>)}
    <h3 data-landmark="SSH" tabIndex={-1}>{tr('本机 SSH 连接')}</h3>
    <p>{tr('读取当前用户会话中的 SSH 进程与网络连接。原工具负责登录，工作台没有核验远端登录态。')}</p>
    {ssh && (!ssh.available || ssh.stale) && <p className="notice">{ssh.reason ?? tr('SSH 观测已过期，请刷新核对。')}</p>}
    {ssh?.available && !ssh.items.length && <p className="muted">{tr('当前没有发现本机 SSH 进程。')}</p>}
    {(ssh?.items ?? []).map((item: R) => <article className="panel pad connection-card" key={item.id}><div className="row"><strong>{item.host}{item.port ? ':' + item.port : ''}</strong><span className={'pill ' + (item.state === 'network_connected' && !ssh.stale ? 'accepted' : 'unknown')}>{tr(item.state === 'network_connected' ? '网络连接已建立' : '进程运行，连接待核对')}</span></div><small>PID {item.pid}</small><small>{tr('最近观测')}：{ssh.checked ? formatTime(ssh.checked) : tr('未上报')}</small>{item.endpoints?.map((endpoint: R, index: number) => <small key={index}>{tr('实际网络端点')}：{endpoint.address}:{endpoint.port}</small>)}</article>)}
  </div>;
}
