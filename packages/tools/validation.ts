import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { hash, type Row } from '../storage/store.ts';
// The fixture accepts a single arithmetic expression. Candidate code cannot execute arbitrary Node.
const baseline =
  "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {sum} from './sum.mjs';\ntest('protected addition baseline',()=>{for(const [a,b] of [[2,3],[-1,4],[0,7],[5,-2]])assert.equal(sum(a,b),a+b);});\n";
export const baselineHash = hash(baseline);
export function checkModule(dir: string, value: Row, expected: string) {
  const files = value.files ?? {};
  const code = files['sum.mjs'];
  const evidence = {
    validator: 'sum-module-v1',
    baselineHash,
    expected,
    exitCode: null as number | null,
    verified: false,
  };
  if (
    expected !== baselineHash ||
    Object.keys(files).length !== 1 ||
    typeof code !== 'string' ||
    !/^\s*export\s+function\s+sum\s*\(\s*a\s*,\s*b\s*\)\s*\{\s*return\s+a\s*[+*-]\s*b\s*;?\s*\}\s*$/.test(
      code,
    )
  )
    return { ...evidence, error: '只接受 sum.mjs 中的二元算术函数。基线、报告及其他路径禁止替换。' };
  const parent = join(dir, 'validation');
  mkdirSync(parent, { recursive: true });
  const work = mkdtempSync(join(parent, 'check-'));
  const test = join(work, 'baseline.test.mjs');
  writeFileSync(test, baseline, { flag: 'wx' });
  writeFileSync(join(work, 'sum.mjs'), code, { flag: 'wx' });
  const child = spawnSync(process.execPath, ['--test', test], {
    cwd: work,
    timeout: 7000,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    maxBuffer: 100000,
  });
  const intact = hash(readFileSync(test)) === expected;
  return {
    ...evidence,
    verified: intact && child.status === 0,
    exitCode: child.status,
    codeHash: hash(code),
    logHash: hash(String(child.stdout) + String(child.stderr)),
    error: child.status === 0 && intact ? '' : '受保护测试失败',
  };
}
