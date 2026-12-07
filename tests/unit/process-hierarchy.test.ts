import { it, expect } from 'vitest';
import { processHierarchy } from '../../packages/domain/process-hierarchy.ts';
const root = { id: 'root', parent: null, kind: 'team', spec: { strategy: 'coordinator' } };
const guide = { id: 'guide', parent: 'root', kind: 'agent', spec: { key: 'gemini' } };
const worker = { id: 'worker', parent: 'root', kind: 'agent', spec: { key: 'codex', reviewer: 'gemini' } };
it('指导者位于上一层，执行者缩进一层；真实派单记录与配置关系分别保留', () => {
  const planned = processHierarchy([root, guide, worker], 'root');
  expect(planned.map(r => [r.run, r.parent, r.depth, r.basis, r.requestCount])).toEqual([['guide', 'root', 0, 'contains', 0], ['worker', 'guide', 1, 'reviewer', 0]]);
  const actual = processHierarchy([root, guide, worker], 'root', [{ sender: 'guide', recipient: 'worker', event: 'request-event' }]);
  expect(actual[1]).toMatchObject({ parent: 'guide', basis: 'reviewer', requestEvent: 'request-event', requestCount: 1 });
});
it('并列成员不会因模型名称或先后顺序变成上下级；真实同组请求可以建立派单关系', () => {
  const parallel = { ...root, spec: { strategy: 'parallel' } }, independent = { ...worker, spec: { key: 'codex' } };
  expect(processHierarchy([parallel, guide, independent], 'root').map(r => r.depth)).toEqual([0, 0]);
  expect(processHierarchy([parallel, guide, independent], 'root', [{ sender: 'guide', recipient: 'worker', event: 'request' }])[1]).toMatchObject({ depth: 1, basis: 'request' });
});
it('相互复核或反向请求不会画成环，嵌套团队保留真正的包含关系', () => {
  const circularGuide = { ...guide, spec: { key: 'gemini', reviewer: 'codex' } };
  const result = processHierarchy([root, circularGuide, worker], 'root', [{ sender: 'guide', recipient: 'worker', event: 'request' }]);
  expect(result).toHaveLength(2); expect(result.map(r => r.depth).sort()).toEqual([0, 1]);
  const team = { id: 'nested', parent: 'root', kind: 'team', spec: { strategy: 'parallel' } };
  const grouped = processHierarchy([{ ...root, spec: { strategy: 'parallel' } }, team, { ...guide, parent: 'nested' }, { ...worker, parent: 'nested' }], 'root');
  expect(grouped.map(r => [r.run, r.parent, r.depth])).toEqual([['nested', 'root', 0], ['guide', 'nested', 1], ['worker', 'guide', 2]]);
});
