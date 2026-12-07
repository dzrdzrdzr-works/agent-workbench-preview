import { scenario } from './scenario.ts';
import assert from 'node:assert/strict';
await scenario(
  'nested',
  (w) => {
    const sub = w.command('publish', {
      kind: 'team',
      body: {
        name: '资料核对组',
        strategy: 'parallel',
        members: [
          {
            key: 'facts',
            name: '事实核对',
            provider: 'google',
            inputKeys: ['facts'],
            goal: '从输入 facts 提取已知日期，调用 submit_task 提交 summary，注明数据来源 facts。',
          },
          {
            key: 'capacity',
            name: '资源计算',
            provider: 'codex',
            inputKeys: ['hours'],
            goal: '计算 hours 的二倍，使用 submit_task 提交 summary，注明输入来源 hours。',
          },
        ],
      },
    });
    return {
      title: '核对会议资料与工时',
      strategy: 'parallel',
      inputs: { facts: '登记日期为 11 月 26 日。', hours: 4, limit: '不得超过 12 小时。' },
      members: [
        { key: 'research', name: '资料核对组', teamId: sub.id, inputKeys: ['facts', 'hours'] },
        {
          key: 'limits',
          name: '约束核对',
          provider: 'codex',
          inputKeys: ['limit'],
          goal: '依据 limit 核对资源上限，使用 submit_task 提交 summary 并注明 limit。',
        },
      ],
    };
  },
  (s, root) => {
    assert.equal(s.need('SELECT status FROM runs WHERE id=?', root).status, 'succeeded');
    assert.equal(s.all("SELECT * FROM runs WHERE kind='team'").length, 2);
    const turns = s.all('SELECT * FROM model_turns');
    assert.equal(turns.length, 3);
    for (const t of turns) {
      assert.equal(t.state, 'completed');
      const m = JSON.parse(t.manifest);
      assert.equal(Object.keys(m.inputs).length, 1);
    }
    assert.equal(s.all("SELECT * FROM artifacts WHERE status='accepted'").length, 5);
  },
);
