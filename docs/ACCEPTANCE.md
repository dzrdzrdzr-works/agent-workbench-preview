# 验收范围

公开源码包含测试和复现入口。

| 检查 | 命令与范围 |
| --- | --- |
| 静态检查 | pnpm typecheck、pnpm lint |
| 单元与协议 | pnpm test，包含受控协议响应 |
| 调度与恢复 | pnpm test:integration，使用合成材料和故障替身 |
| 界面 | pnpm build 后运行 pnpm test:e2e，使用受控协议 |
| Windows 构建 | pnpm package:win、pnpm smoke:desktop |
| 真实模型 | pnpm test:live 或 native:check --live，使用你登录的原版工具和账户额度 |

[实测摘要](STATUS.md)列出实际完成的模型任务和交付。
