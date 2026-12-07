export type TraceRecord = {
  id: string;
  seq: number;
  type: string;
  parents: string[];
  run?: string;
  observed: string;
};
export function factEdges(events: TraceRecord[]) {
  const ids = new Set(events.map((e) => e.id));
  return events.flatMap((e) =>
    e.parents.filter((p) => ids.has(p)).map((p) => ({ id: p + '>' + e.id, source: p, target: e.id })),
  );
}
export function layout(
  nodes: { id: string; label: string }[],
  edges: { source: string; target: string }[],
) {
  const ids = new Set(nodes.map((n) => n.id)),
    levels = new Map<string, number>(),
    rows = new Map<number, number>();
  const parents = new Map<string, string[]>();
  for (const e of edges)
    if (ids.has(e.source) && ids.has(e.target)) {
      const list = parents.get(e.target) ?? [];
      list.push(e.source);
      parents.set(e.target, list);
    }
  function level(id: string, active: Set<string>): number {
    if (levels.has(id)) return levels.get(id)!;
    if (active.has(id)) return 0;
    active.add(id);
    const prev = parents.get(id) ?? [];
    const n = prev.length ? 1 + Math.max(...prev.map((p) => level(p, active))) : 0;
    active.delete(id);
    levels.set(id, n);
    return n;
  }
  return nodes.map((n) => {
    const col = level(n.id, new Set());
    const row = rows.get(col) ?? 0;
    rows.set(col, row + 1);
    return { id: n.id, position: { x: col * 235, y: row * 81 }, data: { label: n.label } };
  });
}
