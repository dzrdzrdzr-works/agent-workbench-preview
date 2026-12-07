import type { Workbench } from './workbench.ts';
import type { Row } from '../storage/store.ts';
import { providerIds } from '../contracts/executors.ts';
export function executorTools(w: Workbench, agents: Row[], installed: Set<string>): Row[] {
  const configured = new Set(w.store.all("SELECT provider FROM provider_locations WHERE path<>''").map(item => item.provider));
  for (const item of w.store.all("SELECT DISTINCT json_extract(spec,'$.provider') provider FROM runs WHERE kind='agent'")) configured.add(item.provider);
  return providerIds.filter(provider => installed.has(provider) || configured.has(provider) || agents.some(item => item.provider === provider)).map(provider => {
    const active = agents.filter(item => item.provider === provider), connections = active.filter(item => item.connected === true).length;
    const state = connections ? 'connected' : active.some(item => item.state === 'unknown') ? 'unknown' : active.some(item => item.state === 'connecting') ? 'connecting' : installed.has(provider) ? 'found' : 'missing';
    return { provider, installed: installed.has(provider), configured: configured.has(provider), connections, state };
  }).sort((a,b) => ['connected','unknown','connecting','found','missing'].indexOf(a.state) - ['connected','unknown','connecting','found','missing'].indexOf(b.state));
}
export function agentConnections(w: Workbench): Row[] {
  return w.store.all("SELECT o.id,o.run,o.session,o.state,r.name,r.root,r.spec,r.generation FROM outbox o JOIN runs r ON r.id=o.run WHERE o.state IN ('leased','dispatching','accepted','unknown') ORDER BY o.rowid").map(job => {
    const turn = w.store.one('SELECT t.id FROM model_turns t JOIN run_attempts a ON a.id=t.attempt WHERE a.job=? ORDER BY t.rowid DESC LIMIT 1', job.id);
    const events: Row[] = turn ? w.store.all("SELECT type,observed,body FROM events WHERE turn=? AND type IN ('provider.process.started','provider.connection','provider.process.closed','provider.account.bound','process.native','turn.output.updated') ORDER BY seq", turn.id).map(event => ({ ...event, body: JSON.parse(event.body) })) : [];
    const connection = events.filter(event => ['provider.connection','provider.process.closed'].includes(event.type)).at(-1);
    const owned = w.running.has(job.id), spec = JSON.parse(job.spec), identity = events.filter(event => event.type === 'provider.account.bound').at(-1);
    const connected = owned && connection?.type === 'provider.connection';
    const configured = w.accounts.list().find(account => account.id === (spec.accountProfile || 'default:' + spec.provider));
    return { id: job.id, run: job.run, root: job.root, name: job.name, provider: spec.provider, account: configured?.name ?? '原版 CLI 当前账号', accountId: configured?.id, identity: identity?.body.label ?? null, identityReported: identity?.body.identityReported === true, connected, state: connected ? 'connected' : job.state === 'unknown' || connection?.type === 'provider.process.closed' && connection.body.confirmed === false ? 'unknown' : connection?.type === 'provider.process.closed' ? 'closed' : 'connecting', protocol: connection?.body.protocol ?? null, pid: events.find(event => event.type === 'provider.process.started')?.body.pid ?? null, purpose: '任务执行', lastActivity: events.at(-1)?.observed ?? null, managed: true };
  });
}
