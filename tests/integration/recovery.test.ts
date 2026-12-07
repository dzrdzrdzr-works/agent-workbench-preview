import { it, expect } from 'vitest';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../packages/storage/store.ts';
import { Workbench } from '../../packages/orchestrator/workbench.ts';
import { exportIntent, drainEffects, reconcileEffect } from '../../packages/tools/effects.ts';
import { requestBackup, finishBackup } from '../../packages/storage/backup.ts';
it('未知写入保留 intent；重开不重复写入；人工核对摘要并备份一致快照', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-effect-'));
  const s = new Store(dir),
    w = new Workbench(s);
  let effect = '',
    path = '';
  try {
    const root = s.tx(() => w.create({ title: '导出', members: [{ key: 'A' }] })).id;
    const r = s.need('SELECT * FROM runs WHERE parent=?', root);
    const ev = s.need('SELECT id FROM events WHERE run=?', r.id).id;
    const a = w.artifacts.publish(
      { root, run: r.id, generation: 1 },
      null as unknown as string,
      '交付结果',
      { summary: 'ok' },
      ev,
      true,
    );
    const intent = s.tx(() => exportIntent(s, a.artifactId));
    effect = intent.id;
    path = intent.path;
    expect(() =>
      drainEffects(s, 'worker', () => {
        throw Error('crash after write');
      }),
    ).toThrow();
    expect(existsSync(path)).toBe(true);
    expect(s.need('SELECT state FROM external_effects').state).toBe('sent');
  } finally {
    await w.close();
    s.close();
  }
  const again = new Store(dir);
  try {
    again.exec('UPDATE external_effects SET until_ms=0');
    drainEffects(again, 'new');
    expect(again.need('SELECT state FROM external_effects').state).toBe('unknown');
    drainEffects(again, 'new');
    expect(again.tx(() => reconcileEffect(again, effect, undefined, '读取导出文件核对')).status).toBe(
      'confirmed',
    );
    const b = requestBackup(again);
    await finishBackup(again, b.id);
    const restored = new Store(b.path);
    expect(restored.all('SELECT * FROM artifacts')).toHaveLength(1);
    expect(restored.need('PRAGMA integrity_check').integrity_check).toBe('ok');
    restored.close();
  } finally {
    again.close();
  }
});
it('暂停和取消竞争、选材替换、只读重放与分支', async () => {
  const s = new Store(mkdtempSync(join(tmpdir(), 'aw-lifecycle-')));
  const seen: string[] = [];
  const w = new Workbench(s, async (spec) => {
    spec.session('sess-' + seen.length);
    spec.dispatch();
    spec.accepted('t-' + seen.length);
    seen.push(spec.prompt);
    await new Promise<void>((ok) => {
      spec.signal.addEventListener('abort', () => ok(), { once: true });
    });
    return { text: 'end' };
  });
  try {
    const root = s.tx(() =>
      w.create({
        title: '控制',
        strategy: 'sequence',
        inputs: { private: 'PRIVATE-HISTORY' },
        members: [{ key: 'A', inputKeys: ['private'] }, { key: 'B' }],
      }),
    ).id;
    s.tx(() => w.launch(root));
    w.tick();
    const a = s.need("SELECT * FROM runs WHERE parent=? AND name='A'", root);
    const cmd = (action: string, data: any) => s.tx(() => w.command(action, data));
    cmd('pause', { id: root });
    cmd('stop', { id: a.id });
    expect(s.need('SELECT status FROM runs WHERE id=?', a.id).status).toBe('stopping');
    w.tick();
    await Promise.all([...w.running.values()].map((h) => h.done));
    expect(s.need('SELECT status FROM runs WHERE id=?', a.id).status).toBe('cancelled');
    cmd('replace', { id: a.id, provider: 'google', artifacts: [] });
    w.tick();
    expect(seen.length).toBe(1);
    cmd('resume', { id: root });
    w.tick();
    expect(seen.length).toBe(2);
    expect(seen[1]).not.toContain('PRIVATE-HISTORY');
    expect(s.all('SELECT * FROM sessions WHERE run=?', a.id)).toHaveLength(2);
    const event = s.need("SELECT id FROM events WHERE type='turn.prepared' ORDER BY seq LIMIT 1");
    const before = s.all('SELECT * FROM model_turns').length;
    s.events(0, root);
    expect(s.all('SELECT * FROM model_turns')).toHaveLength(before);
    cmd('stop', { id: a.id });
    w.tick();
    await Promise.all([...w.running.values()].map((h) => h.done));
    const fork = cmd('branch', { id: root, event: event.id });
    expect(fork.id).not.toBe(root);
    w.tick();
    expect(seen.length).toBe(3);
  } finally {
    await w.close();
    s.close();
  }
});
