import assert from 'node:assert/strict';
import { _electron as electron } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const exe = resolve(process.argv[2] ?? 'release/win-unpacked/Agent Workbench.exe');
const sandbox = resolve('.local', 'project-install-' + randomUUID()),
  sample = join(sandbox, 'sample-project');
mkdirSync(join(sample, 'src'), { recursive: true });
const workbenchData = join(sandbox, 'data');
const vars = Object.fromEntries(
  Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string'),
);
const local = resolve('.local/bin');
const app = await electron.launch({
  executablePath: exe,
  args: [],
  cwd: dirname(exe),
  env: {
    ...vars,
    WORKBENCH_DATA_DIR: workbenchData,
    WORKBENCH_SHELL_DATA: join(sandbox, 'shell'),
    ...(existsSync(local) ? { WORKBENCH_TOOLS_DIR: local } : {}),
  },
  timeout: 60000,
});
let nativeDirectoryDialog = false,
  capabilityProof: Record<string, unknown> = {};
try {
  // Intercept the OS chooser in this isolated app process to choose a fixture deterministically.
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async (windowOrOptions, options?:import('electron').OpenDialogOptions) => {
      const config = options ?? windowOrOptions;
      if (
        !('properties' in config) ||
        !Array.isArray(config.properties) ||
        !config.properties.includes('openDirectory')
      )
        throw Error('Folder chooser did not request a directory');
      return { canceled: false, filePaths: [path] };
    };
  }, sample);
  const p = await app.firstWindow();
  await p.getByRole('button', { name: '项目', exact: true }).click();
  await p.getByRole('button', { name: '添加本地项目', exact: true }).click();
  const form = p.getByRole('dialog');
  await form.getByLabel('项目名称', { exact: true }).fill('产品验收项目');
  await form.getByRole('button', { name: '选择文件夹', exact: true }).click();
  await form.getByLabel('项目目录', { exact: true }).evaluate(
    (el: HTMLInputElement) =>
      new Promise<void>((ok, no) => {
        if (el.value) {
          ok();
          return;
        }
        let checks = 0;
        const t = setInterval(() => {
          if (el.value) {
            clearInterval(t);
            ok();
          } else if (++checks === 50) {
            clearInterval(t);
            no(Error('Native picker did not return a directory'));
          }
        }, 100);
      }),
  );
  nativeDirectoryDialog = (await form.getByLabel('项目目录', { exact: true }).inputValue()) === sample;
  assert.ok(nativeDirectoryDialog);
  await form.getByRole('button', { name: '保存项目' }).click();
  await p.getByRole('heading', { name: '产品验收项目' }).waitFor();
  await p.getByRole('button', { name: '团队与职责', exact: true }).click();
  await p.getByRole('button', { name: '使用此团队' }).click();
  await form.getByLabel('任务目标', { exact: true }).fill('验证草稿能关联项目');
  await form.getByRole('button', { name: '预览启动计划' }).click();
  await form.getByRole('button', { name: '创建任务', exact: true }).click();
  await p.getByRole('button', { name: '设置项目与成员' }).click();
  await form
    .getByRole('combobox', { name: '选择项目', exact: true })
    .selectOption({ label: '产品验收项目' });
  await form.getByLabel('工作子目录', { exact: true }).fill('src');
  await form.getByRole('button', { name: '保存草稿设置' }).click();
  await p
    .locator('.member')
    .filter({ hasText: 'Codex · 执行' })
    .getByText(realpathSync.native(join(sample, 'src')), { exact: true })
    .waitFor();
  await p.screenshot({ path: join(sandbox, 'installed-project-workbench.png') });
  const google = await p.evaluate(async () => {
    const r = await fetch('/api/executors/google?refresh=1');
    return r.json();
  });
  const codex = await p.evaluate(async () => {
    const r = await fetch('/api/executors/codex?refresh=1');
    return r.json();
  });
  assert.equal(google.evidence.protocol, 'ACP 1');
  assert.ok(
    google.evidence.features.some(
      (r: any) => r.id === 'additionalDirectories' && r.state === 'declared',
    ),
  );
  assert.equal(codex.evidence.protocol, 'Codex app-server v2');
  capabilityProof = {
    googleVersion: google.version,
    codexVersion: codex.version,
    googleAdditionalDirectories: true,
  };
} finally {
  await app.close();
}

const db = new DatabaseSync(join(workbenchData, 'workbench.sqlite'), { readOnly: true });
try {
  const root = db.prepare('SELECT status FROM runs WHERE parent IS NULL').get()!;
  assert.equal(root.status, 'draft');
  assert.equal(
    db.prepare("SELECT cwd FROM sessions WHERE provider='codex'").get()?.cwd,
    realpathSync.native(join(sample, 'src')),
  );
  const turns = db.prepare('SELECT count(*) n FROM model_turns').get()?.n,
    native = db.prepare('SELECT count(*) n FROM sessions WHERE native IS NOT NULL').get()?.n;
  assert.equal(turns, 0);
  assert.equal(native, 0);
  const info = JSON.parse(
    readFileSync(join(dirname(exe), 'resources', 'workbench', 'build-info.json'), 'utf8'),
  );
  const proof = {
    sourceCommit: info.sourceCommit,
    folderPickerIPC: nativeDirectoryDialog,
    draftSurvivedProjectSelection: true,
    actualTaskDirectory: 'sample-project/src',
    modelTurns: turns,
    nativeSessions: native,
    ...capabilityProof,
  };
  writeFileSync(join(sandbox, 'receipt.json'), JSON.stringify(proof, null, 2) + '\n');
  console.log('Verified installed project workspace', sandbox, JSON.stringify(proof));
} finally {
  db.close();
}
