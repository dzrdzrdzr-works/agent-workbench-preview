import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from '@playwright/test';
import { executors, expandedIds, isProvider, type Provider } from '../packages/contracts/executors.ts';
import { projectCliPath, resolveCli, openCli } from '../packages/adapters/process.ts';
import { probeMany } from '../packages/adapters/probe.ts';
import { initializeAcp, acpArgs, resumeMethod } from '../packages/adapters/acp.ts';
import { Rpc } from '../packages/adapters/rpc.ts';
import { Broker } from '../packages/tools/broker.ts';
import { Store, id } from '../packages/storage/store.ts';
import { setLocation } from '../packages/adapters/settings.ts';
import { receipt } from './receipt.ts';

const matrix = process.argv.slice(2).includes('--matrix');
const args = process.argv.slice(2).filter((a) => a !== '--' && a !== '--matrix');
const options = new Map<string, string>();
for (let i = 0; i < args.length; i += 2) {
  if (!['--live', '--exe', '--model'].includes(args[i]) || !args[i + 1] || options.has(args[i]))
    throw Error('native:check [--live <executor> --exe <Windows app> --model <model>]');
  options.set(args[i], args[i + 1]);
}
if (!options.has('--live')) {
  if (options.size) throw Error('桌面和模型参数需要显式指定 --live');
  const statuses = await probeMany(expandedIds);
  console.log(
    JSON.stringify(
      {
        mode: 'handshake-only',
        sessionNew: 0,
        modelPrompts: 0,
        executors: statuses.map((p) => ({
          provider: p.provider,
          installed: p.installed,
          version: p.version,
          protocol: p.protocol,
          auth: p.auth,
          resume: p.capabilities.resume?.evidence,
        })),
      },
      null,
      2,
    ),
  );
} else {
  const provider = options.get('--live');
  if (!isProvider(provider) || !expandedIds.includes(provider)) throw Error('请选择一个新增原生执行器');
  await installedTurn(provider, options.get('--model'), options.get('--exe'));
}
async function installedTurn(provider: Provider, model?: string, executable?: string) {
  const exe = resolve(executable ?? 'release/win-unpacked/Agent Workbench.exe');
  if (!existsSync(exe)) throw Error('请指定已构建或安装的 Windows 程序');
  const runDir = resolve('.local', 'native-live-' + id()),
    tag = 'WB-NATIVE-' + id().slice(0, 8);
  mkdirSync(runDir, { recursive: true });
  const store = new Store(runDir);
  try {
    for (const key of matrix ? expandedIds : [provider]) {
      const local = projectCliPath(key);
      if (local) store.tx(() => setLocation(store, key, local));
    }
    if (!resolveCli(provider)) throw Error('未找到此执行器');
  } finally {
    store.close();
  }
  // The DSH smoke uses the existing vendor environment key in a clean vendor workspace.
  // Regular interactive use keeps the user-selected native CLI home and login.
  const dshHome =
    provider === 'dsh' && process.env.DEEPSEEK_API_KEY ? join(runDir, 'vendor-home') : undefined;
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'),
    ),
    WORKBENCH_DATA_DIR: runDir,
    WORKBENCH_SHELL_DATA: join(runDir, 'shell'),
  };
  if (dshHome) env.DSH_HOME = dshHome;
  const app = await electron.launch({
    executablePath: exe,
    args: [],
    cwd: dirname(exe),
    env,
    timeout: 50000,
  });
  let db: DatabaseSync | undefined,
    root = '';
  try {
    const page = await app.firstWindow();
    await page.getByRole('heading', { name: '工作台', exact: true }).waitFor();
    await page.getByRole('button', { name: '连接与设置', exact: true }).click();
    assert.equal(await page.locator('article').count(), 8);
    for (const id of expandedIds)
      await page.getByRole('heading', { name: executors[id].label, exact: true }).waitFor();
    if (matrix) {
      const [checked] = await Promise.all([
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/diagnostics' && r.request().method() === 'POST',
          { timeout: 180000 },
        ),
        page.getByRole('button', { name: '检测执行器', exact: true }).click(),
      ]);
      assert.ok(checked.ok(), '诊断 API 返回错误');
      assert.equal((await checked.json()).length, 8);
      const report = await page.evaluate(async () => {
        const s = await (await fetch('/api/state')).json();
        return {
          sessions: s.sessions.length,
          modelTurns: s.turns.length,
          checks: s.providers.map(
            (p: {
              provider: string;
              version: string;
              installed: boolean;
              protocol: boolean;
              capabilities: Record<string, { evidence?: string }>;
            }) => ({
              id: p.provider,
              version: p.version,
              installed: p.installed,
              handshake: p.protocol,
              resume: p.capabilities.resume?.evidence,
            }),
          ),
        };
      });
      assert.equal(report.sessions, 0);
      assert.equal(report.modelTurns, 0);
      writeFileSync(join(runDir, 'installed-matrix.json'), JSON.stringify(report, null, 2));
      for (const id of expandedIds)
        assert.ok(
          report.checks.some((p: { id: string; handshake: boolean }) => p.id === id && p.handshake),
          '安装版协议握手失败 ' + id,
        );
      console.log('Installed matrix verified: five native ACP handshakes, zero sessions');
    }
    await page.getByRole('button', { name: '新建任务', exact: true }).first().click();
    await page.getByRole('button',{name:'高级配置',exact:true}).click();
    const form = page.getByRole('dialog');
    await form
      .getByLabel('任务目标')
      .fill(
        'Use only workbench_submit_task once with value {"summary":"' + tag + '"} and finish this turn.',
      );
    await form.getByRole('combobox', { name: '执行器', exact: true }).selectOption(provider);
    if (model) {
      await form.getByRole('combobox', { name: '模型', exact: true }).selectOption('@manual');
      await form.getByRole('textbox', { name: '模型 ID', exact: true }).fill(model);
    }
    await form.getByRole('button', { name: '预览启动计划' }).click();
    await form.getByRole('button', { name: '创建任务', exact: true }).click();
    await page.getByRole('button', { name: '启动', exact: true }).click();
    db = new DatabaseSync(join(runDir, 'workbench.sqlite'), { readOnly: true });
    root = String(db.prepare('SELECT id FROM runs WHERE parent IS NULL').get()?.id);
    console.log('Native Windows run', provider, root);
    const deadline = Date.now() + 230000;
    while (Date.now() < deadline) {
      const rows = db.prepare('SELECT status,reason FROM runs WHERE root=? ORDER BY rowid').all(root);
      if (rows[0]?.status === 'succeeded') break;
      const terminal = rows.find((r) =>
        ['failed', 'unknown', 'cancelled', 'rework', 'waiting_input'].includes(String(r.status)),
      );
      if (terminal)
        throw Error(
          '执行器未交付 · ' + terminal.status + ' · ' + (terminal.reason || '尚无合格工具回执'),
        );
      await new Promise((ok) => setTimeout(ok, 400));
    }
    assert.equal(db.prepare('SELECT status FROM runs WHERE id=?').get(root)?.status, 'succeeded');
  } finally {
    db?.close();
    await app.close();
  }
  const s = new Store(runDir);
  try {
    const r = receipt(s, root);
    assert.equal(r.sessions.length, 1);
    assert.equal(r.turns.length, 1);
    assert.equal(r.turns[0].state, 'completed');
    assert.ok(r.receipts.some((t) => t.tool === 'workbench_submit_task' && t.ok));
    assert.equal(r.artifacts.filter((a) => a.status === 'accepted').length, 2);
    const member = r.artifacts.find(
      (a) => JSON.parse(readFileSync(join(runDir, 'objects', a.hash), 'utf8')).summary === tag,
    );
    assert.ok(member);
    const identity = JSON.parse(
      s.need("SELECT body FROM events WHERE type='provider.identity' AND root=?", root).body,
    );
    const ss = s.need('SELECT * FROM sessions WHERE id=?', r.sessions[0].id),
      launch = resolveCli(provider)!;
    const broker = new Broker();
    let resumed = false;
    try {
      const bound = await broker.bind(() => {
        throw Error('恢复核对仅需协议回执');
      });
      const rpc = new Rpc(
        openCli(launch, await acpArgs(provider, launch), ss.cwd, dshHome ? { DSH_HOME: dshHome } : {}),
      );
      try {
        const init = await initializeAcp(rpc),
          method = resumeMethod(init.agentCapabilities);
        if (method) {
          const response = await rpc.request(
            method,
            { sessionId: ss.native, cwd: ss.cwd, mcpServers: [bound.server] },
            45000,
          );
          assert.ok(!response?.sessionId || response.sessionId === ss.native);
          resumed = true;
        }
        if (init.agentCapabilities?.sessionCapabilities?.close && resumed)
          await rpc.request('session/close', { sessionId: ss.native }, 3500);
      } finally {
        bound.release();
        rpc.close();
      }
    } finally {
      await broker.close();
    }
    const evidence = {
      provider,
      identity,
      root,
      nativeSession: ss.native,
      managedTurns: 1,
      toolReceipts: r.receipts,
      artifacts: r.artifacts,
      nativeResume: resumed,
      additionalPromptsOnResume: 0,
      build: JSON.parse(readFileSync(join(dirname(exe), 'resources/workbench/build-info.json'), 'utf8')),
    };
    writeFileSync(join(runDir, 'receipt.json'), JSON.stringify(evidence, null, 2));
    console.log('Verified', executors[provider].executor, identity.model, 'one model session', runDir);
  } finally {
    s.close();
  }
}
