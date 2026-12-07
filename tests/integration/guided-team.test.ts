import { it, expect } from 'vitest';
import { mkdtempSync, realpathSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { ensureGuidedTeam } from '../../packages/domain/guided-team.ts';
import { guidedId } from '../../packages/contracts/calls.ts';
import type { TurnSpec } from '../../packages/adapters/execute.ts';
const fresh = () => new Store(mkdtempSync(join(tmpdir(), 'aw-guided-')));
it('Gemini 先派单、独立退回、Codex 修正、Gemini 验收，复用两个会话', async () => {
  const s = fresh(),
    workspace = mkdtempSync(join(tmpdir(), 'aw-code-project-')),
    seen: { kind: string; provider: string; effort?: string | null }[] = [];
  let reviews = 0,
    revision = 0;
  const w = new Workbench(s, async (t: TurnSpec) => {
    const m = JSON.parse(t.prompt.split('\n').at(-1)!);
    seen.push({ kind: m.message.kind, provider: t.provider, effort: t.call?.effort });
    t.session(t.native ?? 'test-native-' + t.provider, t.model);
    t.dispatch();
    t.accepted('controlled-' + seen.length);
    if (m.message.kind === 'assignment') {
      expect(t.provider).toBe('google');
      expect(t.workspaceWrite).toBe(false);
      expect(m.call.guidance).toContain('验收');
      expect(m.task).toBe('交付一个校验结果');
      const premature = t.tool('premature', 'workbench_submit_task', { value: { summary: '跳过工作' } });
      expect(premature.ok).toBe(false);
      expect(
        t.tool('delegate', 'workbench_request_work', { to: 'codex', body: '交付可验证的校验结果' }).ok,
      ).toBe(true);
    } else if (m.message.kind === 'review') {
      reviews++;
      const ref = m.reviewTarget;
      expect(ref.artifactId).toBeTruthy();
      expect(t.call?.goal).toBe('逐项检查证据');
      const wrong = t.tool('wrong', 'workbench_submit_task', {
        value: { summary: 'x', review: { ...ref, hash: 'wrong', approved: true, reason: 'x' } },
      });
      expect(wrong.ok).toBe(false);
      expect(
        t.tool('decide', 'workbench_submit_task', {
          value: {
            summary: '核对候选',
            review: { ...ref, approved: reviews === 2, reason: reviews === 1 ? '补全检查' : '证据齐全' },
          },
        }).ok,
      ).toBe(true);
    } else {
      expect(t.provider).toBe('codex');
      expect(t.workspaceWrite).toBe(true);
      expect(t.cwd).toBe(realpathSync.native(workspace));
      revision++;
      writeFileSync(join(t.cwd, 'result.txt'), String(revision));
      expect(
        t.tool('submit', 'workbench_submit_task', {
          value: { summary: '完成', changes: ['result.txt'], checks: ['fixture ' + revision] },
        }).ok,
      ).toBe(true);
    }
    return { text: '受控测试' };
  });
  try {
    ensureGuidedTeam(s);
    ensureGuidedTeam(s);
    expect(s.all('SELECT * FROM definitions')).toHaveLength(1);
    const task = {
      title: '交付一个校验结果',
      teamId: guidedId,
      workdir: workspace,
      memberCalls: {
        gemini: {
          defaults: { model: 'gemini-4-neon', effort: 'high' },
          rules: {
            assignment: { goal: '制定可验收的计划', skill: { kind: 'guide', id: 'plan' } },
            review: { goal: '逐项检查证据', skill: { kind: 'guide', id: 'review' }, effort: 'xhigh' },
          },
        },
      },
    };
    expect(w.preview(task).nodes).toHaveLength(2);
    expect(s.all('SELECT * FROM runs')).toHaveLength(0);
    const root = s.tx(() => w.create(task)).id;
    w.tick();
    expect(seen).toEqual([]);
    s.tx(() => w.launch(root));
    for (
      let i = 0;
      i < 14 && s.need('SELECT status FROM runs WHERE id=?', root).status !== 'succeeded';
      i++
    ) {
      w.tick();
      await Promise.all([...w.running.values()].map((h) => h.done));
    }
    expect(s.need('SELECT status FROM runs WHERE id=?', root).status).toBe('succeeded');
    expect(seen.map((x) => x.kind)).toEqual(['assignment', 'request', 'review', 'rework', 'review']);
    expect(seen.map((x) => x.effort)).toEqual(['high', 'medium', 'xhigh', 'medium', 'xhigh']);
    expect(readFileSync(join(workspace, 'result.txt'), 'utf8')).toBe('2');
    expect(s.all('SELECT approved FROM reviews ORDER BY rowid').map((r) => r.approved)).toEqual([0, 1]);
    expect(s.all('SELECT native FROM sessions')).toHaveLength(2);
    expect(s.need('SELECT rework FROM budgets WHERE run=?', root).rework).toBe(1);
    const published = JSON.parse(s.need('SELECT body FROM definitions WHERE id=?', guidedId).body);
    expect(published.members[0].callRules.review.goal).not.toBe('逐项检查证据');
  } finally {
    await w.close();
    s.close();
  }
});
it('一次性参数跟随自己的待投递消息，重开保留，下一条继承，禁止注入能力', async () => {
  const s = fresh(),
    dir = s.dir,
    w = new Workbench(s);
  try {
    ensureGuidedTeam(s);
    const root = s.tx(() => w.create({ title: '消息设置', teamId: guidedId })).id;
    const member = s.need(
      "SELECT * FROM runs WHERE parent=? AND json_extract(spec,'$.key')='codex'",
      root,
    );
    const send = (c: unknown) =>
      s.tx(() => w.command('message', { id: member.id, body: '下一次检查', call: c }));
    send({
      model: 'gpt-6.2-astra',
      effort: 'high',
      skill: { kind: 'text', name: '证据清单', text: '列出实测结果。' },
      goal: '检查两个条件',
    });
    send({});
    expect(() => send({ workspaceAccess: 'task-write' })).toThrow();
    expect(() => w.preview({ title: '无效', teamId: guidedId, workdir: s.dir })).toThrow();
  } finally {
    await w.close();
    s.close();
  }
  const reopened = new Store(dir);
  try {
    const events = reopened
      .all("SELECT body FROM events WHERE type='message.persisted' ORDER BY seq")
      .map((e) => JSON.parse(e.body).call);
    expect(events[0]).toMatchObject({
      model: 'gpt-6.2-astra',
      effort: 'high',
      skill: { kind: 'text', name: '证据清单', text: '列出实测结果。' },
      goal: '检查两个条件',
    });
    expect(events[0].skillHash).toMatch(/^[a-f0-9]{64}$/);
    expect(events[1]).toMatchObject({ model: 'gpt-6.2-sol', effort: 'medium' });
    expect(events[1].goal).toBeUndefined();
    expect(events[1].skill).toBeUndefined();
  } finally {
    reopened.close();
  }
});

it('重开保留用户编辑的预设；从预览创建时仍绑定选中的团队版本', async () => {
  const s = fresh(),
    w = new Workbench(s);
  try {
    ensureGuidedTeam(s);
    const body = JSON.parse(s.need('SELECT body FROM definitions WHERE id=?', guidedId).body);
    const preview = w.preview({ title: '原版本', teamId: guidedId });
    body.members[0].goal = '用户编辑的职责';
    w.command('publish', { id: guidedId, version: 1, kind: 'team', body });
    expect(ensureGuidedTeam(s).version).toBe(2);
    const root = s.tx(() =>
      w.create({ title: '沿用预览', teamId: guidedId, teamVersion: preview.teamVersion }),
    ).id;
    const original = JSON.parse(
      s.need("SELECT spec FROM runs WHERE parent=? AND json_extract(spec,'$.key')='gemini'", root).spec,
    );
    expect(original.goal).not.toBe('用户编辑的职责');
    expect(
      JSON.parse(s.need('SELECT body FROM definitions WHERE id=? AND version=2', guidedId).body)
        .members[0].goal,
    ).toBe('用户编辑的职责');
  } finally {
    await w.close();
    s.close();
  }
});
