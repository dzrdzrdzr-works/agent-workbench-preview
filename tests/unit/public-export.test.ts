import { it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const script = resolve('scripts/export-public.mjs');
function source() {
  const base = mkdtempSync(join(tmpdir(), 'aw-public-'));
  const root = join(base, 'source');
  mkdirSync(join(root, 'apps/web/src'), { recursive: true });
  mkdirSync(join(root, 'docs/evidence'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{"name":"public-fixture"}');
  writeFileSync(join(root, 'apps/web/src/main.tsx'), 'export const fixture = true;');
  writeFileSync(join(root, '.gitattributes'), '* text=auto eol=lf\r\n*.cmd text eol=crlf\r\n');
  writeFileSync(join(root, '启动工作台.cmd'), '@echo off\nexit /b 0\n');
  writeFileSync(join(root, '.env'), 'SYNTHETIC_PRIVATE_SETTING=do-not-export');
  writeFileSync(join(root, 'docs/evidence/private.json'), '{"native":"private-session-fixture"}');
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  return { root, out: join(base, 'public') };
}
it('公开快照排除历史、环境和原始回执，源码摘要可核验且不覆盖已有目录', () => {
  const { root, out } = source();
  execFileSync(process.execPath, [script, '--root', root, '--out', out], { stdio: 'pipe' });
  expect(existsSync(join(out, '.git'))).toBe(false);
  expect(existsSync(join(out, '.env'))).toBe(false);
  expect(existsSync(join(out, 'docs/evidence/private.json'))).toBe(false);
  expect(readFileSync(join(out, 'apps/web/src/main.tsx'), 'utf8')).toContain('fixture = true');
  expect(readFileSync(join(out, '.gitattributes'), 'utf8')).toContain('*.cmd -text\n');
  expect(readFileSync(join(out, '启动工作台.cmd'), 'utf8')).toBe('@echo off\r\nexit /b 0\r\n');
  const manifest = JSON.parse(readFileSync(join(out, 'PUBLIC_MANIFEST.json'), 'utf8'));
  expect(manifest.gitHistoryIncluded).toBe(false);
  expect(manifest.files.some((f: { path: string }) => f.path === 'apps/web/src/main.tsx')).toBe(true);
  const again = spawnSync(process.execPath, [script, '--root', root, '--out', out], { encoding: 'utf8' });
  expect(again.status).not.toBe(0);
});
it('公开源码命中凭据时拒绝输出，诊断不泄露匹配值', () => {
  const { root, out } = source();
  const secret = 'ghp_' + 'Z'.repeat(36);
  writeFileSync(join(root, 'apps/web/src/main.tsx'), 'export const credential = ' + JSON.stringify(secret));
  const result = spawnSync(process.execPath, [script, '--root', root, '--out', out], { encoding: 'utf8' });
  expect(result.status).not.toBe(0);
  expect(existsSync(out)).toBe(false);
  expect(result.stderr).toContain('credential');
  expect(result.stderr).not.toContain(secret);
});
it('公开源码中的个人目录会被拒绝，诊断不打印实际路径', () => {
  const { root, out } = source();
  const personal = ['C:', 'Users', 'synthetic-private-user', 'notes.txt'].join('/');
  writeFileSync(join(root, 'apps/web/src/main.tsx'), 'export const path = ' + JSON.stringify(personal));
  const result = spawnSync(process.execPath, [script, '--root', root, '--out', out], { encoding: 'utf8' });
  expect(result.status).not.toBe(0);
  expect(existsSync(out)).toBe(false);
  expect(result.stderr).toContain('personal-directory');
  expect(result.stderr).not.toContain(personal);
});

it('已审查的新生产文件不会因尚未提交而遗漏，未登记的新源码阻止导出', () => {
  const { root, out } = source();
  writeFileSync(join(root, 'apps/web/src/ProcessConsole.tsx'), 'export const controlled = true;');
  writeFileSync(join(root, 'apps/web/src/ConfigurationAssistant.tsx'), 'export const assistant = true;');
  writeFileSync(join(root, 'docs/DESKTOP_API.md'), '# 本机 API\n');
  execFileSync(process.execPath, [script, '--root', root, '--out', out], { stdio: 'pipe' });
  expect(existsSync(join(out, 'apps/web/src/ProcessConsole.tsx'))).toBe(true);
  expect(existsSync(join(out, 'apps/web/src/ConfigurationAssistant.tsx'))).toBe(true);
  expect(existsSync(join(out, 'docs/DESKTOP_API.md'))).toBe(true);
  const english = readFileSync(join(out, 'README.md'), 'utf8');
  const chinese = readFileSync(join(out, 'README.zh-CN.md'), 'utf8');
  expect(english).toContain('href="README.zh-CN.md"');
  expect(english).toContain('/#demo');
  expect(english).toContain('assets/share-en.png');
  expect(chinese).toContain('href="README.md"');
  expect(chinese).toContain('/zh/#demo');
  expect(chinese).toContain('assets/share-zh.png');
  writeFileSync(join(root, 'apps/web/src/Unreviewed.tsx'), 'export const unreviewed = true;');
  const result = spawnSync(process.execPath, [script, '--root', root, '--out', out + '-next'], { encoding: 'utf8' });
  expect(result.status).not.toBe(0); expect(result.stderr).toContain('Unreviewed.tsx');
  expect(existsSync(out + '-next')).toBe(false);
});

it('只豁免介绍页中的已审查公开链接，私有仓库地址仍会被拦截', () => {
  const { root, out } = source();
  execFileSync(process.execPath, [script, '--root', root, '--out', out], { stdio: 'pipe' });
  const english = readFileSync(join(out, 'README.md'), 'utf8');
  const publicLink = english.match(/\(https:\/\/github\.com\/([^/]+)\/([^/]+)-preview\/releases\)/);
  expect(publicLink).not.toBeNull();
  const [, owner, repo] = publicLink!;
  execFileSync('git', ['-c', 'user.name=' + owner, '-c', 'user.email=fixture@example.com',
    '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Synthetic author fixture'], { cwd: root });
  execFileSync(process.execPath, [script, '--root', root, '--out', out + '-reviewed'], { stdio: 'pipe' });
  writeFileSync(join(root, 'apps/web/src/main.tsx'), `export const privateUrl = 'https://github.com/${owner}/${repo}';`);
  const result = spawnSync(process.execPath, [script, '--root', root, '--out', out + '-private'], { encoding: 'utf8' });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('commit-author-name');
  expect(result.stderr).not.toContain(owner);
  expect(existsSync(out + '-private')).toBe(false);
});
