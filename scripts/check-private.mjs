import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const git = (args, options = {}) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options });
const tracked = git(['ls-files', '-z']).split('\0').filter(Boolean);
const forbidden =
  /(?:^|\/)(?:\.local|node_modules|release|test-results|playwright-report)(?:\/|$)|(?:^|\/)(?:auth\.json|oauth_creds\.json|\.env)$|\.(?:sqlite(?:-.*)?|db|pem|pfx|log|jsonl)$/i;
const patterns = [
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9_]{24,}|github_pat_[A-Za-z0-9_]{35,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,}|AIza[\w-]{35})\b/,
  /https?:\/\/[^\s/:@]+:[^\s/@]+@/,
];
const violations = new Set();
let blobs = 0;
for (const file of tracked) if (forbidden.test(file)) violations.add(file);
const seen = new Set();
for (const line of git(['rev-list', '--objects', '--all']).trim().split('\n')) {
  const i = line.indexOf(' ');
  if (i < 0) continue;
  const sha = line.slice(0, i),
    file = line.slice(i + 1);
  if (forbidden.test(file)) violations.add(file);
  if (seen.has(sha) || !file.match(/\.(?:[cm]?[jt]sx?|json|md|ya?ml|cmd|css|html|example)$/i)) continue;
  seen.add(sha);
  if (git(['cat-file', '-t', sha]).trim() !== 'blob') continue;
  blobs++;
  const source = git(['cat-file', 'blob', sha]);
  if (patterns.some((p) => p.test(source))) violations.add(file);
}
for (const file of tracked.filter((n) => !n.endsWith('.png')))
  if (patterns.some((p) => p.test(readFileSync(file, 'utf8')))) violations.add(file);
console.log(
  JSON.stringify(
    { tracked: tracked.length, historicalTextBlobs: blobs, matches: [...violations] },
    null,
    2,
  ),
);
if (violations.size) process.exitCode = 1;
