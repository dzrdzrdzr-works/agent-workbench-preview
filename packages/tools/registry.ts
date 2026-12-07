import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Store, hash, now, requireThat, type Row } from '../storage/store.ts';
const validId = /^[a-z][a-z0-9_-]{0,63}$/;
export function registerValidator(s: Store, key: string, source: string) {
  requireThat(
    validId.test(key) && extname(source).toLowerCase() === '.mjs',
    'INVALID_VALIDATOR',
    '需要短标识和可信的 .mjs 程序',
  );
  const bytes = readFileSync(source);
  requireThat(
    bytes.length > 0 && bytes.length <= 256 * 1024,
    'INVALID_VALIDATOR',
    '验证程序应在 256 KB 内',
  );
  const digest = hash(bytes),
    dir = join(s.dir, 'trusted-validators');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, digest + '.mjs');
  if (!existsSync(file)) writeFileSync(file, bytes, { flag: 'wx' });
  requireThat(hash(readFileSync(file)) === digest, 'HASH_MISMATCH', '验证器摘要不一致');
  return s.tx(() => {
    const prev = s.one(
      'SELECT * FROM trusted_validators WHERE name=? ORDER BY version DESC LIMIT 1',
      key,
    );
    if (prev?.hash === digest) return { name: key, version: prev.version, hash: digest };
    const version = (prev?.version ?? 0) + 1;
    s.exec(
      'INSERT INTO trusted_validators VALUES(?,?,?,?,?)',
      key,
      version,
      digest,
      basename(source),
      now(),
    );
    s.event('validator.registered', {}, { name: key, version, hash: digest });
    return { name: key, version, hash: digest };
  });
}
export function verifyTrusted(s: Store, validator: string, digest: string, value: Row) {
  const name = validator.slice(6),
    check = {
      validator,
      baselineHash: digest,
      expected: digest,
      exitCode: null as number | null,
      verified: false,
      error: '',
    };
  const registered = s.one('SELECT hash FROM trusted_validators WHERE name=? AND hash=?', name, digest);
  if (!validId.test(name) || !registered) return { ...check, error: '冻结的验证器版本未登记' };
  const script = join(s.dir, 'trusted-validators', digest + '.mjs');
  if (!existsSync(script) || hash(readFileSync(script)) !== digest)
    return { ...check, error: '受保护的验证器文件不存在或摘要不符' };
  const parent = join(s.dir, 'validation');
  mkdirSync(parent, { recursive: true });
  const cwd = mkdtempSync(join(parent, 'trusted-')),
    candidate = join(cwd, 'candidate.json');
  writeFileSync(candidate, JSON.stringify(value), { flag: 'wx' });
  const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' };
  for (const k of ['SystemRoot', 'WINDIR', 'TMP', 'TEMP', 'TMPDIR', 'LANG'])
    if (process.env[k]) env[k] = process.env[k];
  const child = spawnSync(
    process.execPath,
    ['--permission', '--allow-fs-read=' + script, '--allow-fs-read=' + candidate, script, candidate],
    { cwd, env, windowsHide: true, timeout: 7000, encoding: 'utf8', maxBuffer: 100000 },
  );
  return {
    ...check,
    verified: child.status === 0,
    exitCode: child.status,
    logHash: hash(String(child.stdout) + String(child.stderr)),
    error: child.status === 0 ? '' : '可信验证器失败或超时',
  };
}
