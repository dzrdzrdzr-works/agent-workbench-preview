import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { previewRepository, previewSite, publicReadmes } from './public-readmes.mjs';

const args = process.argv.slice(2);
let root = process.cwd();
let destination;
for (let i = 0; i < args.length; i += 2) {
  if (!args[i + 1] || !['--root', '--out'].includes(args[i])) throw Error('export-public.mjs [--root source] --out new-directory');
  if (args[i] === '--root') root = resolve(args[i + 1]);
  else destination = resolve(args[i + 1]);
}
root = realpathSync(root);
destination ??= resolve(root, '..', 'agent-workbench-public-' + new Date().toISOString().replace(/[:.]/g, '-'));
if (existsSync(destination)) throw Error('公开快照目录必须尚不存在；不会覆盖已有文件。');
const git = (...parameters) => execFileSync('git', parameters, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
const additions = [
  'scripts/export-public.mjs', 'scripts/public-readmes.mjs', 'tests/unit/public-export.test.ts', 'docs/PUBLICATION.md', 'docs/PROCESS_CONTROL.md', 'docs/ACCOUNTS_AND_CHATS.md', 'docs/USAGE.md',
  'apps/web/src/ProcessConsole.tsx', 'packages/adapters/codex-approval.ts', 'packages/adapters/process-events.ts',
  'packages/contracts/process.ts', 'packages/orchestrator/process-control.ts', 'packages/orchestrator/process-view.ts',
  'tests/unit/codex-approval.test.ts', 'tests/unit/process-events.test.ts', 'tests/unit/rpc-wait.test.ts',
  'tests/integration/process-control.test.ts', 'tests/e2e/process-console.spec.ts',
  'apps/web/src/ResizeHandle.tsx', 'packages/domain/process-hierarchy.ts', 'tests/unit/process-hierarchy.test.ts',
  'apps/web/src/AccountsPage.tsx', 'apps/web/src/ComposeDraft.ts', 'apps/web/src/Connections.tsx', 'apps/web/src/ExistingChats.tsx',
  'packages/adapters/account-check.ts', 'packages/adapters/account-context.ts', 'packages/adapters/chat-history.ts', 'packages/adapters/codex-collaboration.ts', 'packages/adapters/live-connections.ts', 'packages/adapters/ssh-status.ts',
  'packages/orchestrator/account-switch.ts', 'packages/orchestrator/accounts.ts', 'packages/orchestrator/connections.ts', 'packages/orchestrator/native-team.ts',
  'tests/unit/connections.test.ts', 'tests/integration/accounts.test.ts', 'tests/e2e/management.spec.ts', 'tests/e2e/mock-connections.ts',
  'tests/fixtures/account-codex/codex.js', 'tests/fixtures/account-codex/agy.js',
  'apps/runtime/desktop-api.ts', 'docs/DESKTOP_API.md',
  'apps/web/src/AnalysisResults.tsx', 'apps/web/src/CanvasBoard.tsx', 'apps/web/src/CanvasBuilder.tsx',
  'apps/web/src/ConfigurationAssistant.tsx', 'apps/web/src/ControlHints.tsx', 'apps/web/src/Conversation.tsx',
  'apps/web/src/Dialog.tsx', 'apps/web/src/FreeTeam.tsx', 'apps/web/src/Home.tsx', 'apps/web/src/Interface.tsx',
  'apps/web/src/Libraries.tsx', 'apps/web/src/LinkEditor.tsx', 'apps/web/src/LiveCanvas.tsx',
  'apps/web/src/MaterialPicker.tsx', 'apps/web/src/PhaseEditor.tsx', 'apps/web/src/RecordView.tsx',
  'apps/web/src/RoutingBoard.tsx', 'apps/web/src/canvas.css', 'apps/web/src/studio.css',
  'packages/contracts/communication.ts', 'packages/contracts/configuration.ts',
  'packages/domain/analysis-team.ts', 'packages/domain/communication.ts', 'packages/messaging/mail.ts',
  'packages/messaging/materials.ts', 'packages/orchestrator/communication.ts',
  'packages/orchestrator/configuration.ts', 'packages/orchestrator/dependency-inputs.ts', 'packages/orchestrator/membership.ts',
  'scripts/configuration-mcp.ts', 'scripts/desktop-api.ts',
  'tests/e2e/canvas.spec.ts', 'tests/e2e/interface.spec.ts', 'tests/e2e/routing.spec.ts',
  'tests/integration/communication-rules.test.ts', 'tests/integration/communication.test.ts',
  'tests/integration/configuration.test.ts', 'tests/integration/desktop-api.test.ts',
];
const candidates = [...new Set([...tracked, ...additions.filter(p => existsSync(resolve(root, p)))])].sort();
const rootFiles = new Set(['.env.example', '.gitattributes', '.gitignore', 'eslint.config.js', 'package.json', 'playwright.config.ts', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', '启动工作台.cmd']);
const textFile = /\.(?:[cm]?[jt]sx?|json|md|ya?ml|cmd|css|html|example)$/i;
const sourceFile = /\.(?:[cm]?[jt]sx?|json|css|html|ico)$/i;
const permitted = file => rootFiles.has(file) ||
  (/^(?:apps|packages|scripts|tests)\//.test(file) && sourceFile.test(file)) ||
  file === '.github/workflows/verify.yml' ||
  ['docs/ARCHITECTURE.md', 'docs/UX.md', 'docs/PUBLICATION.md', 'docs/DESKTOP_API.md', 'docs/PROCESS_CONTROL.md', 'docs/ACCOUNTS_AND_CHATS.md', 'docs/USAGE.md', 'docs/decisions/0001-runtime.md'].includes(file);
const unreviewed = git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(file => file && permitted(file) && !additions.includes(file));
if (unreviewed.length) throw Error('发现尚未登记到公开范围的源码，请先审查：' + unreviewed.join('、'));
const forbidden = /(?:^|\/)(?:\.git|\.local|\.codex|node_modules|release|dist|backups|test-results|playwright-report)(?:\/|$)|(?:^|\/)(?:auth\.json|oauth_creds\.json|\.env(?:\..*)?)$|\.(?:sqlite(?:-.*)?|db|db-.*|pem|key|p12|pfx|har|log|jsonl|zip|exe)$/i;
let identityEmails = [];
let identityNames = [];
try {
  identityEmails = [...new Set(git('log', '--all', '--format=%ae%n%ce').trim().split('\n').filter(Boolean))];
  identityNames = [...new Set(git('log', '--all', '--format=%an%n%cn').trim().split('\n').filter(name => name.length > 2 && !/codex|agent.workbench|\[bot\]/i.test(name)))];
}
catch { /* An uncommitted source fixture has no history. */ }
const genericEmail = value => /@(?:example\.(?:com|org|invalid)|localhost|local)$|@users\.noreply\.github\.com$/i.test(value);
const publicLinkFiles = new Set(['README.md', 'README.zh-CN.md', 'docs/USAGE.md', 'scripts/public-readmes.mjs']);
const publicPreviewLink = new RegExp('(?:' + [previewRepository, previewSite.slice(0, -1)]
  .map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ")(?=$|[\\s/#?)\"'])", 'g');
const rules = [
  ['private-key', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
  ['credential', /\b(?:gh[pousr]_[A-Za-z0-9_]{24,}|github_pat_[A-Za-z0-9_]{35,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,}|AIza[\w-]{35})\b/],
  ['url-credential', /https?:\/\/[^\s/:@]+:[^\s/@]+@/],
  ['access-url', /[?&#](?:token|api_key|access_token|signature|bootstrap|open)=[A-Za-z0-9_.-]{16,}/i],
  ['personal-directory', /[A-Za-z]:[\\/]+(?:Users|tpc|DESKTOP|GameProjects|CODEX|LocalModels)[\\/]+[^\s"<>]+/i],
  ['private-network', /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b/],
];
const prepared = new Map();
const excluded = [];
const violations = [];
for (const file of candidates) {
  if (!permitted(file) || (forbidden.test(file) && file !== '.env.example')) { excluded.push(file); continue; }
  const full = resolve(root, file);
  const path = relative(root, realpathSync(full));
  if (lstatSync(full).isSymbolicLink() || isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) throw Error('拒绝越出源码目录的文件：' + file);
  let content = readFileSync(full);
  if (file === 'docs/UX.md') content = Buffer.from(content.toString('utf8').replace(/\]\(evidence\/[^)]+\)/g, '](evidence/README.md)'));
  prepared.set(file, content);
}
const publicVersion = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version ?? '未指定';
for (const [file, markdown] of Object.entries(publicReadmes(publicVersion))) {
  prepared.set(file, Buffer.from(markdown));
}
prepared.set('AGENTS.md', Buffer.from('# 工程约定\n\nWindows 优先，运行数据保存在本地应用数据目录。修改后运行 pnpm typecheck、pnpm test 及相关集成检查。真实模型测试必须显式授权；握手、受控测试与真实推理分别报告。所有执行经持久派发及 fencing 校验。公开内容不得包含凭据、个人路径、聊天、运行数据库、原生会话标识或开发者个人验收原件。\n'));
prepared.set('docs/STATUS.md', Buffer.from(`# 实测摘要

## DeepSeek Harness 对账示例

在 Windows 技术预览 v0.11.2 的桌面版里，三个独立的 DeepSeek Harness 会话一起核对了一份合成报销单。配置助手先保存分工，随后三个岗位依次交付。

- 整理岗把三笔原始明细交给核算岗和复核岗。
- 核算岗独立加总，再把计算过程交给复核岗。
- 复核岗收到两份材料，重新算出合计 **405 元**，与申报的 **420 元**相差 **15 元**。三项交付均通过验收。

## 在你的电脑上做一次

1. 安装并登录带 ACP 的 DeepSeek Harness，在「连接与设置」中找到它。
2. 在「配置助手」里选 DeepSeek Harness。请它安排整理、核算和复核三个岗位，使用三笔合成支出 120、85、200 元，申报金额填 420 元。
3. 核对三条交付连线。整理岗发给核算岗和复核岗，核算岗再发给复核岗。保存草稿并启动，在复核岗的输入中查看两份材料。

## 其他实测

Codex 和 Google Antigravity 完成过多成员协作。OpenCode 完成过一次实际任务、产物验收和原会话恢复。[查看执行器与验证范围](PROVIDERS.md)。

## English summary

In the v0.11.2 Windows preview, three separate DeepSeek Harness sessions reviewed a synthetic expense claim. The first sent three line items to the calculator and the reviewer. The calculator also sent its working to the reviewer. The reviewer recomputed the total of **¥405** and found a **¥15** difference from the claimed **¥420**. All three deliveries passed their checks.

To try it, connect DeepSeek Harness and ask the configuration assistant to set up the same three roles with amounts of 120, 85, and 200 yuan. Before starting the draft, check that the reviewer will receive both the original entries and the calculation.
`));
prepared.set('docs/PROVIDERS.md', Buffer.from(`# 选择执行器

工作台通过本机原版工具接入 Codex、Google Antigravity 和 DeepSeek Harness。也提供适用版本的 Gemini CLI、OpenCode、Copilot CLI、Qwen Code 和 Kimi Code 入口。[查看实测摘要](STATUS.md)。

你可以在「连接与设置」中查看程序是否已找到、协议是否连通，以及 CLI 返回的模型选项。实际可用的选项随工具版本和账号而定。

登录在原版工具里完成。工作台按任务设置传递材料、记录交付和执行验收。执行器能访问哪些文件和工具，取决于你给它的权限及其自身的隔离设置。

检测程序和连接状态时只检查本机入口或协议。向配置助手发送请求、续聊或运行任务会使用原版工具，可能消耗自己的订阅或 API 额度。[使用与数据](USAGE.md#简体中文)。
`));
prepared.set('docs/ACCEPTANCE.md', Buffer.from(`# 验收范围

公开源码包含测试和复现入口。

| 检查 | 命令与范围 |
| --- | --- |
| 静态检查 | pnpm typecheck、pnpm lint |
| 单元与协议 | pnpm test，包含受控协议响应 |
| 调度与恢复 | pnpm test:integration，使用合成材料和故障替身 |
| 界面 | pnpm build 后运行 pnpm test:e2e，使用受控协议 |
| Windows 构建 | pnpm package:win、pnpm smoke:desktop |
| 真实模型 | pnpm test:live 或 native:check --live，使用你登录的原版工具和账户额度 |

[实测摘要](STATUS.md)列出实际完成的模型任务和交付。
`));
prepared.set('docs/IMPLEMENTATION_PLAN.md', Buffer.from('# 实施范围\n\n多执行器 → 独立会话 → 任务和职责 → 触发与协作 → 定向消息 → 验收与团队交付 → 时间线和因果追溯。\n\nP0：本地服务、SQLite、桌面与协议发现。\nP1：持久派发、独立会话与实际通信闭环。\nP2：团队模板、嵌套、职责与独立任务。\nP3：触发、协作、依赖、预算与有界执行。\nP4：输入范围、工具权限、输出与复核。\nP5：真实事件、时间线与因果图。\nP6：恢复、Windows 交付与逐项验证。\n\n这些是工程目标，不能仅依据阶段名称断言已全部完成。当前边界见 STATUS.md。原开发过程中的个人要求、聊天与运行记录不随公开源码分发。\n'));
prepared.set('docs/evidence/README.md', Buffer.from(`# 公开验证材料

[实测摘要](../STATUS.md)介绍已完成的模型任务、交付和复现步骤。原始会话和工作区记录由开发者保存在本机。

合成测试和复现脚本在 tests 与 scripts 中。
`));
if (existsSync(resolve(root, 'docs/REQUIREMENTS.md'))) {
  const rows = readFileSync(resolve(root, 'docs/REQUIREMENTS.md'), 'utf8').split(/\r?\n/).filter(line => /^\| R\d\d \|/.test(line));
  prepared.set('docs/REQUIREMENTS.md', Buffer.from('# 需求与实现入口\n\n此表用于定位设计目标与源码；不是全部功能已通过公开版验收的声明。原私有仓库管理记录和个人验收原件不包含在本快照。\n\n| ID | 目标 | 实现入口 |\n| --- | --- | --- |\n' + rows.map(line => {
    const cells = line.split('|').map(x => x.trim());
    return '| ' + cells.slice(1, 4).map((cell, i) => cells[1] === 'R01' && i === 1 ? '源码发布与隐私边界' : cell).join(' | ') + ' |';
  }).join('\n') + '\n'));
}
for (const [file, bytes] of prepared) {
  if (!textFile.test(file) && file !== '.gitattributes' && file !== '.gitignore') continue;
  let text = bytes.toString('utf8').replace(/\r\n/g, '\n');
  // Preserve Windows launcher bytes in the public Git tree and source archives.
  if (file === '.gitattributes') text = text.replace(/^\*\.cmd text eol=crlf$/m, '*.cmd -text');
  if (file.endsWith('.cmd')) text = text.replace(/\n/g, '\r\n');
  prepared.set(file, Buffer.from(text));
  for (const [kind, pattern] of rules) if (pattern.test(text)) violations.push({ file, kind });
  if (identityEmails.some(email => !genericEmail(email) && text.includes(email))) violations.push({ file, kind: 'commit-author-email' });
  // The reviewed public repository and site links may include a historical author name.
  const authorText = publicLinkFiles.has(file) ? text.replace(publicPreviewLink, '') : text;
  if (identityNames.some(name => authorText.includes(name))) violations.push({ file, kind: 'commit-author-name' });
  if (file !== 'pnpm-lock.yaml') {
    const emails = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [];
    if (emails.some(email => !genericEmail(email))) violations.push({ file, kind: 'contact-address' });
  }
}
if (violations.length) {
  console.error(JSON.stringify({ status: 'blocked', findings: violations }, null, 2));
  process.exitCode = 1;
} else {
  const files = [...prepared].map(([path, content]) => ({ path, bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') }));
  const manifest = { createdAt: new Date().toISOString(), gitHistoryIncluded: false, rawEvidenceIncluded: false, developerScreenshotsIncluded: false, runtimeDataIncluded: false, findings: [], files };
  prepared.set('PUBLIC_MANIFEST.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
  mkdirSync(destination, { recursive: true });
  for (const [file, content] of prepared) { const target = resolve(destination, file); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content, { flag: 'wx' }); }
  console.log(JSON.stringify({ status: 'ready-for-review', destination, files: prepared.size, excludedFiles: excluded.length, gitHistoryIncluded: false, rawEvidenceIncluded: false, matches: [] }, null, 2));
}
