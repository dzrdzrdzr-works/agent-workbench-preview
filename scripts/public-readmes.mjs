export const previewRepository = 'https://github.com/dzrdzrdzr-works/agent-workbench-preview';
export const previewSite = 'https://dzrdzrdzr-works.github.io/agent-workbench-preview/';

export function publicReadmes(version) {
  const taggedVersion = typeof version === 'string' && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)
    ? version : null;
  const releases = previewRepository + '/releases';
  const release = taggedVersion ? `${releases}/tag/v${taggedVersion}` : releases;
  const installer = taggedVersion
    ? `${releases}/download/v${taggedVersion}/Agent-Workbench-Setup-${taggedVersion}-x64.exe`
    : releases;
  const versionLabel = taggedVersion ? ` · v${taggedVersion}` : '';

  return {
    'README.md': `<p align="center">
  <a href="${previewSite}"><img src="${previewSite}assets/mark.svg" width="64" height="64" alt=""></a>
</p>

<h1 align="center">Agent Workbench</h1>

<p align="center"><strong>Put your coding agents on one canvas.</strong><br>
Let Codex write a patch, DeepSeek test it, and Antigravity review the fix.<br>
Choose what each agent receives and when work can move on.</p>

<p align="center">
  <a href="${installer}"><strong>Download for Windows x64</strong></a> ·
  <a href="${previewSite}#demo">Try the interactive demo</a> ·
  <a href="${previewSite}">Website</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">Technical preview${versionLabel} · Unsigned installer · <a href="${release}">Release notes and SHA-256</a></p>

[![Illustrated code review on the Agent Workbench canvas. Open the interactive walkthrough.](${previewSite}assets/share-en.png)](${previewSite}#demo)

## When a test fails, send it back to the agent that wrote the patch

Imagine a CSV exporter that silently turns every zero into a blank cell. A reviewer can send the failing test back to the original coding session. The final reviewer gets the revised patch and test output, without you copying messages between terminals.

[Step through the example](${previewSite}#demo) in your browser, or [see a completed run](${previewSite}#example) from the desktop app.

| On the canvas | What happens |
| --- | --- |
| Assign a responsibility | Give each agent its own session, inputs, expected output and acceptance criteria. You can use the same tool for several roles. |
| Ask for a reply | A required message link lets one agent ask another for work and wait for its answer. |
| Pass work forward | A handoff link waits for an accepted deliverable and passes it to the next agent. |
| Inspect a decision | Check the inputs Workbench sent, the tool results it recorded and the exact version that passed review. Pause new work or intervene at a checkpoint. |

## Run your first team

1. [Install Agent Workbench](${installer}) and sign in to a supported coding CLI on your machine. Start with Codex, Google Antigravity or DeepSeek Harness (DSH). [Check compatibility](docs/PROVIDERS.md).
2. Detect the CLI in **Connections & Settings**. Open the configuration assistant and paste the example below. Replace the tools with ones you have installed.
3. Review the draft, choose a test project and check permissions before starting. Select a role on the canvas to inspect its inputs and deliveries.

\`\`\`text
Draft a team to review a JavaScript CSV exporter. Wait for me to start it.

Codex implements the exporter. Preserve 0 and false. Leave null and undefined blank.
DeepSeek Harness tests those four cases. Send any failing case back to Codex
with the expected and actual output. Ask Codex to fix it and rerun the tests.
Antigravity reviews the final patch and test output. Accept only if all four pass.
\`\`\`

This is a suggested workflow. The app stores run records locally. Your chosen CLI handles authentication and may send project data to its model provider or use your subscription quota.

## Inside a completed run

Three separate DeepSeek Harness sessions checked a synthetic invoice. The first sent the original entries to both the calculator and the reviewer. The reviewer received the calculation too, so it could recompute the total and confirm a **¥15 difference** between ¥405 in entries and the reported ¥420. All three deliveries passed acceptance.

[![Desktop screenshot of three DeepSeek Harness sessions and their accepted handoffs](${previewSite}assets/workbench-en.png)](${previewSite}#example)

[Reproduce the run](docs/STATUS.md) · [Read the setup guide](${previewSite}#start) · [Report an issue](${previewRepository}/issues/new)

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
让 Codex 写代码，DeepSeek 找问题，Antigravity 复核修改。<br>
谁能收到哪些材料、满足什么条件才能继续，都由你决定。</p>

<p align="center">
  <a href="${installer}"><strong>下载 Windows x64 版</strong></a> ·
  <a href="${previewSite}zh/#demo">体验交互演示</a> ·
  <a href="${previewSite}zh/">项目主页</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">技术预览${versionLabel} · 安装包未签名 · <a href="${release}">发布说明与 SHA-256 校验值</a></p>

[![代码复核流程示意，点击进入交互演示](${previewSite}assets/share-zh.png)](${previewSite}zh/#demo)

## 测试没通过，直接退回写代码的那个会话

假设你让 Codex 写了一个 CSV 导出功能。DeepSeek 一测，发现所有的 0 都变成了空白。它可以把失败用例发回原来的 Codex 会话。等 Codex 修好，负责验收的 Agent 再查看修改和测试结果。整个过程不用你在终端之间来回复制。

可以先在浏览器里[走一遍这个示例](${previewSite}zh/#demo)，也可以查看桌面版[实际完成的一次协作](${previewSite}zh/#example)。

| 画布操作 | 实际效果 |
| --- | --- |
| 按职责分工 | 每个成员有独立会话，可单独指定输入、交付物和验收条件。同一种工具也能承担多个岗位。 |
| 等待回复 | 用必答消息连线，让一个成员向另一个成员派活并等待回信。 |
| 移交结果 | 用交付连线，让下游等到上游产物通过验收，再接收它作为输入。 |
| 核对执行过程 | 查看工作台实际发了什么、记录了哪些工具结果、哪个版本通过了验收。可以暂停派发，也可以在检查点介入。 |

## 启动第一个团队

1. [安装 Agent Workbench](${installer})，在本机安装并登录一个支持的编程工具。可以从 Codex、Google Antigravity 或 DeepSeek Harness（DSH）开始。[查看兼容范围](docs/PROVIDERS.md)。
2. 在「连接与设置」中检测执行器。打开「配置助手」，粘贴下面的示例，把工具名称换成你已安装的工具。
3. 检查团队草稿，选择测试项目并核对权限，然后启动。点击画布上的成员即可查看输入与交付记录。

\`\`\`text
为 JavaScript 的 CSV 导出功能创建一个团队草稿，等我手动启动。

Codex 实现导出功能。保留 0 和 false，遇到 null 和 undefined 时留空。
DeepSeek Harness 测试这四种情况。若有失败，把用例、预期值和实际值发回 Codex，
请它修复并重新运行测试。
Antigravity 检查最终改动和测试输出。四项全部通过才验收。
\`\`\`

以上是供你尝试的工作流程。工作台将运行记录保存在本机。模型调用由你选用的原版工具处理，可能向模型提供商发送项目数据并消耗账户额度。

## 一次实际完成的协作

三个独立的 DeepSeek Harness 会话核对了一份合成账单。整理岗把原始明细同时发给核算岗和复核岗，核算岗再把算式交给复核岗。复核岗拿到两份材料，重新计算后确认明细合计 405 元，申报金额 420 元，**相差 15 元**。三个岗位的交付均通过验收。

[![桌面版实拍，展示三个 DeepSeek Harness 会话及通过验收的交付连线](${previewSite}assets/workbench-zh.png)](${previewSite}zh/#example)

[复现这次协作](docs/STATUS.md) · [安装指引](${previewSite}zh/#start) · [反馈问题](${previewRepository}/issues/new)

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
