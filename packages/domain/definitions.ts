import { Store, id, requireThat, type Row } from '../storage/store.ts';
import { word, freezeMember, acyclic } from './contract.ts';
import { validateSchema } from '../tools/artifacts.ts';
export function publishDefinition(s: Store, args: Row) {
  const kind = args.kind;
  requireThat(['team', 'agent', 'responsibility'].includes(kind), 'INVALID', '定义类型无效');
  const key = args.id ?? id(),
    prev = s.one('SELECT * FROM definitions WHERE id=? ORDER BY version DESC LIMIT 1', key);
  requireThat(!prev || prev.kind === kind, 'CONFLICT', '定义类型不能更改');
  requireThat(!prev || args.version === prev.version, 'STALE_VERSION', '定义已经更新');
  const body = { ...args.body, name: word(args.body?.name, '名称', 100) } as Row;
  if (kind === 'team') {
    requireThat(
      body.members?.length > 0 && body.members.length <= 32,
      'INVALID',
      '团队需要 1–32 个成员',
    );
    acyclic(
      body.members.map((m: Row) => m.key),
      body.members.flatMap((m: Row) => (m.needs ?? []).map((n: string) => [m.key, n])),
    );
    function visit(team: Row, path: string[]) {
      for (const m of team.members) {
        if (m.teamId) {
          requireThat(!path.includes(m.teamId) && path.length < 3, 'CYCLE', '团队循环或嵌套超过 3 层');
          const linked = s.need(
            "SELECT body FROM definitions WHERE id=? AND kind='team' ORDER BY version DESC LIMIT 1",
            m.teamId,
          );
          visit(JSON.parse(linked.body), [...path, m.teamId]);
        } else {
          freezeMember(m, team);
          if (m.definitionId) s.need('SELECT id FROM definitions WHERE id=?', m.definitionId);
        }
      }
    }
    visit(body, [key]);
  } else if (kind === 'agent') freezeMember({ ...body, key: body.key ?? 'member' });
  if (body.schema) {
    try {
      validateSchema(body.schema, {});
    } catch {
      throw Error('输出 schema 无效');
    }
  }
  const version = (prev?.version ?? 0) + 1;
  s.exec('INSERT INTO definitions VALUES(?,?,?,?)', key, version, kind, JSON.stringify(body));
  s.event('definition.published', {}, { definition: key, kind, name: body.name, version });
  return { id: key, version };
}
