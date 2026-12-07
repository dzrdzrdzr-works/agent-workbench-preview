import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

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
  'scripts/export-public.mjs', 'tests/unit/public-export.test.ts', 'docs/PUBLICATION.md', 'docs/PROCESS_CONTROL.md', 'docs/ACCOUNTS_AND_CHATS.md',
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
  ['docs/ARCHITECTURE.md', 'docs/UX.md', 'docs/PUBLICATION.md', 'docs/DESKTOP_API.md', 'docs/PROCESS_CONTROL.md', 'docs/ACCOUNTS_AND_CHATS.md', 'docs/decisions/0001-runtime.md'].includes(file);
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
prepared.set('README.md', Buffer.from(`# Agent Workbench

**把一句任务目标，变成能实际运行、逐项验收的多 Agent 团队画布。**

Agent Workbench 是 Windows 优先的本地协作工作台。你决定目标和执行边界，配置助手把它拆成岗位职责和协作关系。启动后，原生 Agent 在各自的会话中工作，画布记录每一步收到了什么、交付了什么。

**提出目标 → 按职责组队 → 预览并启动 → 查看实际交付与验收**

## 画布怎样工作

1. **按职责组队。** 配置助手为每个岗位写清工作、输入、交付物和验收条件。计划先预览并保存为草稿，你可以在画布上调整成员、模型与连线。
2. **用两种线安排协作。** 消息连线负责派活、交流和回信。交付连线负责等待前置产物，并把已验收的结果作为下游输入。
3. **接入原生 Agent。** 使用自己安装的 Codex、Antigravity、DeepSeek Harness 等执行器。可选模型及推理档位来自执行器。外部 Agent 可以通过本机 MCP 预览计划、编辑草稿和查询任务，启用启动权限后也可以发起执行。
4. **逐步核对运行。** 在过程控制台查看已记录的输入、公开工具回执、审批、产物版本和验收结果。运行中的控制适用范围由执行器能力决定。

| 你想做什么 | 画布怎么连 |
| --- | --- |
| A 派活给 B，收到回复后继续决定 | A → B 使用「必答」消息连线，B 的回复进入 A 的下一轮。 |
| B 等 A 交付后接着做 | A → B 使用交付连线，A 的验收产物进入 B 的输入。 |

[画布操作](docs/UX.md) · [配置助手与 MCP 接入](docs/DESKTOP_API.md) · [过程控制与权限边界](docs/PROCESS_CONTROL.md)

## DSH 实跑示例

给配置助手一份合成账单，要求分别整理凭据、核算和复核。三个岗位各自在 DeepSeek Harness 中完成一次执行，工作台验收了三份交付。

\`\`\`mermaid
flowchart LR
  A["A · 凭据整理"] -->|清单| B["B · 独立核算"]
  A -->|原始明细| C["C · 逐笔复核"]
  B -->|算式与结论| C
\`\`\`

复核岗同时收到原始明细和核算结果，独立重算出 405 元，确认申报的 420 元高出 15 元。示例使用合成数据，复现条件见 [验证状态](docs/STATUS.md)。

## 开始使用

Windows x64 技术预览的安装包和 SHA-256 校验文件可在 GitHub Releases 下载。安装包的签名状态写在发布说明。

打开应用 → 安装并登录一个原生执行器 → 在「连接与设置」检测 → 打开「配置助手」描述目标 → 预览分工 → 打开任务画布并启动。

源码构建需要 Node 24.13–24.x 和 pnpm 11.8.0。真正运行模型时使用你在原版执行器中的账户。

\`\`\`powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
\`\`\`

浏览器模式先运行 \`pnpm build\` 再运行 \`pnpm start\`。生成 Windows 安装包使用 \`pnpm package:win\`。

## 验证与现状

\`pnpm typecheck\`、\`pnpm lint\`、\`pnpm build\`、\`pnpm test\`、\`pnpm test:integration\`、\`pnpm test:e2e\` 覆盖构建和受控回归。显式启动真实任务会使用所选模型账户的额度。

执行器入口、握手、登录、真实推理和团队协作分别验证。见 [执行器范围](docs/PROVIDERS.md)、[当前状态](docs/STATUS.md)、[验收范围](docs/ACCEPTANCE.md)、[架构](docs/ARCHITECTURE.md) 与 [界面操作](docs/UX.md)。

## 本地数据与公开内容

Windows 工作区默认位于 %LOCALAPPDATA%\\Agent Workbench\\workspace。原版执行器管理其认证，按任务和所选账户处理模型输入。

本仓库提供技术预览源码供查阅。第三方依赖的许可证随依赖附带，桌面包包含 \`THIRD_PARTY_NOTICES.txt\`。公开快照的范围和重建步骤见 [公开说明](docs/PUBLICATION.md)。
`));
prepared.set('AGENTS.md', Buffer.from('# 工程约定\n\nWindows 优先，运行数据保存在本地应用数据目录。修改后运行 pnpm typecheck、pnpm test 及相关集成检查。真实模型测试必须显式授权；握手、受控测试与真实推理分别报告。所有执行经持久派发及 fencing 校验。公开内容不得包含凭据、个人路径、聊天、运行数据库、原生会话标识或开发者个人验收原件。\n'));
const publicVersion = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version ?? '未指定';
prepared.set('docs/STATUS.md', Buffer.from('# 验证状态\n\n当前为 Windows 技术预览 ' + publicVersion + '。界面、调度、消息路由和权限边界的受控回归见 [验收范围](ACCEPTANCE.md)。\n\n## 真实执行\n\n- DeepSeek Harness 已在隔离测试工作区运行合成账单示例，配置助手保存计划，三岗位各完成一个原生会话并交付，复核岗验证了 405 元明细与 420 元申报的 15 元差额。\n- Codex 和 Google Antigravity 有真实多成员协作记录。OpenCode 已完成一次实际任务、产物验收和原会话恢复。\n- Copilot CLI、Qwen Code 的检查停在登录。Kimi Code 的一次派发没有得到确认终态。其他账户、模型及组合需要分别验证。\n\n## 复现 DSH 示例\n\n安装并登录带 ACP 的 DeepSeek Harness，在「连接与设置」确认执行器，然后在「配置助手」启用职责拆分。输入三项合成支出 120 元、85 元、200 元，申报总额 420 元，要求 DSH 分别担任整理、核算、复核岗位。让核算岗接收整理结果，复核岗接收前两岗的交付。保存草稿，检查三条交付连线后手动启动。\n'));
prepared.set('docs/PROVIDERS.md', Buffer.from('# 执行器与验证边界\n\n提供 Codex app-server、Google Antigravity ACP、条件适用的旧版 Gemini CLI、DSH、OpenCode、Copilot CLI、Qwen Code、Kimi Code 入口。Claude 不在本项目范围。\n\n程序被发现 → 协议握手 → 登录和模型选择 → 实际模型响应 → 工具回执 → 团队交付，是不同的检查阶段。状态必须分别呈现。当前实测边界见 [状态](STATUS.md)。\n\n原版 CLI 负责认证；工作台不提供或分发开发者账号。模型、参数及能力依安装版本和账户实际回执动态读取。严格限制没有经验证的后端执行能力时拒绝启动；文件工作树不等于操作系统沙箱。工具路由、预算、输出与完成检查在工作台运行时执行，未经过代理的 CLI 内部动作不保证全部可审计。\n\n普通检查不发起模型提示。只有显式真实任务测试才消耗模型额度；不得把受控替身结果当成真实模型验收。\n'));
prepared.set('docs/ACCEPTANCE.md', Buffer.from('# 验收范围\n\n本公开快照提供源码与可复现的检查入口，不附开发者个人环境的原始回执。\n\n| 检查 | 命令与范围 |\n| --- | --- |\n| 静态检查 | pnpm typecheck；pnpm lint |\n| 单元与协议 | pnpm test；包含受控协议响应 |\n| 调度与恢复 | pnpm test:integration；包含合成材料及故障替身 |\n| 界面 | pnpm build 后运行 pnpm test:e2e；不代表真实模型协作 |\n| Windows 构建 | pnpm package:win；pnpm smoke:desktop |\n| 真实模型 | 显式运行 pnpm test:live 或 native:check --live；需要本人登录且使用模型额度 |\n\n当前仍未完成的验证见 [状态](STATUS.md)。运行成功、模型作答、工具调用和交付验收分别报告。\n'));
prepared.set('docs/IMPLEMENTATION_PLAN.md', Buffer.from('# 实施范围\n\n多执行器 → 独立会话 → 任务和职责 → 触发与协作 → 定向消息 → 验收与团队交付 → 时间线和因果追溯。\n\nP0：本地服务、SQLite、桌面与协议发现。\nP1：持久派发、独立会话与实际通信闭环。\nP2：团队模板、嵌套、职责与独立任务。\nP3：触发、协作、依赖、预算与有界执行。\nP4：输入范围、工具权限、输出与复核。\nP5：真实事件、时间线与因果图。\nP6：恢复、Windows 交付与逐项验证。\n\n这些是工程目标，不能仅依据阶段名称断言已全部完成。当前边界见 STATUS.md。原开发过程中的个人要求、聊天与运行记录不随公开源码分发。\n'));
prepared.set('docs/evidence/README.md', Buffer.from('# 验收材料的公开范围\n\n开发者个人环境的原生 session/turn 标识、原始回执、工作区记录及截图不包含在公开快照中。合成测试和复现脚本保留在 tests 与 scripts。真实模型结果的范围在 STATUS.md 单列；没有公开原件的记录不构成可独立复核的完整公开证据。\n'));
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
  if (identityNames.some(name => text.includes(name))) violations.push({ file, kind: 'commit-author-name' });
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
