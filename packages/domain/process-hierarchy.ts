type Member = { id: string; parent: string | null; kind: string; spec: Record<string, any> };
type Request = { sender: string | null; recipient: string; event: string };
export type ProcessMemberLink = { run: string; parent: string; depth: number; basis: 'contains' | 'reviewer' | 'coordinator' | 'request'; requestEvent?: string; requestCount: number };

// This is a view of collaboration relationships, not a change to runtime ownership or authority.
export function processHierarchy(runs: Member[], root: string, requests: Request[] = []): ProcessMemberLink[] {
  const members = runs.filter(r => r.id !== root), byId = new Map(runs.map(r => [r.id, r]));
  const links = new Map<string, ProcessMemberLink>(members.map(r => [r.id, { run: r.id, parent: r.parent && byId.has(r.parent) ? r.parent : root, depth: 0, basis: 'contains', requestCount: 0 }]));
  function assign(child: string, parent: string, basis: ProcessMemberLink['basis']) {
    if (!links.has(child) || !byId.has(parent) || child === parent) return;
    let current: string | undefined = parent;
    const seen = new Set<string>();
    while (current && current !== root) {
      if (current === child || seen.has(current)) return;
      seen.add(current); current = links.get(current)?.parent;
    }
    links.set(child, { ...links.get(child)!, parent, basis });
  }
  for (const member of members) {
    if (typeof member.spec.reviewer !== 'string') continue;
    const guide = members.find(candidate => candidate.parent === member.parent && candidate.spec.key === member.spec.reviewer);
    if (guide) assign(member.id, guide.id, 'reviewer');
  }
  for (const team of runs.filter(r => r.kind === 'team' && r.spec.strategy === 'coordinator')) {
    const children = members.filter(r => r.parent === team.id), guide = children[0];
    if (!guide) continue;
    for (const child of children.slice(1)) if (links.get(child.id)?.basis === 'contains') assign(child.id, guide.id, 'coordinator');
  }
  for (const request of requests) {
    const sender = request.sender ? byId.get(request.sender) : undefined, recipient = byId.get(request.recipient);
    if (!sender || !recipient || sender.kind !== 'agent' || recipient.kind !== 'agent' || sender.parent !== recipient.parent) continue;
    if (links.get(recipient.id)?.basis === 'contains') assign(recipient.id, sender.id, 'request');
    const link = links.get(recipient.id);
    if (link?.parent === sender.id) { link.requestEvent = request.event; link.requestCount++; }
  }
  const result: ProcessMemberLink[] = [], visited = new Set<string>();
  function visit(parent: string, depth: number) {
    for (const member of members) {
      const link = links.get(member.id)!;
      if (link.parent !== parent || visited.has(link.run)) continue;
      visited.add(link.run); result.push({ ...link, depth }); visit(link.run, depth + 1);
    }
  }
  visit(root, 0);
  return result;
}
