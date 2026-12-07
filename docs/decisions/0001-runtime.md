# 0001 · 桌面运行边界

后端使用 Node 内置 node:sqlite。Windows 实测开发 Node 24.17.0 提供 SQLite 3.53.0。Electron 子进程使用其内置 Node，避免额外安装数据库和第三方原生 ABI 重编译。Web、桌面使用相同 HTTP 入口。界面使用项目 CSS 设计变量管理布局和主题。
