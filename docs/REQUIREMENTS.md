# 需求与实现入口

此表用于定位设计目标与源码；不是全部功能已通过公开版验收的声明。原私有仓库管理记录和个人验收原件不包含在本快照。

| ID | 目标 | 实现入口 |
| --- | --- | --- |
| R01 | 源码发布与隐私边界 | 仓库元数据、Git main |
| R02 | 可启动应用 | apps/desktop/main.cjs、apps/runtime/entry.ts |
| R03 | 多提供方 | packages/adapters/execute.ts |
| R04 | 独立会话 | packages/orchestrator/engine.ts、packages/storage/schema.ts |
| R05 | 成员互聊 | packages/messaging/router.ts、packages/tools/broker.ts |
| R06 | 指定原生会话恢复 | packages/adapters/execute.ts、packages/orchestrator/lifecycle.ts |
| R07 | 团队整体执行与交付 | packages/orchestrator/workbench.ts、packages/tools/artifacts.ts |
| R08 | 团队嵌套 | packages/domain/definitions.ts、packages/orchestrator/workbench.ts |
| R09 | 模板、职责与版本 | packages/domain/definitions.ts、apps/web/src/Forms.tsx |
| R10 | 独立任务及输入、负责人、验收与产物 | packages/domain/contract.ts、packages/orchestrator/engine.ts |
| R11 | 手动、任务、消息、依赖、时间启动 | packages/orchestrator/scheduling.ts、workbench.ts |
| R12 | 独立可选协作策略 | packages/orchestrator/workbench.ts、packages/domain/contract.ts |
| R13 | 可控共享与输入清单 | packages/messaging/router.ts、packages/orchestrator/engine.ts |
| R14 | 越权通信拒绝 | packages/messaging/router.ts |
| R15 | 约束强度可见 | packages/adapters/probe.ts、packages/domain/contract.ts、apps/web/src/App.tsx |
| R16 | 真实硬权限 | packages/orchestrator/engine.ts、packages/messaging/router.ts |
| R17 | 结构、附件、文件及基线检查 | packages/tools/artifacts.ts、packages/tools/validation.ts |
| R18 | 独立复核与版本绑定 | packages/tools/review.ts、packages/tools/artifacts.ts |
| R19 | 共享预算、限跳及有限返工 | packages/orchestrator/queue.ts、engine.ts、packages/messaging/router.ts |
| R20 | 统一时间线 | apps/web/src/Activity.tsx、packages/storage/store.ts |
| R21 | 实际因果图 | packages/domain/trace.ts、apps/web/src/Activity.tsx |
| R22 | 产物版本及来源 | packages/tools/artifacts.ts、packages/storage/schema.ts |
| R23 | 区分计划与事实 | apps/web/src/PlanEditor.tsx、apps/web/src/Activity.tsx |
| R24 | 暂停、停止与恢复 | packages/orchestrator/lifecycle.ts、packages/adapters/execute.ts |
| R25 | 选材替换成员 | packages/orchestrator/lifecycle.ts |
| R26 | 崩溃恢复与去重 | packages/storage/store.ts、packages/orchestrator/queue.ts |
| R27 | 未知外部副作用 | packages/tools/effects.ts |
| R28 | 会话互斥与 fencing | packages/storage/schema.ts、packages/orchestrator/queue.ts |
| R29 | 纯历史重放 | apps/web/src/Activity.tsx、packages/orchestrator/lifecycle.ts |
| R30 | 使用量与状态 | packages/adapters/execute.ts、apps/web/src/Workspace.tsx |
| R31 | 桌面布局 | apps/web/src/base.css、Workspace.tsx |
| R32 | 主要操作通过 UI | apps/web/src/App.tsx、Forms.tsx |
| R33 | 仓库秘密与运行数据检查 | scripts/check-private.mjs、.gitignore |
| R34 | Windows 安装及可启动交付 | apps/desktop/main.cjs、scripts/package.mjs |
| R35 | 界面驱动跨模型全链路 | scripts/ui-live.ts、scripts/receipt.ts |
