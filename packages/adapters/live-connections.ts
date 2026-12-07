import { randomUUID } from 'node:crypto';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { executors, type Provider } from '../contracts/executors.ts';
import { currentAccount } from './account-context.ts';
type LiveConnection = { id: string; provider: Provider; accountId: string; account: string; run?: string; root?: string; name: string; purpose: string; pid: number | null; state: 'connecting' | 'connected' | 'unknown'; connected: boolean; protocol: string | null; opened: string; lastActivity: string; managed: boolean };
const links = new Map<string, LiveConnection>(), owners = new WeakMap<ChildProcessWithoutNullStreams,string>();
export function observeNative(child: ChildProcessWithoutNullStreams, provider?: Provider) {
  if (!provider) return;
  const stored = currentAccount(), account = stored?.provider === provider ? stored : undefined, key = randomUUID(), time = new Date().toISOString();
  owners.set(child, key);
  links.set(key, { id: key, provider, accountId: account?.id ?? 'default:' + provider, account: account?.name ?? executors[provider].label + ' · 原版 CLI 当前账号', run: account?.run, root: account?.root, name: executors[provider].label, purpose: account?.purpose ?? '原生协议连接', pid: child.pid ?? null, state: 'connecting', connected: false, protocol: null, opened: time, lastActivity: time, managed: true });
  child.once('close', () => endNative(child, true)); child.once('error', () => endNative(child, true));
}
export function connectedNative(child: ChildProcessWithoutNullStreams, protocol: string) {
  const entry = links.get(owners.get(child) ?? '');
  if (entry) Object.assign(entry, { state: 'connected', connected: true, protocol, lastActivity: new Date().toISOString() });
}
export function activityNative(child: ChildProcessWithoutNullStreams) {
  const entry = links.get(owners.get(child) ?? '');
  if (entry && Date.now() - Date.parse(entry.lastActivity) > 1000) entry.lastActivity = new Date().toISOString();
}
export function endNative(child: ChildProcessWithoutNullStreams, confirmed: boolean) {
  const key = owners.get(child); if (!key) return;
  if (confirmed) { links.delete(key); owners.delete(child); }
  else { const entry = links.get(key); if (entry) Object.assign(entry, { state: 'unknown', connected: false, lastActivity: new Date().toISOString() }); }
}
export function currentNativeConnections() { return [...links.values()].map(entry => ({ ...entry })); }
