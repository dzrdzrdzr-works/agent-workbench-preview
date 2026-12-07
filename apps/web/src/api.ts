import { executors as executorCatalog } from '../../../packages/contracts/executors.ts';
export type RecordData = Record<string, any>;
export async function api(path: string, init?: RequestInit) {
  const response = await fetch('/api/' + path, init);
  const data = await response.json();
  if (!response.ok) throw Object.assign(Error(data.message ?? '本地服务连接失败'), { code: data.code });
  return data;
}
export function command(
  action: string,
  data: RecordData,
  expected: number,
  key: string = crypto.randomUUID(),
) {
  return api('command', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify({ action, data, expected }),
  });
}
export const statusText: Record<string, string> = {
  copied:'已抄送', included:'已带入回合',
  draft: '待启动',
  queued: '排队中',
  leased: '准备投递',
  running: '执行中',
  accepted: '已验收',
  processing: '正在处理',
  processed: '已处理',
  waiting_input: '等待消息',
  waiting_dependency: '等待依赖',
  waiting_trigger: '等待触发',
  succeeded: '已交付',
  failed: '失败',
  cancelled: '已停止',
  stopping: '正在停止',
  paused: '暂停分发',
  unknown: '待核对',
  approval: '等待批准',
  rework: '需要返工',
  published: '已发布',
  rejected: '已拒绝',
  replied: '已有回复',
  waiting: '待唤醒',
  completed: '已完成',
};
export const strategies: Record<string, string> = {
  manual: '逐个派发',
  sequence: '顺序接力',
  parallel: '并行分工',
  dependency: '依赖调度',
  coordinator: '协调成员派发',
  review: '有界交叉复核',
};
export const triggers: Record<string, string> = {
  manual: '手动启动',
  task: '任务到达',
  message: '定向消息到达',
  dependency: '前置产物验收',
  time: '定时触发',
};
export const executors: Record<string, string> = Object.fromEntries(
  Object.entries(executorCatalog).map(([id, e]) => [id, e.label]),
);
export const formatTime = (value: string) =>
  new Date(value).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
