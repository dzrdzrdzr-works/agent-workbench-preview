import { it, expect } from 'vitest';
import { factEdges, layout } from '../../packages/domain/trace.ts';
it('事实关系只取显式父引用，乱序时间和相邻无关事件不成边', () => {
  const events = [
    { id: 'a', seq: 1, type: 'message', parents: [], observed: '20' },
    { id: 'b', seq: 2, type: 'message', parents: [], observed: '01' },
    { id: 'c', seq: 3, type: 'turn', parents: ['a'], observed: '00' },
  ];
  const edges = factEdges(events);
  expect(edges).toEqual([{ id: 'a>c', source: 'a', target: 'c' }]);
  const nodes = layout(
    events.map((e) => ({ id: e.id, label: e.type })),
    edges,
  );
  expect(nodes[2].position.x).toBeGreaterThan(nodes[0].position.x);
});
