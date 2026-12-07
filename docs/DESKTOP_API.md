# Agent Workbench 桌面 API

桌面窗口模式和无窗口模式都启动同一个本机服务。读取状态 → 预览配置 → 保存草稿 → 显式启动 → 按成员读取对话、过程和产物。请求使用当前 Windows 用户的桌面 API 凭证，并经过工作台原有的命令校验、派发和审批。

## 配置助手与外部 Agent

在「配置助手」选择本机执行器和模型，填写配置要求。助手可以读取配置选项、预览启动顺序、保存任务草稿、修改草稿的模型与连线，并读取关联任务的实际派单、回复和模型回合。运行后点「打开任务画布」可以继续在画布编辑。勾选「允许助手按本次要求启动任务」才会向该次助手回合开放启动工具。助手请求和工具回执保存在本机工作区。

「按职责拆分工作」将期望的结果落实为各成员的工作、输入、交付物和验收条件。助手可以读取已保存的职责并绑定到具体版本。预览可展开每位成员的职责，保存后从画布的「职责」页签查看实际会交给成员的要求。

外部 Agent 可在该页展开「外部 Agent 接入 · MCP」，复制生成的 MCP 配置到客户端。工作台与客户端应由同一个系统用户运行。配置指向包内 `configuration-mcp.cjs`，通过本地 stdio 提供工具；它从桌面发现文件读取受保护的凭证。源码环境运行 `pnpm build` 后可用 `node dist/configuration-mcp.cjs`。外部连接默认提供预览、建草稿、修改草稿和读取状态，显式添加 `--allow-start` 参数后提供启动草稿工具。

底部的活动连接统计工作台当前保持的原生执行器连接。助手正在调用本机执行器时计入活动连接，回合结束后返回空闲。外部 MCP 客户端通过本机工具接口访问工作台，可从其工具回执核对操作结果。

## 启动与连接

在 PowerShell 运行下列命令。便携版可把 `$awExe` 设为解包目录中的 `Agent Workbench.exe`。

```powershell
$awExe = Join-Path $env:LOCALAPPDATA 'Programs\Agent Workbench\Agent Workbench.exe'
Start-Process -FilePath $awExe -ArgumentList '--headless' -WindowStyle Hidden
$awClient = Join-Path (Split-Path $awExe) 'resources\workbench\desktop-api.cjs'
node $awClient status
```

`status` 返回 `ready`、`apiVersion`、运行服务 PID 和当前工作区 `revision`。子进程就绪后连接文件才出现。如果已经打开工作台，直接调用 `status` 即可。仓库内可用 `pnpm desktop:api status`。命令行客户端需要 Node 24。

普通启动会复用已运行的无窗口服务并打开窗口。仅在无窗口模式下，以下命令请求服务正常退出。

```powershell
Start-Process -FilePath $awExe -ArgumentList '--stop-headless' -WindowStyle Hidden
```

## 画布与任务

以下示例在当前目录准备 `task.json`，包含两个独立分析成员和一条定向抄送连线。

```json
{
  "title": "核对两次评估结果的差异",
  "strategy": "parallel",
  "trigger": "manual",
  "members": [
    {
      "key": "A", "name": "数据检查", "provider": "codex",
      "position": { "x": 40, "y": 40 },
      "targets": ["B"], "links": { "B": { "mode": "copy" } }
    },
    {
      "key": "B", "name": "方法检查", "provider": "google",
      "position": { "x": 500, "y": 40 }
    }
  ]
}
```

```powershell
node $awClient post /api/preview task.json
$awCreateKey = [guid]::NewGuid().ToString()
$awDraft = node $awClient command create task.json $awCreateKey | ConvertFrom-Json
$awStartKey = [guid]::NewGuid().ToString()
@{ id = $awDraft.id } | ConvertTo-Json -Compress |
  node $awClient command start - $awStartKey
node $awClient get "/api/process/$($awDraft.id)"
node $awClient get "/api/events?root=$($awDraft.id)&after=0"
```

在正式任务中，`start` 会按所选执行器派发并使用相应账号。遇到网络超时，重试同一个逻辑操作时复用原请求的幂等键和内容。命令行客户端会先读取工作区版本。收到 `409 STALE_VERSION` 时，请重新核对任务和成员的当前版本再提交。

| 操作 | 接口 |
| --- | --- |
| 查看工作区、团队、任务、成员、会话和对话 | `GET /api/state`。用任务 ID 和成员运行 ID 筛选 `runs`、`sessions`、`deliveries`、`turns`、`artifacts` |
| 读取型号和执行选项 | `POST /api/call-options`，提交 `provider` 及所需的账号、目录设置 |
| 预览、建立任务或保存团队 | `POST /api/preview`，命令 `create`、`publish`。给 `create` 增加 `analysisLead`（汇总成员的 `key`）可创建独立交叉分析，并可用 `phases` 指定各阶段 |
| 配置画布 | 命令 `configure_draft` 设模型，`membership` 增删成员，`change_routes` 改连线，`canvas_position` 保存坐标。成员和连线变更携带 `generation` 与 `contract` |
| 启动、发消息和控制执行 | 命令 `start`、`message`、`message_many`、`process_control` |
| 读取某个任务及成员步骤 | `GET /api/process/<任务 ID>`，按 `steps[].run` 筛选成员。`steps[].details.output` 包含已记录的回合回复 |
| 跟进事件和产物 | `GET /api/events?root=<任务 ID>&after=<seq>`，`GET /api/artifact/<产物 ID>`。原始 HTTP 客户端也可以使用 `GET /api/stream`，传入 `Last-Event-ID` 续读 |

## 直接 HTTP

发现文件默认位于 `%LOCALAPPDATA%\Agent Workbench\desktop-api.json`。隔离实例应同时设置 `WORKBENCH_SHELL_DATA` 和 `WORKBENCH_DATA_DIR`，客户端读取同一个 `WORKBENCH_SHELL_DATA` 下的发现文件。文件中记录 `origin`、`pid`、`version` 和 `credential`。Windows 使用 DPAPI `CurrentUser`，同一 Windows 用户把 `credential` 从 Base64 解码、解密并按 UTF-8 解出凭证，然后发送 `Authorization: Bearer <凭证>`。服务只绑定 `127.0.0.1`，Bearer 请求省略 `Origin`，凭证随运行服务重启而轮换。

`POST /api/command` 的请求头为 `Content-Type: application/json` 和 `Idempotency-Key`，请求体是 `{"action":"操作","data":{},"expected":工作区版本}`。连接文件、解密后的凭证和带鉴权头的请求均留在本机。API 拥有当前桌面操作员的权限。
