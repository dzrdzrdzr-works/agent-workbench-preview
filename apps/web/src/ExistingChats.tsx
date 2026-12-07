import { RoutingBoard } from './RoutingBoard.tsx';
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, executors, type RecordData as R } from './api.ts';
import { tr } from './locale.ts';
import { help } from './ControlHints.tsx';
import { CheckpointPicker } from './ProcessConsole.tsx';
import type { CheckpointKind } from '../../../packages/contracts/process.ts';
const post = (path: string, data: R) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
type Picked = R & { name: string; targets: string[] };
export function ExistingChats({ act, done, initialGoal = '' }: { act: (action: string, data: R) => Promise<any>; done: (id: string) => void; initialGoal?: string }) {
  const accounts = useQuery<R>({ queryKey: ['accounts'], queryFn: () => api('accounts') });
  const [provider, setProvider] = useState('codex'), [account, setAccount] = useState('default:codex'), [records, setRecords] = useState<R[]>([]), [selected, setSelected] = useState<Picked[]>([]), [leader, setLeader] = useState(''), [goal, setGoal] = useState(initialGoal), [idle, setIdle] = useState(false), [checkpoints, setCheckpoints] = useState<CheckpointKind[]>([]), [preview, setPreview] = useState<R | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [cursor, setCursor] = useState<string | undefined>();
  const busyReason = busy ? '正在处理聊天请求，请稍候。' : undefined;
  const createBlock = busyReason ?? (!selected.length ? '请至少选择一个已有聊天。' :
    !idle ? '请先确认所选聊天在原工具中已停稳。' : !goal.trim() ? '请先填写任务目标。' : undefined);
  async function load(next?: string) { setBusy(true); setError(''); try { const value = await post('chats/list', { provider, accountProfile: account, cursor: next }); setRecords(next ? [...records, ...value.items] : value.items); setCursor(value.nextCursor); if (!value.items.length) setError(tr('原版执行器没有返回聊天记录。')); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  function pick(record: R, on: boolean) {
    if (on) setSelected([...selected, { ...record, name: record.title.slice(0, 100), targets: [] }]);
    else { setSelected(selected.filter(item => item.handle !== record.handle).map(item => ({ ...item, targets: item.targets.filter(handle => handle !== record.handle) }))); if (leader === record.handle) setLeader(''); }
  }
  return <form className="form existing-chats" onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); try { const result = await act('native_team', { goal, leader: leader || undefined, confirmIdle: idle, checkpoints, chats: selected.map(item => ({ handle: item.handle, name: item.name, targets: item.targets, broadcast: !!item.broadcast, links:item.links, groups:item.groups, muted:item.muted })) }); if (result) done(result.id); } finally { setBusy(false); } }}>
    <p>{tr('读取本机原版 CLI 提供的已有聊天作为成员。各自保留自己的历史，通过你允许的定向消息交流；创建后先保存为草稿。')}</p>
    <div data-landmark="选择会话" tabIndex={-1} className="twocol"><label>{tr('聊天执行器')}<select value={provider} onChange={e => { setProvider(e.target.value); setAccount('default:' + e.target.value); setRecords([]); setCursor(undefined); }} >{Object.entries(executors).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label><label>{tr('聊天账号环境')}<select value={account} onChange={e => { setAccount(e.target.value); setRecords([]); setCursor(undefined); }}>{(accounts.data?.items ?? []).filter((item: R) => item.provider === provider && !item.disabled).map((item: R) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
    <div className="actions"><button type="button" disabled={busy} {...help('从所选账号环境读取已有聊天。',busyReason)} onClick={() => load()}>{tr('读取已有聊天')}</button>{cursor && <button type="button" disabled={busy} data-disabled-reason={busyReason && tr(busyReason)} onClick={() => load(cursor)}>{tr('读取下一页')}</button>}<small>{tr('读取和预览不提交模型提示。')}</small></div>
    {records.length > 0 && <div className="native-chat-list">{records.map(record => <article className="panel pad native-chat-row" key={record.handle}><label className="process-check"><input type="checkbox" disabled={record.busy || !!record.bound} {...help('将此聊天加入新团队的成员名单。',record.busy ? '原执行器报告正在活动' : '已绑定到工作台成员')} checked={selected.some(item => item.handle === record.handle)} onChange={e => pick(record, e.target.checked)} /><strong>{record.title}</strong></label><small>{executors[record.provider]} · {record.updated ? new Date(record.updated).toLocaleString() : tr('时间未上报')}</small><small>{tr(record.busy ? '原执行器报告正在活动' : record.bound ? '已绑定到工作台成员' : '启动前需确认原工具已停稳')}</small><details><summary>{tr('来源与原目录')}</summary><p className="wrapped">{record.cwd ?? tr('目录未上报')}</p><small>{record.native}</small></details><button type="button" disabled={busy} data-disabled-reason={busyReason && tr(busyReason)} onClick={async () => { setBusy(true); setError(''); try { setPreview({ title: record.title, ...await post('chats/preview', { handle: record.handle }) }); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>{tr('预览聊天')}</button></article>)}</div>}
    {records.some(record => record.bound) && <section className="panel pad grid"><h3>{tr('已有工作台绑定')}</h3>{records.filter(record => record.bound).map(record => <div className="row" key={record.handle}><span>{record.title}</span><button type="button" disabled={busy} data-disabled-reason={busyReason && tr(busyReason)} onClick={async () => { setBusy(true); try { const result = await act('native_unbind', { id: record.bound.id, generation: record.bound.generation }); if (result) setRecords(records.map(row => row.handle === record.handle ? { ...row, bound: null } : row)); } finally { setBusy(false); } }}>{tr('解除原绑定并保留历史')}</button></div>)}<p>{tr('只允许解除没有活动、未知或待处理消息的绑定。聊天和已有结果会保留。')}</p></section>}
    {preview && <section className="panel pad chat-preview"><h3>{preview.title}</h3><p>{preview.coverage}</p>{(preview.messages ?? []).map((message: R, index: number) => <article className="msg" key={index}><strong>{tr(message.role === 'user' ? '用户' : '助手')}</strong><p>{message.text}</p></article>)}</section>}
    <h3>{tr('配置聊天之间的通信')}</h3>
    <p>{tr('单向允许只允许这一边发出；要互相收发，请同时允许两个方向。')}</p>
    <button type="button" disabled={selected.length < 2} data-disabled-reason={tr('请至少选择两个聊天来连线。')} onClick={() => setSelected(selected.map(item => ({ ...item, targets: selected.filter(other => other.handle !== item.handle).map(other => other.handle) })))}>{tr('允许所选聊天互相发送')}</button>
    <RoutingBoard members={selected.map(item => ({ ...item, key: item.handle }))}
      update={rows => setSelected(rows as Picked[])} />
    {selected.map(item => <section className="panel pad chat-routing" key={item.handle}><label>{tr('成员别名')}<input value={item.name} maxLength={120} onChange={e => setSelected(selected.map(value => value.handle === item.handle ? { ...value, name: e.target.value } : value))} /></label></section>)}
    <label data-landmark="协调与启动" tabIndex={-1}>{tr('由哪个聊天先协调')}<select value={leader} onChange={e => setLeader(e.target.value)}><option value="">{tr('各自启动，并列协作')}</option>{selected.map(item => <option key={item.handle} value={item.handle}>{item.name}</option>)}</select></label>
    <label>{tr('这次协作要完成什么')}<textarea required maxLength={4000} value={goal} onChange={e => setGoal(e.target.value)} /></label>
    <CheckpointPicker value={checkpoints} onChange={setCheckpoints} />
    <label className="process-check"><input type="checkbox" checked={idle} onChange={e => setIdle(e.target.checked)} />{tr('我已在原工具中停稳所选聊天，允许工作台在手动启动后恢复它们。')}</label>
    {error && <p className="notice" role="alert">{error}</p>}
    <button className="primary" disabled={!!createBlock} {...help('用所选聊天、任务目标和通信关系创建协作草稿。',createBlock)}>{tr('创建聊天协作草稿')}</button>
  </form>;
}
