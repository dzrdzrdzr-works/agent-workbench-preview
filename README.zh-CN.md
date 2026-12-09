<p align="center">
  <a href="https://dzrdzrdzr-works.github.io/agent-workbench-preview/zh/"><img src="https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/mark.svg" width="64" height="64" alt=""></a>
</p>

<h1 align="center">Agent Workbench</h1>

<p align="center"><strong>让你的编程 Agent 在同一张画布上协作。</strong><br>
让 Codex 写代码，DeepSeek 找问题，Antigravity 复核修改。<br>
谁能收到哪些材料、满足什么条件才能继续，都由你决定。</p>

<p align="center">
  <a href="https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/download/v0.11.2/Agent-Workbench-Setup-0.11.2-x64.exe"><strong>下载 Windows x64 版</strong></a> ·
  <a href="https://dzrdzrdzr-works.github.io/agent-workbench-preview/zh/#demo">体验交互演示</a> ·
  <a href="https://dzrdzrdzr-works.github.io/agent-workbench-preview/zh/">项目主页</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">技术预览 · v0.11.2 · 安装包未签名 · <a href="https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/tag/v0.11.2">发布说明与 SHA-256 校验值</a></p>

[![代码复核流程示意，点击进入交互演示](https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/share-zh.png)](https://dzrdzrdzr-works.github.io/agent-workbench-preview/zh/#demo)

## 测试没通过，直接退回写代码的那个会话

假设你让 Codex 写了一个 CSV 导出功能。DeepSeek 一测，发现所有的 0 都变成了空白。它可以把失败用例发回原来的 Codex 会话。等 Codex 修好，负责验收的 Agent 再查看修改和测试结果。整个过程不用你在终端之间来回复制。

可以先在浏览器里[走一遍这个示例](https://dzrdzrdzr-works.github.io/agent-workbench-preview/zh/#demo)，也可以查看桌面版[实际完成的一次协作](https://dzrdzrdzr-works.github.io/agent-workbench-preview/zh/#example)。

| 画布操作 | 实际效果 |
| --- | --- |
| 按职责分工 | 每个成员有独立会话，可单独指定输入、交付物和验收条件。同一种工具也能承担多个岗位。 |
| 等待回复 | 用必答消息连线，让一个成员向另一个成员派活并等待回信。 |
| 移交结果 | 用交付连线，让下游等到上游产物通过验收，再接收它作为输入。 |
| 核对执行过程 | 查看工作台实际发了什么、记录了哪些工具结果、哪个版本通过了验收。可以暂停派发，也可以在检查点介入。 |

## 启动第一个团队

1. [安装 Agent Workbench](https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases/download/v0.11.2/Agent-Workbench-Setup-0.11.2-x64.exe)，在本机安装并登录一个支持的编程工具。可以从 Codex、Google Antigravity 或 DeepSeek Harness（DSH）开始。[查看兼容范围](docs/PROVIDERS.md)。
2. 在「连接与设置」中检测执行器。打开「配置助手」，粘贴下面的示例，把工具名称换成你已安装的工具。
3. 检查团队草稿，选择测试项目并核对权限，然后启动。点击画布上的成员即可查看输入与交付记录。

```text
为 JavaScript 的 CSV 导出功能创建一个团队草稿，等我手动启动。

Codex 实现导出功能。保留 0 和 false，遇到 null 和 undefined 时留空。
DeepSeek Harness 测试这四种情况。若有失败，把用例、预期值和实际值发回 Codex，
请它修复并重新运行测试。
Antigravity 检查最终改动和测试输出。四项全部通过才验收。
```

以上是供你尝试的工作流程。工作台将运行记录保存在本机。模型调用由你选用的原版工具处理，可能向模型提供商发送项目数据并消耗账户额度。

## 一次实际完成的协作

三个独立的 DeepSeek Harness 会话核对了一份合成账单。整理岗把原始明细同时发给核算岗和复核岗，核算岗再把算式交给复核岗。复核岗拿到两份材料，重新计算后确认明细合计 405 元，申报金额 420 元，**相差 15 元**。三个岗位的交付均通过验收。

[![桌面版实拍，展示三个 DeepSeek Harness 会话及通过验收的交付连线](https://dzrdzrdzr-works.github.io/agent-workbench-preview/assets/workbench-zh.png)](https://dzrdzrdzr-works.github.io/agent-workbench-preview/zh/#example)

[复现这次协作](docs/STATUS.md) · [安装指引](https://dzrdzrdzr-works.github.io/agent-workbench-preview/zh/#start) · [反馈问题](https://github.com/dzrdzrdzr-works/agent-workbench-preview/issues/new)

## 从源码运行与接入其他工具

使用 Node.js 24.13 及以上的 24.x 版本和 pnpm 11.8.0，在仓库根目录运行以下命令。

```powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
```

运行 `pnpm package:win` 可构建 Windows 安装包。其他 Agent 也可以通过本机[桌面 API 和 MCP 服务](docs/DESKTOP_API.md)预览计划、编辑草稿和查询进度。

[执行过程控制](docs/PROCESS_CONTROL.md) · [测试与验证范围](docs/ACCEPTANCE.md) · [公开源码范围](docs/PUBLICATION.md) · [全部版本](https://github.com/dzrdzrdzr-works/agent-workbench-preview/releases)
