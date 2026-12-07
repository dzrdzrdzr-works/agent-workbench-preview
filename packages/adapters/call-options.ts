import { createHash } from 'node:crypto';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CallCatalog, CatalogModel, SkillChoice } from '../contracts/calls.ts';
import { excludedModel, type Provider } from '../contracts/executors.ts';
import { resolveCli, openCli, cliText, safeError } from './process.ts';
import { permittedModel } from './acp.ts';
import { Rpc } from './rpc.ts';

export async function codexModels(rpc: Rpc): Promise<CatalogModel[]> {
  const rows: CatalogModel[] = [],
    seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await rpc.request('model/list', { limit: 100, ...(cursor ? { cursor } : {}) });
    for (const m of page.data ?? [])
      if (!m.hidden && typeof m.id === 'string' && permittedModel(m.id, m.displayName)) {
        rows.push({
          id: m.id,
          name: m.displayName || m.id,
          efforts: (m.supportedReasoningEfforts ?? [])
            .map((e: any) => e.reasoningEffort)
            .filter((x: unknown) => typeof x === 'string'),
          defaultEffort: m.defaultReasoningEffort,
          isDefault: !!m.isDefault,
          defaultServiceTier:
            typeof m.defaultServiceTier === 'string' ? m.defaultServiceTier : undefined,
          serviceTiers: (m.serviceTiers ?? [])
            .filter((t: any) => typeof t.id === 'string')
            .map((t: any) => ({
              id: t.id,
              name: safeError(t.name ?? t.id),
              description: typeof t.description === 'string' ? safeError(t.description) : undefined,
            })),
          inputModalities: (m.inputModalities ?? []).filter((v: unknown) => typeof v === 'string'),
        });
      }
    cursor = page.nextCursor ?? undefined;
    if (cursor && seen.has(cursor)) throw Error('模型目录分页游标重复');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return rows;
}
export async function codexSkills(rpc: Rpc, cwd: string) {
  const result = await rpc.request('skills/list', { cwds: [cwd] });
  const offered = new Map<string, { id: string; name: string; path: string }>();
  for (const entry of result.data ?? [])
    for (const sk of entry.skills ?? []) {
      if (sk.enabled !== true || typeof sk.path !== 'string' || typeof sk.name !== 'string') continue;
      const id = createHash('sha256')
        .update(JSON.stringify([sk.name, sk.path]))
        .digest('hex');
      offered.set(id, { id, name: sk.name, path: sk.path });
    }
  return [...offered.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export async function nativeSkillInput(rpc: Rpc, cwd: string, skill: SkillChoice) {
  if (skill.kind !== 'codex') throw Error('需要 Codex 原生技能');
  const chosen = (await codexSkills(rpc, cwd)).find((s) => s.id === skill.id && s.name === skill.name);
  if (!chosen) throw Error('所选 Codex 技能已禁用、移动或不在本工作目录，未派发模型请求');
  return { type: 'skill', name: chosen.name, path: chosen.path };
}
export async function codexPermissions(rpc: Rpc, cwd: string):Promise<{id:string;allowed:boolean;description?:string}[]> {
  const result = await rpc.request('permissionProfile/list', { cwd, limit: 100 }, 12000);
  return (result?.data ?? [])
    .filter((v: any) => typeof v.id === 'string' && typeof v.allowed === 'boolean')
    .map((v: any) => ({
      id: v.id,
      allowed: v.allowed,
      description: typeof v.description === 'string' ? safeError(v.description) : undefined,
    }));
}
export function googleModels(output: string): CatalogModel[] {
  const byId = new Map<string, CatalogModel>();
  for (const line of output.split(/\r?\n/)) {
    const match = line.trim().match(/^(gemini-[a-z0-9._-]+)\s+(.+)$/i);
    if (!match || excludedModel(match[1])) continue;
    const variant = match[1].match(/^(.+)-(low|medium|high|xhigh|max|minimal)$/i);
    const id = variant?.[1] ?? match[1];
    const row = byId.get(id) ?? {
      id,
      name: variant ? match[2].replace(/\s*\([^()]+\)\s*$/, '') : match[2],
      efforts: [] as string[],
    };
    if (variant && !row.efforts.includes(variant[2])) row.efforts.push(variant[2]);
    byId.set(id, row);
  }
  const order = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  for (const m of byId.values()) m.efforts.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...byId.values()];
}
export async function readCatalog(
  provider: Provider,
  workspace?: string,
  signal?: AbortSignal,
): Promise<CallCatalog> {
  signal?.throwIfAborted();
  const empty: CallCatalog = {
    models: [],
    skills: [],
    source: '运行时协商',
    checked: new Date().toISOString(),
  };
  const cli = resolveCli(provider);
  if (!cli) return { ...empty, warning: '未找到执行器，可先保存配置' };
  if (provider === 'google') {
    try {
      const models = googleModels(await cliText(cli, ['models'], 25000, signal));
      return {
        ...empty,
        models,
        source: 'agy models',
        warning: models.length ? undefined : '此账户未返回可用 Gemini 模型',
      };
    } catch {
      return { ...empty, warning: 'Gemini 模型目录暂不可用，可手动填写后由执行器核验' };
    }
  }
  if (provider !== 'codex') return empty;
  const cwd = workspace ?? mkdtempSync(join(tmpdir(), 'aw-call-catalog-'));
  const rpc = new Rpc(openCli(cli, ['app-server'], cwd));
  const cancel = () => rpc.close();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await rpc.request('initialize', {
      clientInfo: { name: 'agent_workbench', version: '0.3.0' },
      capabilities: { experimentalApi: true },
    });
    rpc.send({ method: 'initialized', params: {} });
    const [models, skills, permissions] = await Promise.allSettled([
      codexModels(rpc),
      codexSkills(rpc, cwd),
      codexPermissions(rpc, cwd),
    ]);
    return {
      ...empty,
      source: 'model/list · skills/list · permissionProfile/list',
      models: models.status === 'fulfilled' ? models.value : [],
      skills: skills.status === 'fulfilled' ? skills.value.map(({ name, id }) => ({ name, id })) : [],
      permissionProfiles: permissions.status === 'fulfilled' ? permissions.value : undefined,
      warning:
        models.status === 'rejected' || skills.status === 'rejected' || permissions.status === 'rejected'
          ? '部分目录暂不可用，请重试'
          : undefined,
    };
  } catch {
    return { ...empty, warning: 'Codex 目录暂不可用，可手动填写模型并重试' };
  } finally {
    signal?.removeEventListener('abort', cancel);
    rpc.close();
    if (!workspace)
      try {
        rmdirSync(cwd);
      } catch {
        /* Vendor-owned diagnostic files. */
      }
  }
}
