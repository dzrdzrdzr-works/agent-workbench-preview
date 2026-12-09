<p align="center">
  <a href="https://dzrdzrdzr-works.github.io/agent-workbench-preview/"><img src="https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/mark.svg" width="64" height="64" alt=""></a>
</p>

<h1 align="center">Agent Workbench</h1>

<p align="center"><strong>Put your coding agents on one canvas.</strong><br>
Connect the Codex, Antigravity, or DeepSeek Harness CLI you use.<br>
Give each agent a role and decide what it receives before it starts.</p>

<p align="center">
  <a href="https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/download/v0.11.3/Agent-Workbench-0.11.3-Windows-x64-Portable.zip"><strong>Download Windows x64 portable ZIP</strong></a> ·
  <a href="https://dzrdzrdzr-works.github.io/agent-workbench-preview/#demo">Try the interactive demo</a> ·
  <a href="https://dzrdzrdzr-works.github.io/agent-workbench-preview/">Website</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">Windows x64 technical preview · v0.11.3 · <a href="https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/tag/v0.11.3">Release and checksums</a> · <a href="docs/USAGE.md#english">Usage and data</a></p>

[![Illustrated code review on the Agent Workbench canvas. Open the interactive walkthrough.](https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/share-en.png)](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#demo)

## Send a test result back to the original session

In the interactive example, Codex writes a CSV exporter, DeepSeek Harness tests how it handles zero, and Antigravity reviews the fix. The test agent sends the failing case back to the original coding session. The reviewer gets the updated patch and test results.

[Walk through the example](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#demo) or [see how a desktop team handed off its work](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#example).

| On the canvas | What happens |
| --- | --- |
| Assign a responsibility | Give each agent its own session, inputs, expected output and acceptance criteria. You can use the same tool for several roles. |
| Ask for a reply | A required message link lets one agent ask another for work and wait for its answer. |
| Pass work forward | A handoff link waits for an accepted deliverable and passes it to the next agent. |
| Inspect a decision | Check the inputs Workbench sent, the tool results it recorded and the exact version that passed review. Pause new work or intervene at a checkpoint. |

## Run your first team

1. [Download the portable ZIP](https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/download/v0.11.3/Agent-Workbench-0.11.3-Windows-x64-Portable.zip), extract it, and open **Agent Workbench.exe**. The app starts in English. Click **中文** in the top bar to switch. [Find the installer](https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/tag/v0.11.3).
2. Sign in to your CLI, then find it in **Connections & Settings**. In the configuration assistant, pick an agent and send it the example below. This step can use your CLI subscription or API quota. [Check compatibility](docs/PROVIDERS.md).
3. Review the draft, choose a test project and check permissions before starting. Select a role on the canvas to inspect its inputs and deliveries.

```text
Draft a team to review a JavaScript CSV exporter. Wait for me to start it.

Codex implements the exporter. Preserve 0 and false. Leave null and undefined blank.
DeepSeek Harness tests those four cases. Send any failing case back to Codex
with the expected and actual output. Ask Codex to fix it and rerun the tests.
Antigravity reviews the final patch and test output. Accept only if all four pass.
```

Use the tools you have installed. Workbench saves run records on this computer. Your CLI handles sign-in and can send task data to its provider. [Usage and data](docs/USAGE.md#english).

## A desktop test with three DeepSeek Harness sessions

Three separate DeepSeek Harness sessions checked a synthetic invoice. The first sent the original entries to both the calculator and the reviewer. The reviewer received the calculation too, so it could recompute the total and confirm a **¥15 difference** between ¥405 in entries and the reported ¥420. All three deliveries passed acceptance.

[![Close-up of the desktop canvas after the three roles delivered their work](https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/workbench-en.png)](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#example)

[Read the test summary and try it yourself](docs/STATUS.md#english-summary) · [Get help](https://github.com/dzrdzrdzr-works/agent-workbench-preview/issues)

## Build and integrate

From the repository root, use Node.js 24.13 or later in the 24.x series and pnpm 11.8.0.

```powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
```

Run `pnpm package:win` to build the Windows installer. The local [desktop API and MCP server](docs/DESKTOP_API.md) also let another agent preview plans, edit drafts and check progress.

[Process controls](docs/PROCESS_CONTROL.md) · [Tests and verification](docs/ACCEPTANCE.md) · [Source snapshot contents](docs/PUBLICATION.md) · [All releases](https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases)
