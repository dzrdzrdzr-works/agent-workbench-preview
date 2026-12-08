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
    'README.md': `# Agent Workbench

English · [简体中文](README.zh-CN.md)

**Turn a task brief into a runnable agent team.**

A Windows desktop preview for role-based multi-agent orchestration. Plan with responsibilities and acceptance criteria, connect native Codex, Antigravity, or DeepSeek Harness (DSH), and verify what each agent actually receives and delivers.

**[Download Windows x64](${installer})** · [Project website](${previewSite}) · [Release notes and checksums](${release})

Windows x64 technical preview${versionLabel}

[![Agent Workbench showing three DSH roles and their accepted handoffs](${previewSite}assets/workbench-en.png)](${previewSite}#example)

*A completed DSH run in the Agent Workbench canvas.*

## How the canvas works

- **Plan by role.** Give the configuration assistant a goal. It proposes editable responsibilities with inputs, deliverables, and acceptance conditions.
- **Connect agents with two kinds of links.** Use a required message link when A needs a reply from B to continue. Use a handoff link when B needs an accepted deliverable from A as input.
- **Follow the run.** Inspect the actual inputs, model, tool receipts, and delivery status for each role. External agents can use local MCP to preview plans, update drafts, and check runs.

## A verified three-role run

The configuration assistant planned a synthetic invoice reconciliation. Three native DSH sessions carried it out, and all three deliveries passed acceptance.

| Role | Actual handoff |
| --- | --- |
| A · Prepare | Shared the original line items with both B and C. |
| B · Calculate | Used A's records to calculate the total and sent the arithmetic to C. |
| C · Review | Recomputed the total using A's records and compared it with B's result. |

The line items totaled **¥405** against a reported **¥420**. C independently confirmed the **¥15** difference. [Verification status](docs/STATUS.md)

## Get started

1. Download the Windows preview. Install and sign in to one of the supported native executors.
2. Open **Connections & Settings** to detect it, then describe your goal in the configuration assistant.
3. Review the roles and links in the draft, start the run, and inspect the deliveries.

[Desktop API and MCP](docs/DESKTOP_API.md) · [Process controls](docs/PROCESS_CONTROL.md) · [Executor compatibility](docs/PROVIDERS.md)

## Build from source

Requires Node.js 24.13–24.x and pnpm 11.8.0.

\`\`\`powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
\`\`\`

Run \`pnpm package:win\` to build the Windows installer. [Checks and verification scope](docs/ACCEPTANCE.md)

Workspace data and run records are saved locally. Model calls use the account and executor that you configure. This repository provides the technical-preview source for inspection. [Publication scope](docs/PUBLICATION.md)
`,
    'README.zh-CN.md': `# Agent Workbench

[English](README.md) · 简体中文

**把一句任务目标，变成能实际运行、逐项验收的多 Agent 团队画布。**

面向 Windows 的本地协作工作台。按职责写清分工和验收标准，接入你自己的 Codex、Antigravity 或 DeepSeek Harness（DSH），逐个核对成员收到的输入和完成的交付。

**[下载 Windows x64](${installer})** · [项目主页](${previewSite}zh/) · [发布说明和校验文件](${release})

Windows x64 技术预览${versionLabel}

[![Agent Workbench 画布上的三个 DSH 岗位和已完成的交付连线](${previewSite}assets/workbench-zh.png)](${previewSite}zh/#example)

*已实际运行完成的 DSH 三岗画布。*

## 画布怎样协作

- **按职责组队。** 告诉配置助手你要达成的目标。助手为每个岗位写明工作、输入、交付物和验收条件，你可以在启动前修改。
- **两种连线。** A 派活给 B 并等待回信时，用必答消息连线。B 要等 A 的产物通过验收再开始时，用交付连线，将结果作为 B 的输入。
- **核对实际执行。** 查看各岗位真实收到的材料、所用模型、工具回执和交付状态。外部 Agent 可以通过本机 MCP 预览配置、修改草稿和查询运行结果。

## 一次真实三岗位运行

配置助手为一份合成账单排好职责，三个岗位各自通过原生 DSH 会话执行，交付都已验收。

| 岗位 | 实际交接 |
| --- | --- |
| A · 凭据整理 | 把原始明细同时交给 B 和 C。 |
| B · 独立核算 | 根据 A 的明细求和，将算式交给 C。 |
| C · 独立复核 | 用 A 的原始明细独立重算，再和 B 的结果核对。 |

明细合计 **405 元**，申报总额 **420 元**。C 逐笔重算后确认差额 **15 元**。 [验证状态](docs/STATUS.md)

## 开始使用

1. 下载 Windows 预览版，安装并登录一个支持的原版执行器。
2. 在「连接与设置」检测执行器，再用配置助手描述你想完成的目标。
3. 检查草稿中的职责与连线，启动任务并查看交付。

[桌面 API 和 MCP](docs/DESKTOP_API.md) · [执行过程控制](docs/PROCESS_CONTROL.md) · [执行器适配范围](docs/PROVIDERS.md)

## 从源码运行

需要 Node.js 24.13–24.x 和 pnpm 11.8.0。

\`\`\`powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
\`\`\`

使用 \`pnpm package:win\` 构建 Windows 安装包。 [检查与验收范围](docs/ACCEPTANCE.md)

工作区和运行记录保存在本机，模型调用使用你所配置的原版执行器与账户。本仓库提供技术预览源码供查阅。 [公开范围](docs/PUBLICATION.md)
`,
  };
}
