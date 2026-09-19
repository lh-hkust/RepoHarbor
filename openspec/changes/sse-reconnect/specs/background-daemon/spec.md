## ADDED Requirements

### Requirement: 前端 SSE 自动重连

系统 SHALL 在前端实现 SSE 自动重连策略。通知 SSE 流（`NotificationContext`）SHALL 使用指数退避重连（1s, 2s, 4s, 8s, 16s, 30s 上限 + ±20% jitter），每次 `onerror` 前 SHALL 关闭上一个 `EventSource` 以禁用浏览器内置重试。连接稳定 5 秒后 SHALL 重置尝试计数器。最多尝试 60 次（约 15 分钟）后 SHALL 显示"服务不可用"横幅。

`ReconnectingEventSource` SHALL 采用 EventEmitter 模式（`on`/`off`/`emit`），事件包括 `message` | `open` | `error` | `reconnecting` | `lost` | `service_pausing`。内部 SHALL 使用 `addEventListener` 接收 SSE 命名事件（如 `service_pausing`），而非仅依赖 `onmessage`。

重连失败 3 次后 SHALL 扫描候选端口的 `/api/health`。候选端口 SHALL 动态推导（当前 origin 端口 + 默认 8427-8526 共 100 个端口，去重）。端口扫描 SHALL 验证 `/api/health` 响应体包含 `{"status":"ok"}`，而非仅检查 200 状态码。端口扫描 SHALL 使用简单 GET 请求（无自定义头）避免 CORS 预检。发现可用端口后 SHALL 持久化活跃任务 ID 到 `sessionStorage`，然后通过 `window.location.href` 重定向。扫描到 503 + `"paused"` 响应体时 SHALL 重定向到该端口并显示暂停状态。

任务 SSE 流（`RepositoryView`、`DockCenterView`）SHALL NOT 实现重连，SSE 错误时 SHALL 切换到 3 秒间隔的 REST 轮询回退。轮询 SHALL 在所有终态（`success`、`failed`、`cancelled`、`interrupted`）后停止，最大 100 次（5 分钟）上限。轮询 SHALL NOT 更新 `taskProgress`（`RunningTaskInfo.current/total` 硬编码为 0，无有效进度数据）。最大并发轮询 SHALL 为 4 个。404 响应时 SHALL 停止轮询并提示"任务被中断"。

系统 SHALL 显示连接状态横幅：`reconnecting` 时显示黄色横幅"正在重新连接..."（5 秒后折叠），`lost` 时显示红色横幅"服务不可用，请检查服务是否运行"（含"立即重试"按钮，每 60 秒自动后台重试）。页面加载初始状态 SHALL 为 `reconnecting`，首次消息后转 `connected`。`connectionState` SHALL 通过 `NotificationContext` 的 Context value 暴露供 `ConnectionBanner` 消费。

系统 SHALL 通过 `addEventListener('service_pausing', handler)` 监听 `service_pausing` SSE 命名事件（非 `onmessage`），收到后主动关闭 `EventSource` 并进入 `reconnecting` 状态，且 SHALL NOT 递增失败计数器。重连 SHALL 使用固定 10s 间隔（非标准退避），快速 pause→resume SHALL 有 5s 冷却。`service_pausing` SHALL NOT 加入 `NotificationType` 联合类型（它是控制事件，非用户通知）。

系统 SHALL 监听 `visibilitychange` 事件，后台标签切回前台时如处于 `reconnecting` 状态 SHALL 立即触发一次重连（跳过退避）并 SHALL 递增计数器。

活跃任务 ID SHALL 通过 `NotificationContext` 的共享 Context 收集（组件注册/注销）。`sessionStorage` 不可用时 SHALL try/catch 优雅降级，不阻断重定向。

系统 SHALL NOT 追发重连期间错过的通知消息。

#### Scenario: 暂停后自动重连
- **WHEN** 服务暂停后恢复
- **THEN** 前端 SHALL 通过指数退避自动重连到 SSE 端点
- **AND** 重连成功后 SHALL 恢复实时通知
- **AND** SHALL NOT 追发暂停期间错过的消息

#### Scenario: service_pausing 命名事件主动断连
- **WHEN** 前端通过 `addEventListener('service_pausing', handler)` 收到 `service_pausing` SSE 命名事件
- **THEN** 前端 SHALL 主动关闭 `EventSource`
- **AND** SHALL 进入 `reconnecting` 状态
- **AND** SHALL NOT 递增失败计数器
- **AND** SHALL 使用固定 10s 间隔重连（非标准退避）

#### Scenario: 快速 pause→resume 冷却
- **WHEN** 服务在 5 秒内连续暂停和恢复
- **THEN** 前端 SHALL 应用 5s 冷却
- **AND** SHALL NOT 在冷却期内发起重连

#### Scenario: 端口变更后重定向
- **WHEN** 服务恢复后绑定了新端口
- **THEN** 前端 SHALL 扫描候选端口的 `/api/health`（8427-8526 共 100 个端口）
- **AND** SHALL 验证响应体包含 `{"status":"ok"}`
- **AND** 发现可用端口后 SHALL 持久化活跃任务 ID 到 `sessionStorage`
- **AND** SHALL 通过 `window.location.href` 重定向到新端口

#### Scenario: 端口扫描找到暂停中的服务器
- **WHEN** 端口扫描发现某端口 `/api/health` 返回 503 + `"paused"`
- **THEN** 前端 SHALL 重定向到该端口
- **AND** SHALL 显示"服务暂停中"状态

#### Scenario: 重定向后恢复任务轮询
- **WHEN** 页面加载后 `sessionStorage` 中存在活跃任务 ID
- **THEN** `NotificationContext` SHALL 恢复这些任务的 REST 轮询
- **AND** 获取到任务终态后 SHALL 清除 `sessionStorage`

#### Scenario: sessionStorage 不可用降级
- **WHEN** `sessionStorage` 不可用（隐私模式）
- **THEN** 前端 SHALL try/catch 优雅降级
- **AND** SHALL NOT 阻断重定向

#### Scenario: 端口扫描验证响应体
- **WHEN** 端口扫描发现某端口 `/api/health` 返回 200
- **AND** 响应体不包含 `{"status":"ok"}`
- **THEN** 前端 SHALL NOT 重定向到该端口

#### Scenario: 端口扫描避免 CORS 预检
- **WHEN** 端口扫描发起跨源 `/api/health` 请求
- **THEN** 请求 SHALL 为简单 GET（无自定义头）
- **AND** SHALL NOT 触发 CORS OPTIONS 预检

#### Scenario: 所有候选端口不可用
- **WHEN** 端口扫描所有候选端口均失败
- **THEN** 前端 SHALL 继续在当前 origin 重试
- **AND** 60 次尝试后 SHALL 显示"服务不可用"横幅

#### Scenario: 服务停止后显示横幅
- **WHEN** 服务停止且 60 次重连尝试均失败
- **THEN** 前端 SHALL 显示红色横幅"服务不可用，请检查服务是否运行"
- **AND** 横幅 SHALL 包含"立即重试"按钮
- **AND** 系统 SHALL 每 60 秒自动后台重试一次

#### Scenario: 重连中显示横幅
- **WHEN** SSE 连接断开后正在重连
- **THEN** 前端 SHALL 显示黄色横幅"正在重新连接..."
- **AND** 5 秒后横幅 SHALL 折叠为图标

#### Scenario: ConnectionBanner 初始状态
- **WHEN** 页面加载时 SSE 连接正在建立
- **THEN** ConnectionBanner SHALL 初始为 `reconnecting` 状态
- **AND** 首次成功消息后 SHALL 转为 `connected`

#### Scenario: 后台标签切前台立即重连
- **WHEN** 后台标签切回前台且处于 `reconnecting` 状态
- **THEN** 前端 SHALL 立即触发一次重连
- **AND** SHALL 跳过退避定时器
- **AND** SHALL 递增计数器

#### Scenario: 任务 SSE 错误时 REST 轮询回退
- **WHEN** 任务 SSE 流发生错误
- **THEN** 前端 SHALL 关闭 SSE 连接
- **AND** SHALL 切换到 3 秒间隔的 REST 轮询获取任务状态
- **AND** SHALL NOT 更新 `taskProgress`（仅检测终态）
- **AND** 任务进入任一终态（`success`/`failed`/`cancelled`/`interrupted`）后 SHALL 停止轮询

#### Scenario: REST 轮询最大次数上限
- **WHEN** REST 轮询达到 100 次（5 分钟）
- **THEN** 前端 SHALL 停止轮询
- **AND** SHALL 提示"任务状态获取超时，服务可能已停止"

#### Scenario: REST 轮询 404 错误处理
- **WHEN** REST 轮询收到 404 响应
- **THEN** 前端 SHALL 停止轮询
- **AND** SHALL 提示"任务被中断，服务可能已重启"

#### Scenario: REST 轮询组件卸载清理
- **WHEN** 组件在 REST 轮询活动时卸载
- **THEN** 前端 SHALL 清除轮询 `setInterval`
- **AND** SHALL NOT 在卸载后更新状态

#### Scenario: REST 轮询最大并发限制
- **WHEN** 多个任务同时处于 REST 轮询状态
- **THEN** 并发轮询数 SHALL NOT 超过 4 个

#### Scenario: 连接稳定后重置计数器
- **WHEN** SSE 连接保持稳定 5 秒
- **THEN** 系统 SHALL 重置尝试计数器为 0
- **AND** 下次断连 SHALL 从 1s 退避重新开始

### Requirement: Health 端点暂停检测

系统 SHALL 在 `/api/health` 端点检查 `is_paused` 状态，暂停时 SHALL 返回 503 Service Unavailable。CORS SHALL 由全局 `CorsLayer`（`main.rs`）处理，无需在 health 端点单独添加 CORS 头。

#### Scenario: 暂停时 Health 返回 503
- **WHEN** 服务处于暂停状态（`is_paused=true`）
- **THEN** `GET /api/health` SHALL 返回 503 Service Unavailable
- **AND** 响应体 SHALL 为 `"paused"`

#### Scenario: 健康时 Health 返回 200
- **WHEN** 服务处于正常运行状态（`is_paused=false`）
- **THEN** `GET /api/health` SHALL 返回 200 OK
- **AND** 响应体 SHALL 包含 `{"status":"ok"}`

### Requirement: 任务状态查询端点

系统 SHALL 提供 `GET /api/tasks/:id/status` 端点，返回单个任务的状态。端点 SHALL 先查询内存中的运行中任务（`TaskManager::get_task_status`），再查询 DB 中的已完成任务（`SyncTaskRepository::get_by_id`）。此端点用于 REST 轮询回退。

#### Scenario: 查询运行中任务状态
- **WHEN** 客户端发送 `GET /api/tasks/:id/status`
- **AND** 任务正在运行
- **THEN** 系统 SHALL 返回 200 OK
- **AND** 响应体 SHALL 包含任务状态字段（`state`/`phase`/`current`/`total`）

#### Scenario: 查询已完成任务状态
- **WHEN** 客户端发送 `GET /api/tasks/:id/status`
- **AND** 任务已完成（不在内存中但在 DB 中）
- **THEN** 系统 SHALL 返回 200 OK
- **AND** 响应体 SHALL 包含任务终态（`state` 为 `success`/`failed`/`cancelled`/`interrupted`）

#### Scenario: 查询不存在的任务
- **WHEN** 客户端发送 `GET /api/tasks/:id/status`
- **AND** 任务在内存和 DB 中均不存在
- **THEN** 系统 SHALL 返回 404 Not Found
