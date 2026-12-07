# 验收范围

本公开快照提供源码与可复现的检查入口，不附开发者个人环境的原始回执。

| 检查 | 命令与范围 |
| --- | --- |
| 静态检查 | pnpm typecheck；pnpm lint |
| 单元与协议 | pnpm test；包含受控协议响应 |
| 调度与恢复 | pnpm test:integration；包含合成材料及故障替身 |
| 界面 | pnpm build 后运行 pnpm test:e2e；不代表真实模型协作 |
| Windows 构建 | pnpm package:win；pnpm smoke:desktop |
| 真实模型 | 显式运行 pnpm test:live 或 native:check --live；需要本人登录且使用模型额度 |

当前仍未完成的验证见 [状态](STATUS.md)。运行成功、模型作答、工具调用和交付验收分别报告。
