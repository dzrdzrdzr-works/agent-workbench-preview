import assert from 'node:assert/strict';
import { scenario } from './scenario.ts';
const make = (strategy: string) => ({
  name: strategy,
  strategy,
  members: [
    {
      key: 'source',
      provider: 'codex',
      goal: 'Use workbench_submit_task to submit {summary:"gate",ready:true}. Do not send messages.',
    },
    {
      key: 'receiver',
      provider: 'codex',
      ...(strategy === 'dependency' ? { when: { member: 'source', field: 'ready', equals: true } } : {}),
      goal: 'Inspect the accepted predecessor artifact. Submit an object with summary and sourceArtifact equal to its actual artifact id.',
    },
  ],
});
await scenario(
  'strategies',
  (w) => {
    const members = ['sequence', 'dependency', 'review'].map((strategy, i) => {
      const sub = w.command('publish', { kind: 'team', body: make(strategy) });
      return { key: 'group' + i, name: strategy, teamId: sub.id };
    });
    return { title: '实际调度策略验证', strategy: 'parallel', limits: { slots: 2 }, members };
  },
  (s, root) => {
    assert.equal(s.need('SELECT status FROM runs WHERE id=?', root).status, 'succeeded');
    const turns = s.all('SELECT * FROM model_turns');
    assert.equal(turns.length, 6);
    const dependencies = turns
      .filter((t) => JSON.parse(t.manifest).member === 'receiver')
      .map((t) => JSON.parse(t.manifest).dependencies);
    assert.ok(dependencies.length === 3 && dependencies.every((a) => a.length === 1 && a[0].id));
  },
);
