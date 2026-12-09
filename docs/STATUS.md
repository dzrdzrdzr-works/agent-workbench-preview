# 实测摘要

## DeepSeek Harness 对账示例

在 Windows 技术预览 v0.11.2 的桌面版里，三个独立的 DeepSeek Harness 会话一起核对了一份合成报销单。配置助手先保存分工，随后三个岗位依次交付。

- 整理岗把三笔原始明细交给核算岗和复核岗。
- 核算岗独立加总，再把计算过程交给复核岗。
- 复核岗收到两份材料，重新算出合计 **405 元**，与申报的 **420 元**相差 **15 元**。三项交付均通过验收。

## 在你的电脑上做一次

1. 安装并登录带 ACP 的 DeepSeek Harness，在「连接与设置」中找到它。
2. 在「配置助手」里选 DeepSeek Harness。请它安排整理、核算和复核三个岗位，使用三笔合成支出 120、85、200 元，申报金额填 420 元。
3. 核对三条交付连线。整理岗发给核算岗和复核岗，核算岗再发给复核岗。保存草稿并启动，在复核岗的输入中查看两份材料。

## 其他实测

Codex 和 Google Antigravity 完成过多成员协作。OpenCode 完成过一次实际任务、产物验收和原会话恢复。[查看执行器与验证范围](PROVIDERS.md)。

## English summary

In the v0.11.2 Windows preview, three separate DeepSeek Harness sessions reviewed a synthetic expense claim. The first sent three line items to the calculator and the reviewer. The calculator also sent its working to the reviewer. The reviewer recomputed the total of **¥405** and found a **¥15** difference from the claimed **¥420**. All three deliveries passed their checks.

To try it, connect DeepSeek Harness and ask the configuration assistant to set up the same three roles with amounts of 120, 85, and 200 yuan. Before starting the draft, check that the reviewer will receive both the original entries and the calculation.
