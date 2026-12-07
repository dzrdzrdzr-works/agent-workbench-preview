import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api, type RecordData as R } from './api.ts';
import { tr } from './locale.ts';
import { capabilityLabels } from '../../../packages/contracts/capabilities.ts';
import type { CallSettings, NativeOption, NativeValue } from '../../../packages/contracts/calls.ts';

export function useExecutor(provider: string, enabled = true) {
  return useQuery<R>({
    queryKey: ['executor', provider],
    queryFn: () => api('executors/' + provider),
    enabled,
    staleTime: 25000,
    retry: false,
  });
}
export function ExecutorOptions({ provider, open = false }: { provider: string; open?: boolean }) {
  const [shown, set] = useState(open),
    q = useExecutor(provider, shown),
    [refreshing, busy] = useState(false),
    [fail, error] = useState('');
  const record = q.data;
  return (
    <details open={shown} onToggle={(e) => set(e.currentTarget.open)} className="executor-details">
      <summary>{tr('实时能力与边界')}</summary>
      {shown && (
        <div className="grid">
          <div className="actions push">
            <small>
              {record?.checked
                ? tr('最近读取') + ' · ' + new Date(record.checked).toLocaleTimeString()
                : tr('正在握手…')}
            </small>
            <button
              type="button"
              disabled={refreshing || q.isFetching}
              data-disabled-reason={tr('正在检测执行器，请稍候。')}
              onClick={async () => {
                busy(true);
                error('');
                try {
                  await api('executors/' + provider + '?refresh=1');
                  await q.refetch();
                } catch (e) {
                  error((e as Error).message);
                } finally {
                  busy(false);
                }
              }}
            >
              <RefreshCw size={15} />
              {tr('重新检测能力')}
            </button>
          </div>
          {fail || q.error ? <small role="alert">{fail || q.error?.message}</small> : null}
          {record && (
            <>
              <p>
                {record.executor} · {record.version || tr('未安装')} ·{' '}
                {record.evidence?.protocol ?? tr('未协商协议')}
              </p>
              <small>{record.auth}</small>{record.evidence?.scope&&<small>{record.evidence.scope}</small>}
              {record.evidence?.authMethods?.length > 0 && (
                <p className="muted">
                  {tr('原生认证方式')} · {record.evidence.authMethods.map((x: R) => x.name).join(' · ')}
                </p>
              )}
              {record.evidence?.features?.length > 0 && (
                <dl className="capability-grid">
                  {record.evidence.features.map((f: R) => (
                    <div key={f.id} className="listrow">
                      <dt>{tr(capabilityLabels[f.id] ?? f.id)}</dt>
                      <dd title={f.source}>
                        {tr(
                          f.state === 'ready'
                            ? '已读取'
                            : f.state === 'declared'
                              ? '协议声明'
                              : f.state === 'missing'
                                ? '当前未提供'
                                : '待核验',
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <small>
                {provider === 'codex'
                  ? tr('目录写入由 Codex 实际沙箱确认。')
                  : tr('项目目录授权与原生工具权限分别显示。')}
              </small>
            </>
          )}
        </div>
      )}
    </details>
  );
}

export function NativeFields({
  options,
  disabled,
  value,
  inherit,
  set,
}: {
  options: NativeOption[];
  disabled?: boolean;
  value: CallSettings;
  inherit?: CallSettings;
  set: (next: CallSettings) => void;
}) {
  const stale = Object.keys(value.native ?? {}).filter((k) => !options.some((o) => o.id === k));
  const choose = (id: string, v: NativeValue | null | undefined) => {
    const native = { ...value.native };
    if (v === undefined) delete native[id];
    else native[id] = v;
    set({ ...value, native });
  };
  if (!options.length && !stale.length) return null;
  return (
    <div className="grid">
      <div className="native-options">
        {options.map((o) => {
          const selected = value.native?.[o.id],
            inherited = inherit?.native?.[o.id],
            known = o.type === 'boolean' || o.choices.some((c) => c.id === selected);
          const encoded =
            selected === undefined
              ? 'inherit'
              : selected === null
                ? 'native-default'
                : JSON.stringify(selected);
          return (
            <label key={o.id}>
              {o.name}
              <select
                disabled={disabled}
                data-disabled-reason={tr('正在读取模型列表，请稍候。')}
                value={encoded}
                onChange={(e) => {
                  const v = e.target.value;
                  choose(
                    o.id,
                    v === 'inherit' ? undefined : v === 'native-default' ? null : JSON.parse(v),
                  );
                }}
              >
                <option value="inherit">
                  {tr(inherit ? '继承成员设置' : '执行器默认')}
                  {inherited !== undefined && inherited !== null ? ' · ' + inherited : ''}
                </option>
                {inherit && <option value="native-default">{tr('会话默认')}</option>}
                {o.type === 'boolean' ? (
                  <>
                    <option value="true">{tr('开启')}</option>
                    <option value="false">{tr('关闭')}</option>
                  </>
                ) : (
                  o.choices.map((c) => (
                    <option
                      key={c.id}
                      value={JSON.stringify(c.id)}
                      disabled={c.disabled}
                      title={c.description}
                    >
                      {c.name}
                      {c.disabled ? ' · ' + tr('超出权限边界') : ''}
                    </option>
                  ))
                )}
                {selected !== undefined && selected !== null && !known && (
                  <option value={encoded}>
                    {String(selected)} · {tr('已保存，等待核验')}
                  </option>
                )}
              </select>
              <small>
                {tr('执行器当前值')} · {String(o.current)}
                {o.description ? ' · ' + o.description : ''}
              </small>
            </label>
          );
        })}
      </div>
      {stale.map((id) => (
        <div className="actions push" key={id}>
          <small>
            {id} · {String(value.native?.[id])} · {tr('已保存，等待核验')}
          </small>
          <button type="button" onClick={() => choose(id, undefined)}>
            {tr('清除此设置')}
          </button>
        </div>
      ))}
    </div>
  );
}
