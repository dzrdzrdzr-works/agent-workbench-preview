# Agent Workbench

English · [简体中文](README.zh-CN.md)

**Turn a task brief into a runnable agent team.**

A Windows desktop preview for role-based multi-agent orchestration. Plan with responsibilities and acceptance criteria, connect native Codex, Antigravity, or DeepSeek Harness (DSH), and verify what each agent actually receives and delivers.

**[Download Windows x64](https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/download/v0.11.2/Agent-Workbench-Setup-0.11.2-x64.exe)** · [Project website](https://dzrdzrdzr-works.github.io/agent-workbench-preview/) · [Release notes and checksums](https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/tag/v0.11.2)

Windows x64 technical preview · v0.11.2

[![Agent Workbench showing three DSH roles and their accepted handoffs](https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/workbench-en.png)](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#example)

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

```powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
```

Run `pnpm package:win` to build the Windows installer. [Checks and verification scope](docs/ACCEPTANCE.md)

Workspace data and run records are saved locally. Model calls use the account and executor that you configure. This repository provides the technical-preview source for inspection. [Publication scope](docs/PUBLICATION.md)
