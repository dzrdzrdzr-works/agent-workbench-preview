<p align="center">
  <a href="https://dzrdzrdzr-works.github.io/agent-workbench-preview/"><img src="https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/mark.svg" width="64" height="64" alt=""></a>
</p>

<h1 align="center">Agent Workbench</h1>

<p align="center"><strong>Put your coding agents on one canvas.</strong><br>
Let Codex write a patch, DeepSeek test it, and Antigravity review the fix.<br>
Choose what each agent receives and when work can move on.</p>

<p align="center">
  <a href="https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/download/v0.11.2/Agent-Workbench-Setup-0.11.2-x64.exe"><strong>Download for Windows x64</strong></a> ·
  <a href="https://dzrdzrdzr-works.github.io/agent-workbench-preview/#demo">Try the interactive demo</a> ·
  <a href="https://dzrdzrdzr-works.github.io/agent-workbench-preview/">Website</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">Technical preview · v0.11.2 · Unsigned installer · <a href="https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/tag/v0.11.2">Release notes and SHA-256</a></p>

[![Illustrated code review on the Agent Workbench canvas. Open the interactive walkthrough.](https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/share-en.png)](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#demo)

## When a test fails, send it back to the agent that wrote the patch

Imagine a CSV exporter that silently turns every zero into a blank cell. A reviewer can send the failing test back to the original coding session. The final reviewer gets the revised patch and test output, without you copying messages between terminals.

[Step through the example](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#demo) in your browser, or [see a completed run](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#example) from the desktop app.

| On the canvas | What happens |
| --- | --- |
| Assign a responsibility | Give each agent its own session, inputs, expected output and acceptance criteria. You can use the same tool for several roles. |
| Ask for a reply | A required message link lets one agent ask another for work and wait for its answer. |
| Pass work forward | A handoff link waits for an accepted deliverable and passes it to the next agent. |
| Inspect a decision | Check the inputs Workbench sent, the tool results it recorded and the exact version that passed review. Pause new work or intervene at a checkpoint. |

## Run your first team

1. [Install Agent Workbench](https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/download/v0.11.2/Agent-Workbench-Setup-0.11.2-x64.exe) and sign in to a supported coding CLI on your machine. Start with Codex, Google Antigravity or DeepSeek Harness (DSH). [Check compatibility](docs/PROVIDERS.md).
2. Detect the CLI in **Connections & Settings**. Open the configuration assistant and paste the example below. Replace the tools with ones you have installed.
3. Review the draft, choose a test project and check permissions before starting. Select a role on the canvas to inspect its inputs and deliveries.

```text
Draft a team to review a JavaScript CSV exporter. Wait for me to start it.

Codex implements the exporter. Preserve 0 and false. Leave null and undefined blank.
DeepSeek Harness tests those four cases. Send any failing case back to Codex
with the expected and actual output. Ask Codex to fix it and rerun the tests.
Antigravity reviews the final patch and test output. Accept only if all four pass.
```

This is a suggested workflow. The app stores run records locally. Your chosen CLI handles authentication and may send project data to its model provider or use your subscription quota.

## Inside a completed run

Three separate DeepSeek Harness sessions checked a synthetic invoice. The first sent the original entries to both the calculator and the reviewer. The reviewer received the calculation too, so it could recompute the total and confirm a **¥15 difference** between ¥405 in entries and the reported ¥420. All three deliveries passed acceptance.

[![Desktop screenshot of three DeepSeek Harness sessions and their accepted handoffs](https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/workbench-en.png)](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#example)

[Reproduce the run](docs/STATUS.md) · [Read the setup guide](https://dzrdzrdzr-works.github.io/agent-workbench-preview/#start) · [Report an issue](https://github.com/dzrdzrdzr-works/agent-workbench-preview/issues/new)

## Build and integrate

From the repository root, use Node.js 24.13 or later in the 24.x series and pnpm 11.8.0.

```powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
```

Run `pnpm package:win` to build the Windows installer. The local [desktop API and MCP server](docs/DESKTOP_API.md) also let another agent preview plans, edit drafts and check progress.

[Process controls](docs/PROCESS_CONTROL.md) · [Tests and verification](docs/ACCEPTANCE.md) · [Source snapshot contents](docs/PUBLICATION.md) · [All releases](https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases)
