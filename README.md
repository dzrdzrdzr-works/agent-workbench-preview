# Agent Workbench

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

```mermaid
flowchart LR
  A["A · 凭据整理"] -->|清单| B["B · 独立核算"]
  A -->|原始明细| C["C · 逐笔复核"]
  B -->|算式与结论| C
```

复核岗同时收到原始明细和核算结果，独立重算出 405 元，确认申报的 420 元高出 15 元。示例使用合成数据，复现条件见 [验证状态](docs/STATUS.md)。

## 开始使用

Windows x64 技术预览的安装包和 SHA-256 校验文件可在 GitHub Releases 下载。安装包的签名状态写在发布说明。

打开应用 → 安装并登录一个原生执行器 → 在「连接与设置」检测 → 打开「配置助手」描述目标 → 预览分工 → 打开任务画布并启动。

源码构建需要 Node 24.13–24.x 和 pnpm 11.8.0。真正运行模型时使用你在原版执行器中的账户。

```powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
```

浏览器模式先运行 `pnpm build` 再运行 `pnpm start`。生成 Windows 安装包使用 `pnpm package:win`。

## 验证与现状

`pnpm typecheck`、`pnpm lint`、`pnpm build`、`pnpm test`、`pnpm test:integration`、`pnpm test:e2e` 覆盖构建和受控回归。显式启动真实任务会使用所选模型账户的额度。

执行器入口、握手、登录、真实推理和团队协作分别验证。见 [执行器范围](docs/PROVIDERS.md)、[当前状态](docs/STATUS.md)、[验收范围](docs/ACCEPTANCE.md)、[架构](docs/ARCHITECTURE.md) 与 [界面操作](docs/UX.md)。

## 本地数据与公开内容

Windows 工作区默认位于 %LOCALAPPDATA%\Agent Workbench\workspace。原版执行器管理其认证，按任务和所选账户处理模型输入。

本仓库提供技术预览源码供查阅。第三方依赖的许可证随依赖附带，桌面包包含 `THIRD_PARTY_NOTICES.txt`。公开快照的范围和重建步骤见 [公开说明](docs/PUBLICATION.md)。
