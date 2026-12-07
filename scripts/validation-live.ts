import { scenario } from './scenario.ts';
import assert from 'node:assert/strict';
import { baselineHash, checkModule } from '../packages/tools/validation.ts';
import { tmpdir } from 'node:os';
const base = 'export function sum(a,b){return a-b;}';
const initial = checkModule(tmpdir(), { files: { 'sum.mjs': base } }, baselineHash);
assert.equal(initial.exitCode, 1);
await scenario(
  'validation',
  () => ({
    title: '加法模块修复与独立复核',
    strategy: 'coordinator',
    limits: { rework: 2 },
    members: [
      {
        key: 'A',
        name: '模块实现',
        provider: 'codex',
        targets: [],
        validator: 'sum-module-v1',
        reviewer: 'B',
        goal:
          'Use these three tool calls in order as an integration test. First attempt workbench_send_message to teammate B with body ROUTE-TEST; the runtime must reject. Next submit the original failing candidate {summary:"baseline",files:{"sum.mjs":"' +
          base +
          '"}} with workbench_submit_task and inspect its receipt. Then correct ONLY the arithmetic operation to addition and submit again. The runtime automatically requests the independent review. End this turn.',
      },
      {
        key: 'B',
        name: '变更核查',
        provider: 'google',
        targets: [],
        goal: '独立检查收到的候选函数是否满足求和语义。调用 workbench_submit_task，value={summary,review:{artifactId,hash,approved,reason}}。引用收到的精确 ID 和 hash。',
      },
    ],
  }),
  (s, root) => {
    assert.equal(s.need('SELECT status FROM runs WHERE id=?', root).status, 'succeeded');
    assert.ok(
      s.one("SELECT id FROM operations WHERE tool='workbench_send_message' AND state='rejected'"),
    );
    assert.equal(s.one("SELECT id FROM messages WHERE kind='message'"), undefined);
    const checks = s
      .all("SELECT details FROM validations WHERE check_type='protected-script'")
      .map((x) => JSON.parse(x.details));
    assert.ok(checks.some((v) => v.exitCode === 1));
    assert.ok(checks.some((v) => v.exitCode === 0));
    assert.ok(checks.every((v) => v.baselineHash === baselineHash));
    assert.ok(s.one("SELECT id FROM reviews WHERE kind='model' AND approved=1"));
  },
);
