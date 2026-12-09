export const previewRepository = 'https://github.com/dzrdzrdzr-works/agent-workbench-preview';
export const previewSite = 'https://dzrdzrdzr-works.github.io/agent-workbench-preview/';

export function publicReadmes(version) {
  const taggedVersion = typeof version === 'string' && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)
    ? version : null;
  const releases = previewRepository + '/releases';
  const release = taggedVersion ? `${releases}/tag/v${taggedVersion}` : releases;
  const portable = taggedVersion
    ? `${releases}/download/v${taggedVersion}/Agent-Workbench-${taggedVersion}-Windows-x64-Portable.zip`
    : releases;
  const versionLabel = taggedVersion ? ` · v${taggedVersion}` : '';

  return {
    'README.md': `<p align="center">
  <a href="${previewSite}"><img src="${previewSite}assets/mark.svg" width="64" height="64" alt=""></a>
</p>

<h1 align="center">Agent Workbench</h1>

<p align="center"><strong>Put your coding agents on one canvas.</strong><br>
Connect the Codex, Antigravity, or DeepSeek Harness CLI you use.<br>
Give each agent a role and decide what it receives before it starts.</p>

<p align="center">
  <a href="${portable}"><strong>Download Windows x64 portable ZIP</strong></a> ·
  <a href="${previewSite}#demo">Try the interactive demo</a> ·
  <a href="${previewSite}">Website</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">Windows x64 technical preview${versionLabel} · <a href="${release}">Release and checksums</a> · <a href="docs/USAGE.md#english">Usage and data</a></p>

[![Illustrated code review on the Agent Workbench canvas. Open the interactive walkthrough.](${previewSite}assets/share-en.png)](${previewSite}#demo)

## Send a test result back to the original session

In the interactive example, Codex writes a CSV exporter, DeepSeek Harness tests how it handles zero, and Antigravity reviews the fix. The test agent sends the failing case back to the original coding session. The reviewer gets the updated patch and test results.

[Walk through the example](${previewSite}#demo) or [see how a desktop team handed off its work](${previewSite}#example).

| On the canvas | What happens |
| --- | --- |
| Assign a responsibility | Give each agent its own session, inputs, expected output and acceptance criteria. You can use the same tool for several roles. |
| Ask for a reply | A required message link lets one agent ask another for work and wait for its answer. |
| Pass work forward | A handoff link waits for an accepted deliverable and passes it to the next agent. |
| Inspect a decision | Check the inputs Workbench sent, the tool results it recorded and the exact version that passed review. Pause new work or intervene at a checkpoint. |

## Run your first team

1. [Download the portable ZIP](${portable}), extract it, and open **Agent Workbench.exe**. The app starts in English. Click **中文** in the top bar to switch. [Find the installer](${release}).
2. Sign in to your CLI, then find it in **Connections & Settings**. In the configuration assistant, pick an agent and send it the example below. This step can use your CLI subscription or API quota. [Check compatibility](docs/PROVIDERS.md).
3. Review the draft, choose a test project and check permissions before starting. Select a role on the canvas to inspect its inputs and deliveries.

\`\`\`text
Draft a team to review a JavaScript CSV exporter. Wait for me to start it.

Codex implements the exporter. Preserve 0 and false. Leave null and undefined blank.
DeepSeek Harness tests those four cases. Send any failing case back to Codex
with the expected and actual output. Ask Codex to fix it and rerun the tests.
Antigravity reviews the final patch and test output. Accept only if all four pass.
\`\`\`

Use the tools you have installed. Workbench saves run records on this computer. Your CLI handles sign-in and can send task data to its provider. [Usage and data](docs/USAGE.md#english).

## A desktop test with three DeepSeek Harness sessions

Three separate DeepSeek Harness sessions checked a synthetic invoice. The first sent the original entries to both the calculator and the reviewer. The reviewer received the calculation too, so it could recompute the total and confirm a **¥15 difference** between ¥405 in entries and the reported ¥420. All three deliveries passed acceptance.

[![Close-up of the desktop canvas after the three roles delivered their work](${previewSite}assets/workbench-en.png)](${previewSite}#example)

[Read the test summary and try it yourself](docs/STATUS.md#english-summary) · [Get help](${previewRepository}/issues)

## Build and integrate

From the repository root, use Node.js 24.13 or later in the 24.x series and pnpm 11.8.0.

\`\`\`powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
\`\`\`

Run \`pnpm package:win\` to build the Windows installer. The local [desktop API and MCP server](docs/DESKTOP_API.md) also let another agent preview plans, edit drafts and check progress.

[Process controls](docs/PROCESS_CONTROL.md) · [Tests and verification](docs/ACCEPTANCE.md) · [Source snapshot contents](docs/PUBLICATION.md) · [All releases](${releases})
`,
    'README.zh-CN.md': `<p align="center">
  <a href="${previewSite}zh/"><img src="${previewSite}assets/mark.svg" width="64" height="64" alt=""></a>
</p>

<h1 align="center">Agent Workbench</h1>

<p align="center"><strong>让你的编程 Agent 在同一张画布上协作。</strong><br>
接上你在本机使用的 Codex、Antigravity 或 DeepSeek Harness。<br>
给每个 Agent 分好工，决定它拿到什么材料、什么时候开始。</p>

<p align="center">
  <a href="${portable}"><strong>下载 Windows x64 免安装版</strong></a> ·
  <a href="${previewSite}zh/#demo">体验交互演示</a> ·
  <a href="${previewSite}zh/">项目主页</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">Windows x64 技术预览${versionLabel} · <a href="${release}">版本说明与校验值</a> · <a href="docs/USAGE.md#简体中文">使用与数据</a></p>

[![代码复核流程示意，点击进入交互演示](${previewSite}assets/share-zh.png)](${previewSite}zh/#demo)

## 把测试结果发回写代码的会话

网页里的示例是这样分工的。Codex 写 CSV 导出，DeepSeek Harness 测试时发现数字 0 被导成了空白，于是把用例发回原来的 Codex 会话。修好后，Antigravity 收到新版代码和测试结果，再做复核。

可以在浏览器里[走一遍示例](${previewSite}zh/#demo)，也可以看[桌面版怎样交付材料](${previewSite}zh/#example)。

| 画布操作 | 实际效果 |
| --- | --- |
| 按职责分工 | 每个成员有独立会话，可单独指定输入、交付物和验收条件。同一种工具也能承担多个岗位。 |
| 等待回复 | 用必答消息连线，让一个成员向另一个成员派活并等待回信。 |
| 移交结果 | 用交付连线，让下游等到上游产物通过验收，再接收它作为输入。 |
| 核对执行过程 | 查看工作台实际发了什么、记录了哪些工具结果、哪个版本通过了验收。可以暂停派发，也可以在检查点介入。 |

## 启动第一个团队

1. [下载免安装 ZIP](${portable})，解压后打开 **Agent Workbench.exe**。首次打开是英文，点右上角 **中文** 就能切换。[查看安装版](${release})。
2. 登录本机工具，然后到「连接与设置」中找到它。打开「配置助手」，选好工具，再把下面的示例发给它。这一步可能使用该账号的订阅或 API 额度。[查看兼容范围](docs/PROVIDERS.md)。
3. 检查团队草稿，选择测试项目并核对权限，然后启动。点击画布上的成员即可查看输入与交付记录。

\`\`\`text
为 JavaScript 的 CSV 导出功能创建一个团队草稿，等我手动启动。

Codex 实现导出功能。保留 0 和 false，遇到 null 和 undefined 时留空。
DeepSeek Harness 测试这四种情况。若有失败，把用例、预期值和实际值发回 Codex，
请它修复并重新运行测试。
Antigravity 检查最终改动和测试输出。四项全部通过才验收。
\`\`\`

示例里的工具名称可以换成你已安装的工具。工作台把运行记录保存在本机。登录由原版工具处理，任务材料也可能随模型调用发给服务提供方。[使用与数据](docs/USAGE.md#简体中文)。

## 三个 DeepSeek Harness 会话怎样对账

三个独立的 DeepSeek Harness 会话核对了一份合成账单。整理岗把原始明细同时发给核算岗和复核岗，核算岗再把算式交给复核岗。复核岗拿到两份材料，重新计算后确认明细合计 405 元，申报金额 420 元，**相差 15 元**。三个岗位的交付均通过验收。

[![三个岗位完成交付后的桌面画布局部](${previewSite}assets/workbench-zh.png)](${previewSite}zh/#example)

[查看实测摘要和复现步骤](docs/STATUS.md) · [反馈问题](${previewRepository}/issues)

## 从源码运行与接入其他工具

使用 Node.js 24.13 及以上的 24.x 版本和 pnpm 11.8.0，在仓库根目录运行以下命令。

\`\`\`powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
\`\`\`

运行 \`pnpm package:win\` 可构建 Windows 安装包。其他 Agent 也可以通过本机[桌面 API 和 MCP 服务](docs/DESKTOP_API.md)预览计划、编辑草稿和查询进度。

[执行过程控制](docs/PROCESS_CONTROL.md) · [测试与验证范围](docs/ACCEPTANCE.md) · [公开源码范围](docs/PUBLICATION.md) · [全部版本](${releases})
`,
  };
}
