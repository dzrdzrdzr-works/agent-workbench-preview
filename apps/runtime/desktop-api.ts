import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

type Connection = { origin: string; pid: number; token: string };
const windows = process.platform === 'win32';

export function desktopApiFile() {
  const data = process.env.LOCALAPPDATA ?? process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share');
  return join(process.env.WORKBENCH_SHELL_DATA || join(data, 'Agent Workbench'), 'desktop-api.json');
}

function userCredential(value: string, operation: 'Protect' | 'Unprotect') {
  if (!windows) return value;
  const binary = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const transform = operation === 'Protect'
    ? '$bytes=[Text.Encoding]::UTF8.GetBytes($inputText)\n[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope)))'
    : '$bytes=[Convert]::FromBase64String($inputText)\n[Console]::Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,$scope)))';
  const script = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$inputText=[Console]::In.ReadToEnd()
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
${transform}`;
  try {
    return execFileSync(binary, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      input: value, encoding: 'utf8', windowsHide: true, timeout: 15000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch {
    throw Error('无法使用当前 Windows 用户保护或读取桌面 API 凭证');
  }
}

export function publishDesktopApi(file: string, connection: Connection) {
  const { pid, origin, token } = connection;
  const credential = userCredential(token, 'Protect');
  const pending = file + '.' + randomUUID() + '.tmp';
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(pending, JSON.stringify({ version: 1, pid, origin, credential }), { mode: 0o600, flag: 'wx' });
    renameSync(pending, file);
  } finally {
    rmSync(pending, { force: true });
  }
}

export function readDesktopApi(file = desktopApiFile()): Connection {
  let settings;
  try {
    settings = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw Error('无法读取桌面 API 连接信息，请启动 Agent Workbench 或使用 --headless');
  }
  if (settings?.version !== 1 || typeof settings.origin !== 'string' ||
      !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(settings.origin) ||
      Number(settings.origin.split(':').at(-1)) > 65535 ||
      !Number.isSafeInteger(settings.pid) || settings.pid <= 0 || typeof settings.credential !== 'string')
    throw Error('桌面 API 连接信息格式无效');
  const token = userCredential(settings.credential, 'Unprotect');
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('桌面 API 凭证格式无效');
  return { origin: settings.origin, pid: settings.pid, token };
}
