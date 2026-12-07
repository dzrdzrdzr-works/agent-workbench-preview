import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ToolMark, FilterBox, Blank } from './Interface.tsx';
import { Plus, RefreshCw } from 'lucide-react';
import { api, executors, type RecordData as R } from './api.ts';
import { help } from './ControlHints.tsx';
import { tr } from './locale.ts';
type Act = (name: string, data: R) => Promise<any>;
const post = (path: string, data: R) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
const stateName: R = { unverified: '未核验', ready: '原生会话可连接', needs_login: '需要登录或重新核验' };
export function AccountsPage({ act }: { act: Act }) {
  const query = useQuery<R>({ queryKey: ['accounts'], queryFn: () => api('accounts'), refetchInterval: 5000 });
  const [provider, setProvider] = useState('codex'), [name, setName] = useState(''), [busy, setBusy] = useState(''), [error, setError] = useState(''), [guide, setGuide] = useState<R | null>(null);
  const [filter,search]=useState('');
  const accounts: R[] = query.data?.items ?? [];
  const busyReason = busy ? '正在处理账号请求，请稍候。' : undefined;
  const createBlocked = busyReason ?? (query.isLoading ? '正在读取可用状态…' :
    !(query.data?.isolatedProviders ?? []).includes(provider) ? '当前执行器未提供独立账号环境。' :
      !name.trim() ? '请先填写账号别名。' : undefined);
  const shown=accounts.filter(a=>(a.name+' '+executors[a.provider]).toLowerCase().includes(filter.trim().toLowerCase()));
  async function check(account: R) { setBusy(account.id); setError(''); try { await post('accounts/check', { provider: account.provider, account: account.id }); await query.refetch(); } catch (e) { setError((e as Error).message); } finally { setBusy(''); } }
  return <>
    <div className="heading section-heading"><div><h1>{tr('账号')}</h1><p>{tr('每个成员选择自己的账号环境。登录由原版 CLI 完成，工作台保存别名和核验回执。')}</p></div></div>
    <form className="panel pad account-create" onSubmit={async e => { e.preventDefault(); setBusy('@create'); setError(''); try { const result = await act('account_create', { provider, name }); if (result) { setName(''); await query.refetch(); } } finally { setBusy(''); } }}>
      <label>{tr('执行器')}<select value={provider} onChange={e => setProvider(e.target.value)}>{(query.data?.isolatedProviders ?? []).map((value: string) => <option key={value} value={value}>{executors[value]}</option>)}</select></label>
      <label>{tr('账号别名')}<input required maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder={tr('例如：工作账号、个人账号')} /></label>
      <button className="primary" disabled={!!createBlocked} {...help('建立独立的执行器账号环境，之后可在原版 CLI 登录。',createBlocked)}><Plus size={16} />{tr('添加独立账号环境')}</button>
      <p>{tr('独立账号登录前不会复制已有登录材料。未支持隔离的执行器继续使用自己的原版当前账号。')}</p>
    </form>
    {(error || query.error) && <p className="notice" role="alert">{error || query.error?.message}</p>}
    {guide && <section className="panel pad account-login-guide"><div className="cardhead"><h3>{tr('在原版 CLI 登录')}</h3><button onClick={() => setGuide(null)}>{tr('收起')}</button></div><p>{guide.instructions}</p><textarea aria-label={tr('独立账号登录命令')} readOnly value={guide.command} rows={7} onFocus={e => e.currentTarget.select()} /><p>{tr('完成后点“核验账号”。此操作只检查原生状态，不发模型提示。')}</p></section>}
    <div className="library-bar account-library-bar"><h2>{tr('账号环境')} · {shown.length}</h2>
      <FilterBox label="搜索账号别名或工具" value={filter} set={search}/></div>
    {!shown.length && !query.isLoading && <Blank title="没有匹配的账号" hint="请检查筛选条件或添加独立账号环境。"/>}
    <div className="account-grid">{shown.map(account => <article className="panel pad account-card" key={account.id}>
      <div className="row"><ToolMark provider={account.provider}/><h3>{account.name}</h3></div><p>{executors[account.provider]} · {tr(account.isolated ? '独立配置环境' : '原版当前账号')}</p>
      <span className="pill">{tr(account.disabled ? '已停用' : stateName[account.state] ?? account.state)}</span>{account.label && <p>{account.label}</p>}
      <small>{tr('最近核验')}：{account.checked ? new Date(account.checked).toLocaleString() : tr('尚未核验')}</small>
      <div className="actions"><button disabled={!!busy || account.disabled} {...help('检查此账号能否连接原生会话。',busyReason ?? '账号已停用，请先启用。')} onClick={() => check(account)}><RefreshCw size={14} />{busy === account.id ? tr('正在核验…') : tr('核验账号')}</button>
        {account.isolated && <><button disabled={!!busy || account.disabled} {...help('查看如何在原版 CLI 登录这个账号环境。',busyReason ?? '账号已停用，请先启用。')} onClick={async () => { setBusy(account.id); setError(''); try { setGuide(await post('accounts/login-guide', { provider: account.provider, account: account.id })); } catch (e) { setError((e as Error).message); } finally { setBusy(''); } }}>{tr('登录说明')}</button><button disabled={!!busy} data-disabled-reason={busyReason && tr(busyReason)} onClick={async () => { await act('account_toggle', { id: account.id, disabled: !account.disabled }); await query.refetch(); }}>{tr(account.disabled ? '启用' : '停用')}</button></>}
      </div>
    </article>)}</div>
  </>;
}
export function AccountSwitchForm({ item, act, done }: { item: R; act: Act; done: () => void }) {
  const query = useQuery<R>({ queryKey: ['process', item.root, 'live'], queryFn: () => api('process/' + encodeURIComponent(item.root)), refetchInterval: 2000 });
  const data = query.data, member: R | undefined = data?.runs.find((run: R) => run.id === item.id);
  const [account, setAccount] = useState(''), [history, setHistory] = useState(true), [artifacts, setArtifacts] = useState<string[]>([]), [body, setBody] = useState(''), [preview, setPreview] = useState<R | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [readInfo, setReadInfo] = useState('');
  const current = member?.spec.accountProfile || 'default:' + member?.spec.provider;
  const choices: R[] = (data?.accounts ?? []).filter((row: R) => row.provider === member?.spec.provider && !row.disabled);
  useEffect(() => { if (!account && choices.length) setAccount(choices.find(row => row.id !== current)?.id ?? current); }, [account, choices, current]);
  useEffect(() => { setPreview(null); }, [account, history, artifacts, body, member?.generation]);
  const target = choices.find(row => row.id === account), allowed = member?.actions?.account_switch;
  const busyReason = busy ? '正在处理账号请求，请稍候。' : undefined;
  const previewBlock = busyReason ?? (!member ? '正在读取可用状态…' : !account ? '请先选择目标账号。' : undefined);
  const applyBlock = busyReason ?? (!allowed?.enabled ? allowed?.reason || '正在读取可用状态…' :
    !preview ? '请先预览续接材料。' : undefined);
  const resumeBlock = applyBlock ?? (target?.state !== 'ready' ? '请先登录并核验目标账号。' : undefined);
  async function apply(resume: boolean) {
    if (!member || !data || !preview) return; setBusy(true); setError('');
    try {
      const result = await act('process_control', { root: item.root, action: 'account_switch', targets: [{ id: member.id, generation: member.generation, contract: member.spec.contractHash }], account, includeHistory: history, artifacts, body, digest: preview.digest, tree: data.root.tree, resume });
      const receipt = result?.results?.[0]; if (receipt?.state === 'confirmed') done(); else if (receipt) setError(receipt.result?.reason ?? tr('账号切换未确认'));
    } finally { setBusy(false); }
  }
  return <div className="form">
    <p data-landmark="选择账号" tabIndex={-1}>{tr('跨账号续接会创建新会话，移交下面明确选择的公开记录，保留原会话与既有预算。')}</p>
    {member && <p><strong>{member.name}</strong> · {member.account?.name ?? tr('原版当前账号')}</p>}
    {!allowed?.enabled && <div className="notice">{allowed?.reason ?? tr('正在读取可用状态…')}</div>}
    <label>{tr('目标账号')}<select value={account} onChange={e => setAccount(e.target.value)}>{choices.map(row => <option key={row.id} value={row.id}>{row.name} · {tr(stateName[row.state] ?? row.state)}</option>)}</select></label>
    {choices.length < 2 && <p>{tr('当前只有原版账号。可在账号页添加支持的独立环境；未核验的后端不提供隔离切换。')}</p>}
    <label className="process-check"><input type="checkbox" checked={history} onChange={e => setHistory(e.target.checked)} />{tr('移交最近公开回复和已确认工具记录')}</label>
    <label>{tr('续接说明或下一步')}<textarea value={body} onChange={e => setBody(e.target.value)} maxLength={4000} /></label>
    {member?.spec.sourceChat && <><button disabled={busy} data-disabled-reason={busyReason && tr(busyReason)} onClick={async () => { setBusy(true); setError(''); try { const value = await post('chats/preview', { run: member.id }); setReadInfo(value.coverage); setPreview(null); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>{tr('读取原聊天公开正文')}</button>{readInfo && <p>{readInfo}</p>}</>}
    <fieldset data-landmark="移交材料" tabIndex={-1}><legend>{tr('选择要移交的合格产物')}</legend>{(data?.steps ?? []).filter((step: R) => step.kind === 'artifact' && step.run === member?.id && ['accepted','published'].includes(step.state)).map((step: R) => <label className="process-check" key={step.id}><input type="checkbox" checked={artifacts.includes(step.details.artifact)} onChange={e => setArtifacts(e.target.checked ? [...artifacts, step.details.artifact] : artifacts.filter(value => value !== step.details.artifact))} />{step.title}</label>)}</fieldset>
    <button disabled={!!previewBlock} {...help('核对新会话将收到的消息和产物。',previewBlock)} onClick={async () => { setBusy(true); setError(''); try { setPreview(await post('account-handoff-preview', { id: member!.id, account, includeHistory: history, artifacts, body })); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>{tr('预览续接材料')}</button>
    {preview && <section data-landmark="移交预览" tabIndex={-1} className="panel pad handoff-preview"><h3>{tr('将移交的内容')}</h3><p>{tr('未处理消息')}：{preview.pendingMessages.length} · {tr('所选产物')}：{artifacts.length}</p><p>{tr('原有消息的附件和调用设置随消息保留。聊天框的未提交输入仍需你单独发送。')}</p><details><summary>{tr('展开完整内容')}</summary><pre className="wrapped">{JSON.stringify({ pendingMessages: preview.pendingMessages, context: preview.context }, null, 2)}</pre></details></section>}
    {(error || query.error) && <p className="notice" role="alert">{error || query.error?.message}</p>}
    <div className="actions"><button disabled={!!applyBlock} {...help('保存目标账号和已选材料，等待手动续接。',applyBlock)} onClick={() => apply(false)}>{tr('保存账号并准备续接')}</button><button className="primary" disabled={!!resumeBlock} {...help('用已核验的账号开启新会话并继续工作。',resumeBlock)} onClick={() => apply(true)}>{tr('换账号并继续工作')}</button></div>
    <p>{tr('同一账号的原会话可以从聊天框继续；这里用于显式移交到新会话。')}</p>
  </div>;
}
