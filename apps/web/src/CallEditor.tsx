import { ExecutorOptions, NativeFields, useExecutor } from './ExecutorOptions.tsx';
import React, { useEffect, useRef, useState } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type RecordData as R } from './api.ts';
import { help } from './ControlHints.tsx';
import { Modal } from './Dialog.tsx';
import { tr } from './locale.ts';
import {
  guides,
  stages,
  memberProfile,
  profileFor,
  skillName,
  type CallSettings,
  type CallCatalog,
  type CallProfile,
  type Stage,
} from '../../../packages/contracts/calls.ts';
type Props = {
  provider: string;
  value: CallSettings;
  set: (v: CallSettings) => void;
  inherit?: CallSettings;
  workspace?: string;
  accountProfile?: string;
  quick?: boolean;
  showEffort?: boolean;
  blocked?: string;
};
function selectedTiers(models: CallCatalog['models'], id?: string | null) {
  return (
    (models.find((m) => m.id === id) ?? (!id ? models.find((m) => m.isDefault) : undefined))
      ?.serviceTiers ?? []
  );
}
export function CallEditor({ provider, value, set, inherit, workspace, accountProfile, quick, showEffort, blocked }: Props) {
  const account = accountProfile || 'default:' + provider;
  const client = useQueryClient();
  const [advanced, setAdvanced] = useState(false);
  const evidence = useExecutor(provider, advanced).data?.evidence;
  const supportsSse = evidence?.features.some(
    (f: R) => f.id === 'mcpSse' && ['declared', 'ready'].includes(f.state),
  );
  const supportsHttp = evidence?.features.some(
    (f: R) => f.id === 'mcpHttp' && ['declared', 'ready'].includes(f.state),
  );
  const [reading, read] = useState(false),
    [catalogError, catalogFail] = useState('');
  const [manual, manualModel] = useState(false),
    [manualEffort, manualLevel] = useState(false),
    [fileError, fail] = useState('');
  const [modelId, setModelId] = useState('');
  const key = ['call-options', provider, workspace ?? '', account];
  const optionKey = ['native-call-options', provider, workspace ?? '', account];
  const catalog = useQuery<CallCatalog>({
    queryKey: key,
    queryFn: () =>
      api('call-options', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider, workspace: workspace || undefined, accountProfile: account }),
      }),
    staleTime: 20000,
    retry: false,
  });
  const liveCatalog = useQuery<CallCatalog | null>({
    queryKey: optionKey,
    queryFn: skipToken,
    gcTime: 125000,
  });
  const options = liveCatalog.data ?? catalog.data;
  const models = liveCatalog.data?.models.length
    ? liveCatalog.data.models
    : (catalog.data?.models ?? []);
  const nativeSkills = catalog.data?.skills ?? [];
  const actualModel = value.model === undefined ? inherit?.model : value.model;
  const defaultModel = models.find((model) => model.isDefault)?.id;
  const targetModel = actualModel || defaultModel;
  const nativeAligned = options?.currentModel === targetModel;

  const sessionHandle = liveCatalog.data?.optionSession;
  useEffect(() => {
    if (!sessionHandle || !advanced || reading) return;
    const cancel = new AbortController();
    const timer = setInterval(async () => {
      try {
        const options = await api('call-options', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: cancel.signal,
          body: JSON.stringify({
            provider,
            workspace: workspace || undefined,
            accountProfile: account,
            optionSession: sessionHandle,
          }),
        });
        if (!cancel.signal.aborted)
          client.setQueryData<CallCatalog | null>(
            ['native-call-options', provider, workspace ?? '', account],
            (current) => (current?.optionSession === sessionHandle ? options : current),
          );
      } catch (e) {
        if (!cancel.signal.aborted && (e as R).code === 'OPTIONS_EXPIRED') {
          client.setQueryData<CallCatalog | null>(
            ['native-call-options', provider, workspace ?? '', account],
            (current) =>
              current?.optionSession === sessionHandle
                ? { ...current, optionSession: undefined, source: '上次原生会话读回' }
                : current,
          );
          catalogFail((e as Error).message);
        }
      }
    }, 2500);
    return () => {
      clearInterval(timer);
      cancel.abort();
    };
  }, [advanced, sessionHandle, provider, workspace, account, reading, client]);
  const tiers = selectedTiers(models, actualModel);
  const selected =
    models.find((o) => o.id === actualModel) ??
    (!actualModel ? models.find((o) => o.isDefault) : undefined);
  const levels = selected?.efforts ?? [];
  const unknownModel = !!value.model && !models.some((m) => m.id === value.model);
  const tierManual = manualEffort || !!(value.effort && !levels.includes(value.effort));
  const effortBlocked = blocked ?? (showEffort && !tierManual ? (
    !targetModel ? ((reading || catalog.isFetching) ? '正在读取模型列表，请稍候。' : '先选择模型，再设置该模型的推理档位。') :
    selected && selected.effortsKnown !== false && !levels.length ? '此模型未返回可选推理档位，将使用默认档位。' : undefined
  ) : undefined);
  const inheritText = (v?: string | null) =>
    inherit ? tr('继承成员设置') + (v ? ' · ' + v : '') : tr('执行器默认');
  function change(key: keyof CallSettings, v: any) {
    const next = { ...value, [key]: v };
    if (v === undefined) delete next[key];
    set(next);
  }
  async function loadOptions(data: R) {
    read(true);
    catalogFail('');
    try {
      const options = await api('call-options', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider, workspace: workspace || undefined, ...data, accountProfile: account }),
      });
      if (data.optionSession || data.openOptionSession) {
        client.setQueryData(optionKey, options);
      } else {
        client.setQueryData(key, options);
        client.setQueryData(optionKey, null);
      }
    } catch (e) {
      if ((e as R).code === 'OPTIONS_EXPIRED') {
        client.setQueryData<CallCatalog | null>(optionKey, (current) =>
          current?.optionSession === data.optionSession && current
            ? { ...current, optionSession: undefined, source: '上次原生会话读回' }
            : current,
        );
      }
      catalogFail((e as Error).message);
    } finally {
      read(false);
    }
  }
  function applyModel(model: string | null | undefined) {
    const next = { ...value };
    if (model === undefined) delete next.model;
    else next.model = model;
    const m = models.find(x => x.id === model);
    const effort = next.effort === undefined ? inherit?.effort : next.effort;
    if (m?.effortsKnown !== false && m && effort && !m.efforts.includes(effort)) {
      if (inherit?.effort && !m.efforts.includes(inherit.effort)) next.effort = null;
      else delete next.effort;
    }
    const serviceTier = next.serviceTier === undefined ? inherit?.serviceTier : next.serviceTier;
    if (m && serviceTier && !m.serviceTiers?.some(t => t.id === serviceTier)) {
      if (inherit?.serviceTier && !m.serviceTiers?.some(t => t.id === inherit.serviceTier)) next.serviceTier = null;
      else delete next.serviceTier;
    }
    set(next);
    const nextModel = (next.model === undefined ? inherit?.model : next.model) || defaultModel;
    if (sessionHandle && nextModel) void loadOptions({ optionSession: sessionHandle, model: nextModel });
  }
  function chooseModel(id: string) {
    manualModel(id === '@manual');
    manualLevel(false);
    if (id === '@manual') change('model', undefined);
    else applyModel(id === '@default' ? null : id || undefined);
  }
  const effortField = <label>
    {tr('推理档位')}
    <select aria-label={tr('推理档位')} disabled={!!effortBlocked}
      {...help('推理档位由所选模型和执行器提供。',effortBlocked)}
      value={tierManual ? '@manual' : inherit && value.effort === null ? '@default' : (value.effort ?? '')}
      onChange={e => {
        const v = e.target.value;
        manualLevel(v === '@manual');
        change('effort', v === '@default' ? null : v === '@manual' || !v ? undefined : v);
      }}>
      <option value="">{inheritText(inherit?.effort)}</option>
      {inherit && <option value="@default">{tr('会话默认')}</option>}
      {levels.map(v => <option key={v} value={v}>{v}</option>)}
      {(!selected || selected.effortsKnown === false || tierManual) && <option value="@manual">{tr('手动填写档位')}</option>}
    </select>
    {showEffort && effortBlocked && <small>{tr(effortBlocked)}</small>}
  </label>;
  const effortInput = tierManual && <label>
    {tr('档位 ID')}
    <input required maxLength={64} disabled={!!blocked} value={value.effort ?? ''}
      onChange={e => change('effort', e.target.value || undefined)}/>
  </label>;
  if (quick) {
    const refreshing = reading || catalog.isFetching;
    const noCatalog = catalogError || catalog.error?.message || options?.warning || '执行器没有返回可选模型。';
    const native = provider !== 'codex' && provider !== 'google';
    const refreshBlocked = blocked ?? (refreshing ? '正在读取模型列表，请稍候。' : undefined);
    const idBlocked = blocked ?? (!modelId.trim() ? '请先填写模型 ID。' : undefined);
    const openManual = () => { setModelId(value.model ?? ''); manualModel(true); };
    const applyId = () => {
      if (idBlocked) return;
      applyModel(modelId.trim());
      manualModel(false);
    };
    return <div className="model-shelf">
      <strong>{tr('点选模型')}</strong>
      <div>
        <button type="button" disabled={!!blocked} aria-pressed={inherit ? value.model === undefined : !value.model}
          {...help(inherit ? '沿用成员为对话设置的模型。' : '使用执行器当前配置的默认模型。', blocked)}
          onClick={() => chooseModel('')}>{inheritText(inherit?.model)}</button>
        {inherit && <button type="button" disabled={!!blocked} aria-pressed={value.model === null}
          {...help('本条消息使用此会话的默认模型。', blocked)} onClick={() => chooseModel('@default')}>{tr('会话默认')}</button>}
        {models.map(m => <button type="button" key={m.id} disabled={!!blocked} aria-pressed={value.model === m.id}
          {...help(tr('选择模型') + ' · ' + m.id, blocked)} onClick={() => chooseModel(m.id)}>{m.name}</button>)}
        {unknownModel && <button type="button" disabled={!!blocked} aria-pressed="true" {...help('当前已填写的模型 ID。点击可编辑。', blocked)}
          onClick={openManual}>{value.model}</button>}
      </div>
      {!models.length && <small role="status">{tr(refreshing ? '正在读取模型列表，请稍候。' : noCatalog)}</small>}
      {!!models.length && catalogError && <small role="alert">{catalogError}</small>}
      <section className="model-shelf-tools">
        {!models.length && <button type="button" disabled={!!refreshBlocked}
          {...help(native ? '读取执行器提供的选项，创建一个空会话，执行 0 次推理。' : '重新读取当前账号可用的模型。', refreshBlocked)}
          onClick={() => void loadOptions(native ? { openOptionSession: true } : { refresh: true })}>
          {tr(native ? '读取原生模型列表' : '刷新模型列表')}
        </button>}
        {!manual && <button type="button" disabled={!!blocked} {...help('直接填写执行器认识的模型 ID，实际派发时核验。', blocked)}
          onClick={openManual}>{tr('手动填写模型 ID')}</button>}
      </section>
      {manual && <section className="grid model-manual">
        <label>{tr('模型 ID')}<input disabled={!!blocked} {...help('填写完整的模型 ID。', blocked)} maxLength={240} value={modelId}
          onChange={e => setModelId(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); applyId(); }
          }}/></label>
        <div className="actions">
          <button type="button" disabled={!!idBlocked} {...help('为当前成员应用此模型 ID。', idBlocked)} onClick={applyId}>{tr('使用此模型')}</button>
          <button type="button" onClick={() => manualModel(false)}>{tr('取消')}</button>
        </div>
      </section>}
      {showEffort && <section className="grid model-effort">
        {effortField}{effortInput}
      </section>}
    </div>;
  }
  const currentSkill = value.skill;
  const skillValue =
    currentSkill === undefined
      ? ''
      : currentSkill === null
        ? '@none'
        : currentSkill.kind === 'guide'
          ? 'guide:' + currentSkill.id
          : currentSkill.kind === 'codex'
            ? 'codex:' + currentSkill.id
            : '@text';
  return (
    <fieldset className="grid call-fields" disabled={!!blocked} data-disabled-reason={blocked ? tr(blocked) : undefined}>
      <div className="twocol">
        <label>
          {tr('模型')}
          <select
            aria-label={tr('模型')}
            {...help('选择此调用使用的模型。可以沿用默认设置或手动填写模型 ID。')}
            value={manual ? '@manual' : value.model === null ? '@default' : (value.model ?? '')}
            onChange={e => chooseModel(e.target.value)}
          >
            <option value="">{inheritText(inherit?.model)}</option>
            {inherit && <option value="@default">{tr('会话默认')}</option>}
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            {unknownModel && !manual && <option value={value.model!}>{value.model}</option>}
            <option value="@manual">{tr('手动填写模型 ID')}</option>
          </select>
        </label>
        {effortField}
      </div>
      {manual && (
        <label>
          {tr('模型 ID')}
          <input
            required
            aria-label={tr('模型 ID')}
            value={value.model ?? ''}
            onChange={(e) => change('model', e.target.value || undefined)}
          />
        </label>
      )}
      {effortInput}
      <label>
        {tr('本次技能')}
        <select
          aria-label={tr('本次技能')}
          value={skillValue}
          onChange={(e) => {
            const v = e.target.value;
            fail('');
            if (!v) change('skill', undefined);
            else if (v === '@none') change('skill', null);
            else if (v === '@text') change('skill', { kind: 'text', name: '自定义技能', text: '' });
            else if (v.startsWith('guide:')) change('skill', { kind: 'guide', id: v.slice(6) });
            else {
              const sk = nativeSkills.find((x) => x.id === v.slice(6));
              if (sk) change('skill', { kind: 'codex', ...sk });
            }
          }}
        >
          <option value="">
            {inherit ? tr('继承成员设置') + ' · ' + skillName(inherit.skill) : tr('无')}
          </option>
          {inherit && <option value="@none">{tr('本次不用技能')}</option>}
          <optgroup label={tr('工作台指导技能')}>
            {Object.entries(guides).map(([id, g]) => (
              <option key={id} value={'guide:' + id}>
                {tr(g.name)}
              </option>
            ))}
          </optgroup>
          {provider === 'codex' && nativeSkills.length > 0 && (
            <optgroup label={tr('Codex 原生技能')}>
              {nativeSkills.map((sk) => (
                <option key={sk.id} value={'codex:' + sk.id}>
                  {sk.name}
                </option>
              ))}
            </optgroup>
          )}
          {currentSkill?.kind === 'codex' && !nativeSkills.some((s) => s.id === currentSkill.id) && (
            <option value={'codex:' + currentSkill.id}>
              {currentSkill.name} · {tr('已保存')}
            </option>
          )}
          <option value="@text">{tr('自定义或导入 SKILL.md')}</option>
        </select>
      </label>
      {currentSkill?.kind === 'text' && (
        <div className="grid">
          <label>
            {tr('技能名称')}
            <input
              required
              maxLength={120}
              value={currentSkill.name}
              onChange={(e) => change('skill', { ...currentSkill, name: e.target.value })}
            />
          </label>
          <label>
            {tr('技能说明')}
            <textarea
              required
              maxLength={24000}
              value={currentSkill.text}
              onChange={(e) => change('skill', { ...currentSkill, text: e.target.value })}
            />
          </label>
          <label>
            {tr('导入技能说明')}
            <input
              type="file"
              accept=".md,.markdown,.txt,text/plain,text/markdown"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  if (f.size > 96000) throw Error('技能说明过长');
                  const t = await f.text();
                  if (!t.trim() || t.length > 24000) throw Error('技能说明为空或超过 24000 字符');
                  const name =
                    t
                      .match(/^---\r?\n[\s\S]{0,1800}?^name:\s*([^\r\n]+)$/m)?.[1]
                      ?.trim()
                      .replace(/^["']|["']$/g, '') ?? f.name;
                  change('skill', { kind: 'text', name: name.slice(0, 120), text: t });
                  fail('');
                } catch (err) {
                  fail(String(err));
                }
              }}
            />
          </label>
          <small>{tr('所选说明将作为本次模型输入。')}</small>
          {fileError && <span role="alert">{fileError}</span>}
        </div>
      )}
      <label>
        {tr('本次计划目标')}
        <textarea
          maxLength={4000}
          rows={2}
          value={value.goal ?? ''}
          placeholder={inherit?.goal ?? tr('本回合要交付什么，怎样算完成？')}
          onChange={(e) => change('goal', e.target.value || undefined)}
        />
      </label>
      {inherit?.goal && (
        <label className="row">
          <input
            type="checkbox"
            style={{ width: 'auto' }}
            checked={value.goal === null}
            onChange={(e) => change('goal', e.target.checked ? null : undefined)}
          />
          {tr('本次清除继承的计划目标')}
        </label>
      )}
      <details className="call-advanced" onToggle={(e) => setAdvanced(e.currentTarget.open)}>
        <summary {...help('查看原生会话选项、工具权限和目录读取状态。')}>{tr('更多执行选项')}</summary>
        <div className="grid">
          {provider === 'codex' && (tiers.length > 0 || value.serviceTier) && (
            <label>
              {tr('服务档位')}
              <select
                value={value.serviceTier ?? ''}
                onChange={(e) => change('serviceTier', e.target.value || undefined)}
              >
                <option value="">{inheritText(inherit?.serviceTier)}</option>
                {tiers.map((t) => (
                  <option key={t.id} value={t.id} title={t.description}>
                    {t.name}
                  </option>
                ))}
                {value.serviceTier && !tiers.some((t) => t.id === value.serviceTier) && (
                  <option value={value.serviceTier}>
                    {value.serviceTier} · {tr('已保存，等待核验')}
                  </option>
                )}
              </select>
            </label>
          )}
          {provider === 'codex' && !!catalog.data?.permissionProfiles?.length && (
            <details>
              <summary>{tr('原生权限配置')}</summary>
              {catalog.data.permissionProfiles.map((x) => (
                <div className="listrow" key={x.id}>
                  <span>{x.id}</span>
                  <small>{x.allowed ? tr('执行器允许') : tr('执行器限制')}</small>
                </div>
              ))}
              <small>{tr('任务目录的权限在成员工作目录中选择。')}</small>
            </details>
          )}

          {provider !== 'codex' && (
            <div className="twocol">
              <label>
                {tr('协作工具连接方式')}
                <select
                  value={value.toolTransport ?? ''}
                  onChange={(e) => change('toolTransport', e.target.value || undefined)}
                >
                  <option value="">{inheritText(inherit?.toolTransport)}</option>
                  <option value="stdio">stdio</option>
                  {(supportsHttp || value.toolTransport === 'http') && (
                    <option value="http">MCP HTTP</option>
                  )}
                  {(supportsSse || value.toolTransport === 'sse') && (
                    <option value="sse">MCP SSE</option>
                  )}
                </select>
              </label>
              <label>
                {tr('原生工具请求')}
                <select
                  value={value.permissionMode ?? ''}
                  onChange={(e) => change('permissionMode', e.target.value || undefined)}
                >
                  <option value="">{inheritText(inherit?.permissionMode)}</option>
                  <option value="workbench">{tr('只处理工作台协作工具')}</option>
                  <option value="ask">{tr('收到请求时由我逐项决定')}</option>
                </select>
              </label>
            </div>
          )}
          {sessionHandle && options?.currentModel && (
            <small>
              {tr('选项会话当前模型')} · {options.currentModel}
            </small>
          )}
          {sessionHandle && !nativeAligned && (
            <small>{tr('同步此模型后查看它的原生选项。')}</small>
          )}
          <NativeFields
            options={nativeAligned ? (options?.nativeOptions ?? []) : []}
            disabled={reading}
            value={value}
            inherit={inherit}
            set={(next) => {
              set(next);
              const native = Object.fromEntries(
                Object.entries(next.native ?? {}).filter(
                  ([id, v]) => v !== null && v !== value.native?.[id],
                ),
              );
              if (sessionHandle && Object.keys(native).length)
                void loadOptions({ optionSession: sessionHandle, model: targetModel, native });
            }}
          />
          <div className="actions">
            {(provider === 'codex' || provider === 'google') && !sessionHandle && (
              <button
                type="button"
                disabled={reading || catalog.isFetching}
                {...help('重新读取当前账号可用的模型和技能。', '正在读取模型列表，请稍候。')}
                onClick={() => loadOptions({ refresh: true })}
              >
                {tr('刷新模型与技能')}
              </button>
            )}
            {provider !== 'codex' && (
              <button
                type="button"
                disabled={reading}
                {...help('查看执行器对所选模型提供的原生选项。', '正在读取模型列表，请稍候。')}
                onClick={() =>
                  loadOptions(
                    sessionHandle
                      ? { optionSession: sessionHandle, model: targetModel }
                      : { openOptionSession: true, model: actualModel || undefined },
                  )
                }
              >
                {sessionHandle ? tr('同步原生可选项') : tr('读取原生选项（建 1 个空会话，0 次推理）')}
              </button>
            )}
            {sessionHandle && (
              <button
                type="button"
                disabled={reading}
                {...help('关闭用于读取选项的空会话。', '正在读取模型列表，请稍候。')}
                onClick={async () => {
                  read(true);
                  catalogFail('');
                  try {
                    await api('call-options/close', {
                      method: 'POST',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ optionSession: sessionHandle }),
                    });
                    client.setQueryData<CallCatalog | null>(optionKey, (current) =>
                      current?.optionSession === sessionHandle
                        ? { ...current, optionSession: undefined, source: '上次原生会话读回' }
                        : current,
                    );
                  } catch (err) {
                    catalogFail((err as Error).message);
                  } finally {
                    read(false);
                  }
                }}
              >
                {tr('关闭选项会话')}
              </button>
            )}
          </div>
          {options?.checked && (
            <small>
              {tr(options.source)} · {new Date(options.checked).toLocaleTimeString()}
            </small>
          )}
          <ExecutorOptions provider={provider} />
        </div>
      </details>
      {catalogError && <small role="alert">{catalogError}</small>}
      {catalog.isFetching ? (
        <small>{tr('正在读取执行器选项…')}</small>
      ) : catalog.data?.warning || catalog.error ? (
        <small>{catalog.data?.warning ?? tr('目录暂不可用，仍可手动填写模型。')}</small>
      ) : null}
    </fieldset>
  );
}
export function ModelPicker({ member, caption, close, choose, blocked, value, ...editor }: Omit<Props, 'quick' | 'showEffort' | 'set'> & {
  member: string;
  caption: string;
  close: () => void;
  choose: (value: CallSettings) => boolean | Promise<boolean>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(value);
  const panel = useRef<HTMLFormElement>(null);
  const reason = blocked ?? (saving ? '正在保存模型，请稍候。' : undefined);
  return <Modal title={tr('选择模型')} kind="model-picker" close={close}>
    <form className="form" ref={panel} onSubmit={async e => {
        e.preventDefault();
        if (reason) return;
        setSaving(true);
        setError('');
        try {
          const saved = await choose(draft);
          if (!panel.current) return;
          if (saved) close();
          else setError(tr('模型设置未能保存。请核对任务状态后再试。'));
        } catch (err) {
          if (panel.current) setError((err as Error).message);
        } finally { if (panel.current) setSaving(false); }
      }}>
      <div className="model-picker-member"><strong>{member}</strong><small>{tr(caption)}</small></div>
      <CallEditor {...editor} quick showEffort value={draft} blocked={reason} set={setDraft}/>
      {error && <p role="alert" className="notice">{error}</p>}
      <div className="actions push">
        <button type="submit" className="primary" disabled={!!reason}
          {...help('应用弹窗中选定的模型和推理档位。',reason)}>{tr('应用')}</button>
      </div>
    </form>
  </Modal>;
}

export function MemberCalls({
  member,
  profile,
  onChange,
  workspace,
}: {
  member: R;
  profile: CallProfile;
  onChange: (p: CallProfile) => void;
  workspace?: string;
}) {
  const [stage, choose] = useState<Stage | 'defaults'>('defaults');
  const ordered = [...new Set([...Object.keys(profile.rules), ...Object.keys(stages)])] as Stage[];
  return (
    <div className="grid call-settings">
      <label>
        {tr('配置哪次调用')}
        <select
          aria-label={tr('配置哪次调用')}
          value={stage}
          onChange={(e) => choose(e.target.value as Stage | 'defaults')}
        >
          <option value="defaults">{tr('成员默认')}</option>
          {ordered.map((k) => (
            <option key={k} value={k}>
              {tr(stages[k])}
              {profile.rules[k] ? ' · ' + tr('已配置') : ''}
            </option>
          ))}
        </select>
      </label>
      <CallEditor
        accountProfile={member.accountProfile ?? member.spec?.accountProfile}
        key={member.provider + stage}
        provider={member.provider}
        workspace={workspace}
        value={stage === 'defaults' ? profile.defaults : (profile.rules[stage] ?? {})}
        inherit={stage === 'defaults' ? undefined : profile.defaults}
        set={(value) => {
          if (stage === 'defaults') onChange({ ...profile, defaults: value });
          else {
            const rules = { ...profile.rules };
            if (Object.keys(value).length) rules[stage] = value;
            else delete rules[stage];
            onChange({ ...profile, rules });
          }
        }}
      />
    </div>
  );
}
export function NextCall({
  member,
  value,
  set,
  workspace,
}: {
  member: R | undefined;
  value: CallSettings;
  set: (v: CallSettings) => void;
  workspace?: string;
}) {
  const [expanded, toggle] = useState(false);
  if (!member) return null;
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        {tr('仅这条消息的调用设置')}
        {Object.keys(value).length ? ' · ' + tr('已配置') : ''}
      </summary>
      {expanded && (
        <CallEditor
          accountProfile={member.spec.accountProfile}
          key={member.id}
          provider={member.spec.provider}
          workspace={workspace}
          value={value}
          inherit={profileFor(memberProfile(member.spec), 'human')}
          set={set}
        />
      )}
    </details>
  );
}
