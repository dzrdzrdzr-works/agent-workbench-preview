import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
const exec = promisify(execFile);
export type SshObservation = { id: string; pid: number; host: string; port: number | null; state: 'network_connected' | 'process_running'; endpoints: { address: string; port: number }[] };
export type SshSnapshot = { available: boolean; items: SshObservation[]; checked: string; reason?: string; stale?: boolean; refreshing?: boolean };
export function sshDestination(command: string): { host: string; port: number | null } | null {
  const tokens = [...command.matchAll(/"([^"\r\n]*)"|([^\s"]+)/g)].map(match => match[1] ?? match[2]);
  const values = new Set('BbcDEeFIiJLlmOopQRSWw'.split(''));
  let port: number | null = null, destination: string | undefined;
  for (let index = 1; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === '--') { destination = tokens[index + 1]; break; }
    if (token.startsWith('-')) {
      if (token.startsWith('-p')) { const raw = token.slice(2) || tokens[index + 1]; if (/^\d+$/.test(raw ?? '') && Number(raw) > 0 && Number(raw) <= 65535) port = Number(raw); }
      if (token.length === 2 && values.has(token[1])) index++;
      else if (/^-o[^=]*=$/.test(token)) index++;
      continue;
    }
    destination = token; break;
  }
  if (!destination) return null;
  if (destination.startsWith('ssh://')) {
    try { const url = new URL(destination); destination = url.hostname; port = url.port ? Number(url.port) : port; } catch { return null; }
  } else destination = destination.replace(/^.*@/, '');
  if (!/^[\p{L}\p{N}_.:[\]-]{1,128}$/u.test(destination) || destination.startsWith('-')) return null;
  return { host: destination, port };
}
export function sshObservations(rows: any[]): SshObservation[] {
  return rows.filter(row => Number.isSafeInteger(row.pid) && row.pid > 0).slice(0, 64).map(row => {
    const destination = sshDestination(typeof row.command === 'string' ? row.command : '');
    const endpoints = (Array.isArray(row.tcp) ? row.tcp : []).filter((entry: any) => typeof entry.address === 'string' && /^[0-9a-f:.%]+$/i.test(entry.address) && Number.isInteger(entry.port) && entry.port > 0 && entry.port <= 65535).slice(0, 4).map((entry: any) => ({ address: entry.address, port: entry.port }));
    return { id: 'ssh:' + row.pid, pid: row.pid, host: destination?.host ?? endpoints[0]?.address ?? '未识别主机', port: destination?.port ?? endpoints[0]?.port ?? null, state: endpoints.length ? 'network_connected' : 'process_running', endpoints };
  });
}
export async function readLocalSsh(): Promise<SshSnapshot> {
  const checked = new Date().toISOString();
  if (process.platform !== 'win32') return { available: false, items: [], checked, reason: '此版本仅在 Windows 启用本机 SSH 进程观测' };
  // Raw command lines stay in the local collector's memory and are never returned or persisted.
  const script = String.raw`$ErrorActionPreference='Stop'
$sessionNumber=(Get-Process -Id $PID).SessionId
$sshItems=@(Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" | Where-Object {$_.SessionId -eq $sessionNumber})
$allTcp=@()
if($sshItems.Count -gt 0){$sshProcessIds=@($sshItems|ForEach-Object{[int]$_.ProcessId});$allTcp=@(Get-NetTCPConnection -OwningProcess $sshProcessIds -State Established -ErrorAction SilentlyContinue)}
$result=@()
foreach($sshItem in $sshItems){$tcpItems=@($allTcp|Where-Object{$_.OwningProcess -eq $sshItem.ProcessId}|ForEach-Object{@{address=$_.RemoteAddress;port=[int]$_.RemotePort}});$result+=@{pid=[int]$sshItem.ProcessId;command=$sshItem.CommandLine;tcp=$tcpItems}}
ConvertTo-Json -InputObject $result -Compress -Depth 5`;
  try {
    const { stdout } = await exec(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoLogo','-NoProfile','-NonInteractive','-Command',script], { windowsHide: true, timeout: 4500, maxBuffer: 262144 });
    const raw = JSON.parse(String(stdout).replace(/^\uFEFF/, ''));
    return { available: true, items: sshObservations(Array.isArray(raw) ? raw : [raw]), checked: new Date().toISOString() };
  } catch { return { available: false, items: [], checked, reason: 'SSH 进程或连接状态读取失败；没有把读取失败计为零连接' }; }
}
export class SshMonitor {
  private cached?: SshSnapshot;
  private pending?: Promise<SshSnapshot>;
  private collect: () => Promise<SshSnapshot>;
  constructor(collect = readLocalSsh) { this.collect = collect; }
  async snapshot() {
    if (!this.pending && (!this.cached || Date.now() - Date.parse(this.cached.checked) > 5000)) {
      this.pending = this.collect().catch(() => ({ available: false, items: [], checked: new Date().toISOString(), reason: 'SSH 观测失败，连接状态待核对' })).then(value => this.cached = value).finally(() => { this.pending = undefined; });
    }
    if (!this.cached) return await this.pending!;
    return { ...this.cached, refreshing: !!this.pending, stale: Date.now() - Date.parse(this.cached.checked) > 15000 };
  }
}
