import { spawn, execFile, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve, delimiter, isAbsolute, basename, dirname, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { executors, isProvider, type Provider } from '../contracts/executors.ts';
import { currentAccount } from './account-context.ts';
import { observeNative } from './live-connections.ts';
export type { Provider } from '../contracts/executors.ts';
export type Launch = { file: string; args: string[]; provider?: Provider };
const exec = promisify(execFile);
function isFile(file: string) {
  return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}
function npmPackages(provider: Provider): string[] {
  const primary = executors[provider].npm;
  return provider === 'opencode' ? [primary, 'opencode-ai'] : primary ? [primary] : [];
}
function program(provider: Provider, file: string): Launch {
  if (!/\.[cm]?js$/i.test(file)) return { file, args: [], provider };
  const installedNode = process.versions.electron
    ? (process.env.PATH ?? '')
        .split(delimiter)
        .filter(isAbsolute)
        .map((dir) => join(dir, process.platform === 'win32' ? 'node.exe' : 'node'))
        .find(isFile)
    : undefined;
  return { file: installedNode ?? process.execPath, args: [file], provider };
}
function declaredBin(provider: Provider, dir: string) {
  const spec = executors[provider],
    manifest = join(dir, 'package.json');
  if (!spec.npm || !isFile(manifest)) return;
  let m;
  try {
    m = JSON.parse(readFileSync(manifest, 'utf8'));
  } catch {
    return;
  }
  const entry = typeof m?.bin === 'string' ? m.bin : m?.bin?.[spec.command];
  if (!m || !npmPackages(provider).includes(m.name) || typeof entry !== 'string') return;
  const file = resolve(dir, entry),
    rel = relative(dir, file);
  if (!rel || rel.startsWith('..' + sep) || isAbsolute(rel) || !isFile(file)) return;
  return file;
}
function npmBinIn(provider: Provider, dir: string) {
  for (const pkg of npmPackages(provider)) {
    const file =
      declaredBin(provider, join(dir, 'node_modules', pkg)) ??
      declaredBin(provider, resolve(dir, '..', pkg));
    if (file) return file;
  }
}
// Windows npm shims run via the named package's manifest, never through cmd or PowerShell.
export function launchFromPath(provider: Provider, file: string): Launch | undefined {
  if (!isProvider(provider) || !isAbsolute(file) || !isFile(file)) return;
  const name = executors[provider].command,
    base = basename(file).toLowerCase();
  if (base === name + '.exe' || (process.platform !== 'win32' && base === name))
    return program(provider, file);
  if (['codex', 'google', 'gemini'].includes(provider) && base === name + '.js')
    return program(provider, file);
  if ([name + '.cmd', name + '.ps1', name].includes(base)) {
    const entry = npmBinIn(provider, dirname(file));
    if (entry) return program(provider, entry);
  }
  let dir = dirname(file);
  for (let i = 0; i < 5; i++) {
    const entry = declaredBin(provider, dir);
    if (entry && relative(entry, file) === '') return program(provider, entry);
    dir = dirname(dir);
  }
}
export function projectCliPath(provider: Provider, workspace = process.cwd()) {
  for (const pkg of npmPackages(provider)) {
    const file = declaredBin(
      provider,
      join(workspace, '.local', 'native-clis', provider, 'node_modules', pkg),
    );
    if (file) return file;
  }
}
export function resolveCli(provider: Provider): Launch | undefined {
  if (!isProvider(provider)) return;
  const name = executors[provider].command;
  const override = process.env['WORKBENCH_' + name.toUpperCase() + '_PATH'];
  if (override) return launchFromPath(provider, override);
  const project = projectCliPath(provider);
  if (project) return program(provider, project);
  const bins = [join(process.cwd(), '.local', 'bin'), ...(process.env.PATH ?? '').split(delimiter)];
  if (process.platform === 'win32' && process.env.LOCALAPPDATA)
    bins.push(join(process.env.LOCALAPPDATA, 'agy', 'bin'));
  for (const dir of bins.filter(Boolean)) {
    const binary = join(dir, name + (process.platform === 'win32' ? '.exe' : ''));
    if (isFile(binary)) return program(provider, binary);
    const entry = npmBinIn(provider, dir);
    if (entry) return program(provider, entry);
  }
}
export function cliEnv(provider?: Provider, target = process.execPath) {
  const env: NodeJS.ProcessEnv = { AGY_CLI_DISABLE_AUTO_UPDATE: 'true', NO_COLOR: '1' };
  const platform =
    /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|USERNAME|USER|LOCALAPPDATA|APPDATA|PROGRAMDATA|PROGRAMFILES(?:\(X86\))?|COMMONPROGRAMFILES(?:\(X86\))?|PROCESSOR_ARCHITECTURE|SYSTEMDRIVE|LANG|LC_ALL|SHELL|TERM|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)$/i;
  const google =
    /^(GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_PROJECT|GOOGLE_CLOUD_LOCATION|GOOGLE_GENAI_USE_VERTEXAI)$/;
  const allowed: Record<Provider, RegExp> = {
    codex: /^(CODEX_HOME|OPENAI_API_KEY|OPENAI_BASE_URL|CODEX_API_KEY)$/,
    google,
    gemini: new RegExp('^(GEMINI_CLI_HOME|CLOUDSDK_CONFIG)$|' + google.source),
    dsh: /^(DSH_HOME|DEEPSEEK_API_KEY)$/,
    opencode:
      /^(OPENCODE_CONFIG|OPENCODE_CONFIG_DIR|OPENCODE_DISABLE_AUTOUPDATE|OPENCODE_DB|XDG_CACHE_HOME|XDG_STATE_HOME)$/,
    copilot: /^(COPILOT_HOME|COPILOT_GITHUB_TOKEN|GH_TOKEN|GITHUB_TOKEN)$/,
    qwen: /^(QWEN_CODE_HOME|QWEN_API_KEY|DASHSCOPE_API_KEY)$/,
    kimi: /^(KIMI_CODE_HOME|KIMI_CODE_API_KEY|KIMI_API_KEY|MOONSHOT_API_KEY|KIMI_SHELL_PATH)$/,
  };
  const auth = provider ? allowed[provider] : undefined;
  for (const [key, value] of Object.entries(process.env))
    if (platform.test(key) || auth?.test(key)) env[key] = value;
  if (process.versions.electron && target === process.execPath) env.ELECTRON_RUN_AS_NODE = '1';
  if (provider === 'opencode') env.OPENCODE_DISABLE_AUTOUPDATE ??= '1';
  const account = currentAccount();
  if (account && account.provider === provider) Object.assign(env, account.env);
  return env;
}
function accountArgs(launch: Launch, args: string[]) {
  const account = currentAccount();
  return [...launch.args, ...(launch.provider === 'codex' && account?.provider === 'codex' && account.fileAuth ? ['-c', 'cli_auth_credentials_store="file"'] : []), ...args];
}
function launchEnv(launch: Launch) {
  const env = cliEnv(launch.provider, launch.file);
  // Project-installed major versions keep their native history separate. Vendor login stays in its normal store.
  if (launch.provider === 'dsh' || launch.provider === 'opencode') {
    const entry = launch.args[0] ?? launch.file;
    let current = dirname(entry);
    for (let i = 0; i < 10; i++) {
      if (basename(current) === 'native-clis' && basename(dirname(current)) === '.local') {
        if (launch.provider === 'dsh') env.DSH_HOME ??= join(current, 'dsh-home');
        else {
          const major = entry.split(/[\\/]/).includes('opencode-ai') ? 'v1' : 'v2';
          env.OPENCODE_DB ??= join(current, 'opencode-' + major + '.sqlite');
        }
        break;
      }
      current = dirname(current);
    }
  }
  return env;
}
export async function cliText(launch: Launch, args: string[], timeout = 18000, signal?: AbortSignal) {
  const { stdout, stderr } = await exec(launch.file, accountArgs(launch, args), {
    windowsHide: true,
    timeout,
    signal,
    env: launchEnv(launch),
    maxBuffer: 2 * 1024 * 1024,
  });
  return String(stdout) + '\n' + String(stderr);
}
export function openCli(
  launch: Launch,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = {},
): ChildProcessWithoutNullStreams {
  const child = spawn(launch.file, accountArgs(launch, args), {
    cwd,
    env: { ...launchEnv(launch), ...env },
    windowsHide: true,
    stdio: 'pipe',
    detached: process.platform !== 'win32',
  });
  observeNative(child, launch.provider); return child;
}
export function endTree(child: ChildProcessWithoutNullStreams) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return true;
  if (process.platform === 'win32') {
    const killed = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      timeout: 4000,
      stdio: 'ignore',
    });
    if (killed.status === 0) return true;
    try {
      process.kill(child.pid, 0);
      return false;
    } catch {
      return true;
    }
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
    return true;
  } catch {
    return child.kill('SIGKILL') || child.exitCode !== null;
  }
}
export function safeError(err: unknown) {
  const s = String(err instanceof Error ? err.message : err)
    .replace(/https?:\/\/[^\s]+/g, '[URL]')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[account]')
    .replace(/(?:sk-|gh[pousr]_|ya29\.)[\w.-]+/g, '[redacted]')
    .replace(/Bearer\s+\S+/gi, '[redacted]');
  return s.slice(0, 500);
}
