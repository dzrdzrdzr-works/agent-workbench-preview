import { RecordView } from './RecordView.tsx';
import { tr } from './locale.ts';
import React, { useMemo, useState } from 'react';
import { ReactFlow, Background, Controls, MarkerType, Position } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Clock3, GitBranch, History, Search } from 'lucide-react';
import { factEdges, layout, type TraceRecord } from '../../../packages/domain/trace.ts';
import { formatTime, type RecordData as R } from './api.ts';
const names: Record<string, string> = {
  'task.created': '创建任务',
  'task.started': '启动任务',
  'task.bound': '绑定成员',
  'message.persisted': '消息投递',
  'turn.prepared': '准备输入',
  'session.created': '建立会话',
  'session.resumed': '恢复原会话',
  'turn.dispatched': '发出请求',
  'provider.accepted': '执行器已接受',
  'provider.permission': '权限决定',
  'tool.called': '调用工具',
  'tool.receipt': '工具回执',
  'tool.denied': '工具拒绝',
  'progress.reported': '进度更新',
  'artifact.version': '产物版本',
  'validation.checked': '检查结果',
  'turn.completed': '回合结束',
  'team.collected': '团队归集',
  'validator.executed': '运行基线',
  'approval.recorded': '复核决定',
  'sharing.authorized': '授权共享',
  'run.paused': '暂停分发',
  'run.resumed': '恢复分发',
  'turn.unknown': '结果待核对',
  'turn.failed': '执行失败',
};
export function ActivityView({
  state,
  root,
  initial,
  onBranch,
}: {
  state: R;
  root?: R;
  initial?: string;
  onBranch?: (id: string) => void;
}) {
  const [tab, setTab] = useState(initial ?? 'timeline'),
    [focus, select] = useState(''),
    [full, expand] = useState(false),
    [collapsed, fold] = useState(false),
    [member, setMember] = useState(''),
    [filter, setFilter] = useState(''),
    [upto, limit] = useState<number | null>(null),
    [density, setDensity] = useState('period'),
    [zoom, setZoom] = useState(1);
  const runs: R[] = state.runs.filter((r: R) => r.root === root?.id),
    events: R[] = state.events.filter((e: R) => e.root === root?.id);
  const cursor = upto ?? events.at(-1)?.seq ?? 0;
  const visible = events.filter((e) => e.seq <= cursor),
    selected = visible.find((e) => e.id === focus) ?? visible.at(-1);
  const [edge, edgeSelect] = useState<{ source: string; target: string } | null>(null);
  const byRun = (id: string) => runs.find((r) => r.id === id)?.name ?? '工作区';
  const filtered = visible.filter(
    (e) =>
      (!member || member === e.run) &&
      (!filter || (names[e.type] ?? e.type).includes(filter) || e.id.includes(filter)),
  );
  const allEdges = useMemo(() => factEdges(visible as TraceRecord[]), [visible]);
  const facts = full
    ? filtered
    : filtered.filter(
        (e) =>
          e.id === selected?.id ||
          allEdges.some(
            (x) =>
              (x.source === selected?.id && x.target === e.id) ||
              (x.target === selected?.id && x.source === e.id),
          ),
      );
  const planRuns = collapsed ? runs.filter((r) => r.parent === root?.id || r.id === root?.id) : runs;
  const nodes =
    tab === 'plan'
      ? planRuns.map((r) => ({ id: r.id, label: r.name + ' · 配置' }))
      : facts.map((e) => ({ id: e.id, label: '#' + e.seq + ' ' + (names[e.type] ?? e.type) }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = (
    tab === 'plan'
      ? [
          ...planRuns
            .filter((r) => r.parent)
            .map((r) => ({ source: r.parent, target: r.id, id: 'team-' + r.id })),
          ...state.dependencies.map((d: R) => ({
            source: d.needs,
            target: d.run,
            id: 'dep-' + d.needs + d.run,
          })),
        ]
      : allEdges
  ).filter((e) => ids.has(e.source) && ids.has(e.target));
  const positions = layout(nodes, edges).map((n) => ({
    ...n,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    style: {
      borderColor: n.id === selected?.id ? 'var(--brand)' : 'var(--line)',
      background: 'var(--paper)',
      color: 'var(--ink)',
      borderRadius: 10,
      fontSize: 14,
      width: 180,
    },
  }));
  const start = Date.parse(visible[0]?.observed ?? '') || 0,
    end = Date.parse(visible.at(-1)?.observed ?? '') || start + 1,
    range = Math.max(1, end - start);
  const showEvent = (id: string) => {
    select(id);
    edgeSelect(null);
  };
  const eDetails = (e: R) => ({
    事件: e.id,
    类型: e.type,
    运行: e.run,
    会话: e.session,
    回合: e.turn,
    世代: e.generation,
    合同: e.contract,
    提交顺序: e.seq,
    观察时间: e.observed,
    来源时间: e.source,
    内容: e.body,
    父事件: e.parents,
  });
  if (!root)
    return (
      <div className="panel empty">
        <Clock3 />
        <h2>{tr('暂无运行活动')}</h2>
        <p>{tr('启动任务后可查看时间线和实际数据传递。')}</p>
      </div>
    );
  return (
    <div className="grid activity-view">
      <div className="tabs">
        {Object.entries({
          timeline: '时间线',
          plan: '计划图',
          actual: '实际因果图',
          replay: '历史重放',
        }).map(([k, v]) => (
          <button
            className={tab === k ? 'on' : ''}
            key={k}
            onClick={() => {
              setTab(k);
              edgeSelect(null);
              if (k !== 'replay') limit(null);
            }}
          >
            {k === 'timeline' ? (
              <Clock3 size={14} />
            ) : k === 'replay' ? (
              <History size={14} />
            ) : (
              <GitBranch size={14} />
            )}{' '}
            {tr(v)}
          </button>
        ))}
      </div>
      <div className="toolbar">
        <select aria-label={tr('成员筛选')} value={member} onChange={(e) => setMember(e.target.value)}>
          <option value="">{tr('全部成员')}</option>
          {runs.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <Search size={15} />
        <input
          aria-label={tr('定位事件')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={tr('查找事件或 ID')}
        />
        {tab === 'actual' && (
          <button onClick={() => expand(!full)}>{full ? tr('只看一跳') : tr('展开全部事实')}</button>
        )}
        {tab === 'plan' && (
          <button onClick={() => fold(!collapsed)}>
            {collapsed ? tr('展开子团队') : tr('折叠子团队')}
          </button>
        )}
      </div>
      {tab === 'plan' || tab === 'actual' ? (
        <div className="panel graph">
          <ReactFlow
            key={[root.id, tab, full, collapsed, tab === 'actual' && !full ? selected?.id : ''].join(
              '-',
            )}
            nodes={positions}
            edges={edges.map((e) => ({
              ...e,
              markerEnd: { type: MarkerType.ArrowClosed },
              interactionWidth: 18,
              style: { stroke: '#548e77' },
            }))}
            fitView
            nodesDraggable={false}
            nodesConnectable={false}
            onNodeClick={(_, n) => {
              if (tab === 'actual') showEvent(n.id);
              else {
                const actual = visible.find((e) => e.run === n.id && e.type === 'task.bound');
                if (actual) showEvent(actual.id);
              }
            }}
            onEdgeClick={(_, e) => edgeSelect({ source: e.source, target: e.target })}
          >
            <Background gap={18} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      ) : (
        <>
          {tab === 'replay' ? (
            <div className="panel pad grid">
              <b>
                {tr('历史游标 · #')}
                {cursor}
              </b>
              <input
                aria-label={tr('回放游标')}
                type="range"
                min={events[0]?.seq ?? 0}
                max={events.at(-1)?.seq ?? 0}
                value={cursor}
                onChange={(e) => limit(Number(e.target.value))}
              />
              <small>
                {tr('只读历史 ·')}
                {visible.length}
                {tr('条已提交事件')}
              </small>
              {selected && onBranch && (
                <button onClick={() => onBranch(selected.id)}>{tr('从此记录分支重跑')}</button>
              )}
            </div>
          ) : (
            <div className="panel pad">
              <div className="actions push">
                <h3>{tr('成员泳道')}</h3>
                <div className="actions">
                  <button onClick={() => setDensity(density === 'period' ? 'message' : 'period')}>
                    {density === 'period' ? tr('切换消息事件') : tr('切换工作时段')}
                  </button>
                  <button onClick={() => setZoom(zoom === 1 ? 2 : 1)}>
                    {tr('缩放')}
                    {zoom}×
                  </button>
                </div>
              </div>
              <div className="scroller">
                <div style={{ minWidth: zoom * 100 + '%' }}>
                  {runs
                    .filter((r) => (!member || r.id === member) && r.kind === 'agent')
                    .map((r) => {
                      const lane = visible.filter((e) => e.run === r.id);
                      const points =
                        density === 'period'
                          ? lane.filter((e) => e.type === 'turn.dispatched')
                          : lane.filter(
                              (e) => e.type === 'message.persisted' || e.type === 'tool.called',
                            );
                      return (
                        <div className="lane" key={r.id}>
                          <span>{r.name}</span>
                          <div className="laneTrack">
                            {points.map((e) => {
                              const after =
                                density === 'period'
                                  ? lane.find(
                                      (x) =>
                                        x.turn === e.turn &&
                                        [
                                          'turn.completed',
                                          'turn.failed',
                                          'turn.cancelled',
                                          'turn.unknown',
                                        ].includes(x.type),
                                    )
                                  : null;
                              const observed = Date.parse(e.observed),
                                width = after
                                  ? Math.max(1, ((Date.parse(after.observed) - observed) * 100) / range)
                                  : 0.8;
                              return (
                                <button
                                  key={e.id}
                                  aria-label={r.name + ' ' + (names[e.type] ?? e.type) + ' ' + e.seq}
                                  className={'segment ' + (selected?.id === e.id ? 'selected' : '')}
                                  title={formatTime(e.observed) + ' ' + (names[e.type] ?? e.type)}
                                  style={{
                                    left: Math.min(99, ((observed - start) * 100) / range) + '%',
                                    width: Math.min(width, 100) + '%',
                                  }}
                                  onClick={() => showEvent(e.id)}
                                />
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
              <small>
                {formatTime(new Date(start).toISOString())} — {formatTime(new Date(end).toISOString())}
              </small>
            </div>
          )}
          <div className="panel scroller event-ledger">
            {[...filtered].reverse().map((e) => (
              <button className={'event-entry'+(selected?.id===e.id?' current':'')} key={e.id} onClick={()=>showEvent(e.id)}>
                <time>{formatTime(e.observed)}</time><strong>{names[e.type] ?? e.type}</strong>
                <small>{byRun(e.run)}</small><span>#{e.seq}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {edge ? (
        <div className="panel pad grid">
          <h3>{tab === 'plan' ? tr('配置依赖或成员关系') : tr('实际因果引用')}</h3>
          <pre>
            {JSON.stringify(
              tab === 'plan'
                ? { 起点: byRun(edge.source), 终点: byRun(edge.target) }
                : [edge.source, edge.target].map((id) => eDetails(visible.find((e) => e.id === id)!)),
              null,
              2,
            )}
          </pre>
        </div>
      ) : (
        selected && (
          <details className="panel pad" open>
            <summary>
              {tr('记录详情 · #')}
              {selected.seq} {names[selected.type] ?? selected.type}
            </summary>
            <RecordView value={eDetails(selected)}/>
            {selected.turn && (
              <details>
                <summary>{tr('实际输入与会话')}</summary>
                <pre>
                  {JSON.stringify(state.turns.find((t: R) => t.id === selected.turn)?.manifest, null, 2)}
                </pre>
              </details>
            )}
          </details>
        )
      )}
    </div>
  );
}
