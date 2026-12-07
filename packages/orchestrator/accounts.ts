import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { providerIds, executors, isProvider, type Provider } from '../contracts/executors.ts';
import { Store, id, now, hash, requireThat, type Row } from '../storage/store.ts';
import { word } from '../domain/contract.ts';
import { checkAccount, type NativeIdentity } from '../adapters/account-check.ts';
import { resolveCli, safeError } from '../adapters/process.ts';
import type { AccountContext } from '../adapters/account-context.ts';
import { currentNativeConnections } from '../adapters/live-connections.ts';
export const isolatedProviders: Provider[] = ['codex', 'gemini'];
export const defaultAccount = (provider: string) => 'default:' + provider;
const psQuote = (text: string) => "'" + text.replaceAll("'", "''") + "'";
export class Accounts {
  private s: Store;
  private defaults = new Map<string, Row>();
  private checking = new Map<string, Promise<Row>>();
  constructor(store: Store) { this.s = store; }
  list(): Row[] {
    return [...providerIds.map(provider => {
      const observed = this.defaults.get(provider);
      return { id: defaultAccount(provider), provider, name: executors[provider].label + ' · 原版 CLI 当前账号', isolated: false, disabled: false, state: observed?.state ?? 'unverified', label: observed?.label, checked: observed?.checked };
    }), ...this.s.all('SELECT id,provider,name,state,label,checked,disabled FROM accounts ORDER BY created').map(row => ({ ...row, isolated: true, disabled: !!row.disabled }))];
  }
  get(provider: Provider, account?: string): Row {
    const key = account || defaultAccount(provider);
    requireThat(typeof key === 'string', 'INVALID_ACCOUNT', '账号环境编号无效');
    if (key === defaultAccount(provider)) return this.list().find(row => row.id === key)!;
    requireThat(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key), 'INVALID_ACCOUNT', '账号环境编号无效');
    const row = this.s.need('SELECT * FROM accounts WHERE id=? AND provider=?', key, provider);
    requireThat(!row.disabled, 'ACCOUNT_DISABLED', '该账号环境已停用');
    return { ...row, isolated: true };
  }
  runtime(provider: Provider, account?: string): AccountContext {
    const row = this.get(provider, account);
    const context: AccountContext = { id: row.id, provider, name: row.name, isolated: !!row.isolated, env: {} };
    if (!row.isolated) return context;
    const home = join(this.s.dir, 'account-homes', row.id);
    if (provider === 'codex') Object.assign(context, { fileAuth: true, env: { CODEX_HOME: home, OPENAI_API_KEY: undefined, CODEX_API_KEY: undefined, OPENAI_BASE_URL: undefined } });
    else if (provider === 'gemini') context.env = { GEMINI_CLI_HOME: home, CLOUDSDK_CONFIG: join(home, '.gcloud'), GEMINI_API_KEY: undefined, GOOGLE_API_KEY: undefined, GOOGLE_APPLICATION_CREDENTIALS: undefined, GOOGLE_GENAI_USE_VERTEXAI: undefined };
    else requireThat(false, 'ACCOUNT_UNSUPPORTED', '此执行器尚无经过核验的独立账号环境');
    return context;
  }
  create(args: Row) {
    requireThat(isProvider(args.provider) && isolatedProviders.includes(args.provider), 'ACCOUNT_UNSUPPORTED', '当前独立账号环境支持 Codex 和 Gemini CLI；其他执行器继续使用各自原版登录');
    const account = id(), name = word(args.name, '账号别名', 80), directory = join(this.s.dir, 'account-homes', account);
    mkdirSync(directory, { recursive: true });
    if (args.provider === 'codex') writeFileSync(join(directory, 'config.toml'), 'cli_auth_credentials_store = "file"\n', { flag: 'wx' });
    this.s.exec("INSERT INTO accounts VALUES(?,?,?,'unverified',NULL,NULL,NULL,?,0)", account, args.provider, name, now());
    this.s.event('account.created', {}, { account, provider: args.provider, name, isolated: true });
    return { id: account };
  }
  busy(account: string) {
    return currentNativeConnections().some(connection => connection.accountId === account) || !!this.s.one("SELECT o.id FROM outbox o JOIN runs r ON r.id=o.run WHERE coalesce(json_extract(r.spec,'$.accountProfile'),'default:'||json_extract(r.spec,'$.provider'))=? AND o.state IN ('leased','dispatching','accepted','unknown') LIMIT 1", account);
  }
  toggle(account: string, disabled: boolean) {
    const row = this.s.need('SELECT * FROM accounts WHERE id=?', account);
    requireThat(!this.busy(account), 'ACCOUNT_BUSY', '此账号有活动或未知回合，先结束或核对后再变更');
    this.s.exec('UPDATE accounts SET disabled=? WHERE id=?', disabled ? 1 : 0, account);
    this.s.event('account.updated', {}, { account, provider: row.provider, disabled });
    return { id: account };
  }
  private identity(identity: NativeIdentity) {
    const salt = this.s.need("SELECT id FROM events WHERE type='workspace.created' ORDER BY seq LIMIT 1").id;
    const email = typeof identity.email === 'string' ? identity.email.trim().toLowerCase() : '';
    const split = email.indexOf('@');
    return { fingerprint: email ? hash(salt + '\0' + email) : null, label: split > 0 ? email.slice(0, 1) + '***' + email.slice(split) : identity.type, type: identity.type, identityReported: !!email };
  }
  async check(provider: Provider, account?: string, checker = checkAccount): Promise<Row> {
    const context = this.runtime(provider, account);
    const previous = this.checking.get(context.id); if (previous) return previous;
    requireThat(!this.busy(context.id), 'ACCOUNT_BUSY', '此账号仍有连接或未知回合；请先关闭配置连接或结束并核对执行');
    const pending = checker(context).then(result => {
      const value = result.identity && (result.identity.authenticated || result.identity.transportReady) ? { state: 'ready', ...this.identity(result.identity), checked: now() } : { state: 'needs_login', label: safeError(result.reason || '需要登录'), fingerprint: null, checked: now() };
      this.s.tx(() => {
        if (context.isolated) this.s.exec('UPDATE accounts SET state=?,fingerprint=?,label=?,checked=? WHERE id=?', value.state, value.fingerprint, value.label, value.checked, context.id);
        else this.defaults.set(provider, value);
        this.s.event('account.checked', {}, { account: context.id, state: value.state, label: value.label, modelPrompts: 0 });
      });
      return { id: context.id, state: value.state, label: value.label, checked: value.checked, modelPrompts: 0 };
    }).finally(() => this.checking.delete(context.id));
    this.checking.set(context.id, pending); return pending;
  }
  bind(session: string, context: AccountContext, refs: Row) {
    const old = this.s.one('SELECT * FROM session_accounts WHERE session=?', session);
    requireThat(!old || old.account === context.id, 'ACCOUNT_SESSION_MISMATCH', '原生会话属于另一个账号环境；请使用换账号续接创建新会话');
    const event = this.s.event('turn.account.configured', refs, { account: context.id, name: context.name, isolated: context.isolated, scope: '运行时身份配置，不属于模型输入' });
    if (!old) this.s.exec('INSERT INTO session_accounts VALUES(?,?,NULL,?)', session, context.id, event);
  }
  verify(session: string, context: AccountContext, native: NativeIdentity, refs: Row) {
    requireThat(native.authenticated || context.provider !== 'codex' && native.transportReady, 'ACCOUNT_LOGIN_REQUIRED', '该账号环境尚未收到有效原生回执，模型请求未派发');
    const actual = this.identity(native), bound = this.s.need('SELECT * FROM session_accounts WHERE session=? AND account=?', session, context.id);
    requireThat(!bound.identity || !actual.fingerprint || bound.identity === actual.fingerprint, 'ACCOUNT_IDENTITY_CHANGED', '此会话的登录身份已变化；请换账号续接，不能把旧原生会话直接交给新身份');
    const configured = context.isolated ? this.s.need('SELECT fingerprint FROM accounts WHERE id=?', context.id).fingerprint : null;
    requireThat(!configured || !actual.fingerprint || configured === actual.fingerprint, 'ACCOUNT_IDENTITY_CHANGED', '目标账号身份与最近核验不一致，请先重新核验');
    const event = this.s.event('provider.account.bound', refs, { account: context.id, name: context.name, label: actual.label, type: actual.type, identityReported: actual.identityReported, authentication: native.authenticated ? 'confirmed' : 'not_reported' });
    if (actual.fingerprint) this.s.exec('UPDATE session_accounts SET identity=?,event=? WHERE session=?', actual.fingerprint, event, session);
    return { account: context.id, name: context.name, label: actual.label, identityReported: actual.identityReported };
  }
  assertDispatch(context: AccountContext, turn: string) {
    this.get(context.provider, context.id);
    if (context.isolated) requireThat(this.s.one("SELECT id FROM events WHERE turn=? AND type='provider.account.bound' AND json_extract(body,'$.account')=?", turn, context.id), 'ACCOUNT_NOT_VERIFIED', '独立账号未收到本回合的原生登录回执，模型请求未派发');
  }
  loginGuide(provider: Provider, account: string) {
    const context = this.runtime(provider, account); requireThat(context.isolated, 'ACCOUNT_DEFAULT', '原版当前账号由你已有的原版 CLI 管理');
    requireThat(!this.busy(account), 'ACCOUNT_BUSY', '先结束或核对此账号的活动回合，再登录');
    const launch = resolveCli(provider); requireThat(launch, 'EXECUTOR_MISSING', '未找到原版执行器');
    const environment = Object.entries(context.env).map(([key, value]) => '$env:' + key + '=' + (value === undefined ? '$null' : psQuote(value)));
    const directory = join(this.s.dir, 'account-homes', account);
    const args = provider === 'codex' ? ['-c', 'cli_auth_credentials_store="file"', 'login'] : [];
    const command = [...environment, 'Push-Location -LiteralPath ' + psQuote(directory), 'try {', '  & ' + [launch.file, ...launch.args, ...args].map(psQuote).join(' '), '} finally { Pop-Location }'].join('\n');
    return { account, directory, command, instructions: provider === 'codex' ? '在一个新 PowerShell 终端运行，完成原版 Codex 登录；随后返回核验。登录结束会回到原工作目录，不要发送或粘贴凭据。' : '在一个新 PowerShell 终端运行，在原版 Gemini CLI 中只完成登录或 /auth，然后退出 CLI，再返回核验。不要发送或粘贴凭据。' };
  }
}
