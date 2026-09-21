# background-daemon Specification

## Purpose
TBD - created by archiving change background-daemon-tray. Update Purpose after archive.

## Requirements

### Requirement: 后台进程模式

系统 SHALL 以隐藏窗口方式运行服务进程。在 Windows 平台的 Release 构建下，系统 SHALL 使用 `#![cfg_attr(all(target_os = "windows", not(debug_assertions)), windows_subsystem = "windows")]` 属性彻底消除 CMD 终端窗口。系统 SHALL 设置 panic hook 将 panic 信息写入日志文件，确保 Release 构建下崩溃信息不丢失。关闭命令行窗口 SHALL NOT 导致服务退出。服务进程 SHALL 在后台持续运行直到用户通过系统托盘菜单的"退出程序"操作或任务管理器显式终止。

#### Scenario: Release 构建无 CMD 窗口
- **WHEN** 以 Release 模式编译并运行 `repoharbor-server.exe`
- **THEN** 系统 SHALL NOT 显示任何 CMD 终端窗口
- **AND** 仅在系统托盘区域显示 RepoHarbor 图标

#### Scenario: Debug 构建保留控制台输出
- **WHEN** 以 Debug 模式编译并运行 `repoharbor-server.exe`
- **THEN** 系统 SHALL 保留控制台窗口用于调试输出

#### Scenario: Release 构建 panic 信息记录
- **WHEN** Release 构建下服务发生 panic
- **THEN** panic hook SHALL 将 panic 信息和调用栈写入日志文件
- **AND** 系统 SHALL 在日志文件中记录崩溃时间

#### Scenario: 关闭控制台窗口服务不退出
- **WHEN** 用户通过 `start.bat` 启动服务后关闭弹出的命令行窗口
- **THEN** 服务进程继续在后台运行，Web UI 仍可正常访问

#### Scenario: start.bat 异步启动
- **WHEN** 用户通过 `start.bat` 启动服务
- **THEN** `start.bat` SHALL 使用 `start` 命令异步启动 `repoharbor-server.exe`
- **AND** 关闭 `start.bat` 的 cmd 窗口 SHALL NOT 终止服务进程
- **AND** 窗口提示"关闭此窗口不会停止服务，请使用托盘退出"

#### Scenario: 开机自启无可见窗口
- **WHEN** 系统开机并触发注册表自启项
- **THEN** 服务以后台方式启动，不显示任何可见窗口

#### Scenario: 后台进程可被任务管理器终止
- **WHEN** 用户打开任务管理器找到 `repoharbor-server.exe` 进程并结束进程
- **THEN** 服务停止运行

### Requirement: 系统托盘图标

系统 SHALL 在服务运行时在 Windows 系统托盘显示 RepoHarbor 图标。托盘 tooltip SHALL 动态显示服务状态和实际运行端口，格式为 `"RepoHarbor — {状态} — localhost:{端口}"`。托盘图标 SHALL 提供右键菜单，菜单项按以下分组和顺序排列，使用分隔符分组：

**组1 — 入口操作**:
1. "打开 RepoHarbor"（在默认浏览器打开 Web UI，使用实际绑定端口）

**组2 — 桌面版**:
2. "打开桌面版"（拉起桌面版窗口；无桌面版编译支持时此菜单项 SHALL 不显示或禁用，禁用时提示"桌面版即将推出"）

**组3 — 服务控制**（动态显示，暂停时显示"恢复服务"，运行时显示"暂停服务"）:
3. "暂停服务"/"恢复服务"（互斥动态显示，而非同时显示两项一禁一启）

**组4 — 设置**:
4. "运行时参数设置"（在默认浏览器打开设置页面 `http://localhost:{port}/settings`）

**组5 — 生命周期**:
5. "重启服务"（终止当前进程并重新启动）
6. "退出程序"（彻底销毁所有资源并退出进程）

托盘图标 SHALL 根据服务状态显示不同图标：正常（Idle）、同步中（Syncing）、暂停中（Pausing）、已暂停（Paused）、恢复中（Resuming）、错误（Error）。菜单顶部 SHALL 显示不可点击的状态信息行，包含当前状态和运行端口。

#### Scenario: 托盘图标显示
- **WHEN** 服务启动
- **THEN** 系统托盘出现 RepoHarbor 图标（使用 `repoharbor.ico`）
- **AND** tooltip 显示 `"RepoHarbor — 运行中 — localhost:{实际端口}"`

#### Scenario: 端口自动递增后 tooltip 更新
- **WHEN** 配置端口 8427 被占用，系统自动递增到 8429
- **THEN** tooltip SHALL 显示 `"RepoHarbor — 运行中 — localhost:8429"`
- **AND** 菜单状态行 SHALL 显示 `"localhost:8429 (配置: 8427)"`

#### Scenario: 打开 Web UI
- **WHEN** 用户右键托盘图标并点击"打开 RepoHarbor"
- **THEN** 系统在默认浏览器中打开 `http://localhost:{实际绑定端口}`

#### Scenario: 暂停/恢复动态菜单
- **WHEN** 服务处于运行状态
- **THEN** 菜单组3 SHALL 显示"暂停服务"
- **WHEN** 服务处于暂停状态
- **THEN** 菜单组3 SHALL 显示"恢复服务"

#### Scenario: 暂停服务
- **WHEN** 用户右键托盘图标并点击"暂停服务"
- **THEN** 系统 SHALL 先通过 SSE 广播 `service-pausing` 事件
- **AND** 等待 2 秒让前端处理
- **AND** 停止调度轮询、snapshot 任务和 stats_cache 任务
- **AND** 在 5 秒超时内关闭 HTTP listener（强制断开 SSE 等长连接）
- **AND** 托盘图标 SHALL 变灰（使用 `repoharbor-paused.ico`）
- **AND** tooltip 更新为 `"RepoHarbor — 已暂停 — localhost:{端口}"`
- **AND** 菜单组3 切换为"恢复服务"

#### Scenario: 恢复服务
- **WHEN** 用户右键托盘图标并点击"恢复服务"
- **AND** 服务当前处于暂停状态
- **THEN** 系统 SHALL 重新探测可用端口（原端口可能已被占用）
- **AND** 使用 `SO_REUSEADDR` 选项重新绑定 HTTP 端口
- **AND** 恢复调度轮询、snapshot 任务和 stats_cache 任务
- **AND** 托盘图标 SHALL 恢复为正常状态
- **AND** tooltip 更新为 `"RepoHarbor — 运行中 — localhost:{实际端口}"`

#### Scenario: 恢复时端口被占用自动重新探测
- **WHEN** 用户从暂停状态恢复服务
- **AND** 暂停期间原端口被其他程序占用
- **THEN** 系统 SHALL 自动递增探测新可用端口
- **AND** tooltip 和菜单链接 SHALL 更新为新端口

#### Scenario: 恢复时所有端口被占用
- **WHEN** 用户从暂停状态恢复服务
- **AND** `bind_available_port` 在配置端口起连续 100 个端口均被占用
- **THEN** 系统 SHALL 显示错误图标（`repoharbor-error.ico`）
- **AND** tooltip SHALL 更新为 `"RepoHarbor — 错误: 无可用端口"`
- **AND** 系统 SHALL 保持托盘事件循环运行
- **AND** 系统 SHALL NOT 自动退出
- **AND** 用户 SHALL 能通过托盘菜单"退出程序"手动退出

#### Scenario: 重启服务
- **WHEN** 用户右键托盘图标并点击"重启服务"
- **THEN** 当前服务进程终止并立即重新启动，端口在 3 秒内重新可用

#### Scenario: 停止服务
- **WHEN** 用户右键托盘图标并点击"停止服务"
- **THEN** 服务触发优雅关闭，完成进行中的任务后退出，托盘图标消失

#### Scenario: 退出程序
- **WHEN** 用户右键托盘图标并点击"退出程序"
- **THEN** 服务触发优雅关闭流程
- **AND** 完成进行中的任务后彻底退出进程
- **AND** 托盘图标消失

#### Scenario: 状态图标动态更新
- **WHEN** 服务状态发生变化（开始同步、暂停、出错、恢复正常）
- **THEN** 托盘图标 SHALL 自动切换为对应状态的图标

### Requirement: 优雅关闭

系统 SHALL 在收到停止信号时执行优雅关闭流程：停止接受新的同步任务、等待进行中的任务完成（最长 30 秒）、关闭 HTTP 服务器、释放数据库连接、退出进程。

#### Scenario: 优雅关闭完成进行中任务
- **WHEN** 用户通过托盘菜单点击"停止服务"时有同步任务正在执行
- **THEN** 系统等待同步任务完成（最长 30 秒）后退出，未完成任务标记为 `interrupted` 状态

#### Scenario: 优雅关闭超时强制退出
- **WHEN** 优雅关闭等待超过 30 秒仍有任务未完成
- **THEN** 系统强制退出，未完成任务在下次启动时被 `cleanup_orphaned_tasks` 标记为 `interrupted`

#### Scenario: Ctrl+C 信号触发优雅关闭
- **WHEN** 服务进程收到 Ctrl+C 信号（SIGINT / CTRL_C_EVENT）
- **THEN** 系统执行与"停止服务"相同的优雅关闭流程

### Requirement: 暂停/恢复服务状态管理

系统 SHALL 支持服务的暂停和恢复操作。暂停时系统 SHALL 停止调度轮询、snapshot 任务、stats_cache 任务和 HTTP 端口监听（但保持托盘事件循环运行）。恢复时系统 SHALL 重新探测可用端口、绑定 HTTP 端口并重启调度轮询和后台任务。

暂停时如有进行中的同步任务，系统 SHALL 等待其完成（最长 30 秒）后再关闭 HTTP listener。暂停操作 SHALL 在 5 秒超时内完成，超时后强制断开所有连接（包括 SSE 长连接）。

恢复操作期间，托盘 SHALL 显示过渡状态。恢复成功或失败后 SHALL 更新图标和 tooltip 反馈结果。

#### Scenario: 暂停时停止调度和后台任务
- **WHEN** 服务处于暂停状态
- **THEN** 调度器 SHALL NOT 执行任何轮询周期
- **AND** snapshot 任务 SHALL 停止
- **AND** stats_cache 任务 SHALL 停止
- **AND** HTTP 端口监听 SHALL 停止
- **AND** 托盘事件循环 SHALL 继续运行

#### Scenario: 暂停时等待进行中任务
- **WHEN** 用户点击"暂停服务"时有同步任务正在执行
- **THEN** 系统 SHALL 等待任务完成（最长 30 秒）
- **AND** 等待期间通过 SSE 广播 `service-pausing` 事件
- **AND** 超时后强制关闭 HTTP listener

#### Scenario: 暂停时 SSE 连接强制断开
- **WHEN** 暂停操作开始关闭 HTTP listener 时有活跃的 SSE 连接
- **THEN** 系统 SHALL 在 5 秒超时内强制断开所有 SSE 连接
- **AND** 前端 SHALL 实现指数退避重连策略（1s, 2s, 4s, 8s, 上限 30s）

#### Scenario: 恢复时重启监听和后台任务
- **WHEN** 用户从暂停状态恢复服务
- **THEN** 系统 SHALL 重新探测可用端口并绑定
- **AND** 调度器 SHALL 恢复正常轮询周期
- **AND** snapshot 和 stats_cache 任务 SHALL 恢复
- **AND** 托盘图标 SHALL 从暂停状态恢复为正常状态

#### Scenario: 暂停状态下退出程序
- **WHEN** 服务处于暂停状态时用户点击"退出程序"
- **THEN** 系统 SHALL 执行 task cleanup（等待进行中任务完成）
- **AND** SHALL NOT 尝试关闭已停止的 HTTP listener
- **AND** 进程 SHALL 正常退出

#### Scenario: 暂停状态下重启服务
- **WHEN** 服务处于暂停状态时用户点击"重启服务"
- **THEN** 系统 SHALL 执行 task cleanup
- **AND** spawn 新进程并退出当前进程

#### Scenario: 重启时 spawn 新进程失败
- **WHEN** 用户点击"重启服务"
- **AND** 系统 spawn 新进程失败（如可执行文件被删除或权限不足）
- **THEN** 系统 SHALL 显示错误图标
- **AND** tooltip SHALL 更新为 `"RepoHarbor — 错误: 重启失败"`
- **AND** 系统 SHALL 保持当前进程运行（不退出）
- **AND** 用户 SHALL 能通过托盘菜单"退出程序"手动退出

#### Scenario: SIGTERM 在暂停状态下触发退出
- **WHEN** 服务处于暂停状态（`is_paused=true`）时收到 SIGTERM 或 SIGINT 信号
- **THEN** 系统 SHALL 设置 `shutdown_flag=true`
- **AND** 暂停等待循环 SHALL 检测到 `shutdown_flag` 并退出
- **AND** 系统 SHALL 执行 `cleanup_tasks`（等待进行中任务完成，最长 30 秒）
- **AND** SHALL NOT 尝试关闭已停止的 HTTP listener
- **AND** 进程 SHALL 正常退出

#### Scenario: SIGTERM 在暂停过渡期间中止
- **WHEN** 服务正在执行暂停过渡（2 秒 SSE 等待或 30 秒任务等待期间）时收到 SIGTERM 或 SIGINT 信号
- **THEN** 系统 SHALL 通过 `select!` 守卫立即中止等待
- **AND** 设置 `shutdown_flag=true`
- **AND** 跳过剩余暂停步骤，直接执行 `cleanup_tasks` 并退出
- **AND** 过渡期间已发送的 `service-pausing` SSE 事件 SHALL 被前端用于触发重连逻辑

#### Scenario: 退出过程中 Resume 被忽略
- **WHEN** 服务正在退出（`shutdown_flag=true`）时收到 `TrayAction::Resume` 或 `POST /api/server/resume` 请求
- **THEN** 系统 SHALL 静默丢弃该操作
- **AND** SHALL NOT 清除 `shutdown_flag` 标志
- **AND** SHALL NOT 清除 `is_paused` 标志
- **AND** 退出流程 SHALL 不受影响继续执行

#### Scenario: 恢复时端口变更更新 tooltip
- **WHEN** 用户从暂停状态恢复服务
- **AND** 暂停期间原端口被其他程序占用
- **THEN** 系统 SHALL 通过 `bind_available_port` 自动递增探测新可用端口
- **AND** SHALL 发送 `TrayCommand::UpdatePort(新端口)` 更新托盘
- **AND** tooltip SHALL 更新为 `"RepoHarbor — 恢复中... — localhost:{新端口}"`
- **AND** 恢复完成后 tooltip SHALL 更新为 `"RepoHarbor — 运行中 — localhost:{新端口}"`
- **AND** 菜单状态行 SHALL 显示 `"localhost:{新端口} (配置: {原配置端口})"`

#### Scenario: 暂停状态下数据库被锁定
- **WHEN** 服务处于暂停状态
- **THEN** SQLite 数据库连接 SHALL 保持打开（不释放）
- **AND** 其他进程尝试访问数据库 SHALL 收到 `SQLITE_BUSY` 错误
- **AND** 系统 SHALL NOT 在暂停期间关闭数据库连接
- **AND** 恢复后数据库连接 SHALL 可正常读写

#### Scenario: Windows 会话注销或系统关机
- **WHEN** Windows 系统发送 `WM_ENDSESSION` 消息（用户注销、关机或重启）
- **THEN** 托盘消息循环 SHALL 拦截 `WM_ENDSESSION` 消息
- **AND** SHALL 发送 `TrayAction::Quit` 触发优雅关闭
- **AND** 系统 SHALL 在 Windows 强制终止前（默认 5 秒窗口）尽力完成 cleanup_tasks
- **AND** 若 cleanup 未完成，SQLite WAL 文件 SHALL 在下次启动时自动恢复
- **AND** 孤儿克隆任务 SHALL 在下次启动时由调度器清理

### Requirement: API 暂停/恢复端点

系统 SHALL 提供 HTTP API 端点用于暂停和恢复服务，以支持 headless 和 Docker 部署模式下的远程控制。端点 SHALL 在非 headless 模式下与托盘菜单操作等效（设置相同的 `is_paused` 标志）。

- `POST /api/server/pause`：触发暂停流程。若服务已在暂停，返回 200 OK（幂等）。若服务正在退出（`shutdown_flag=true`），返回 409 Conflict。
- `POST /api/server/resume`：触发恢复流程。若服务已在运行，返回 200 OK（幂等）。若服务正在退出（`shutdown_flag=true`），返回 409 Conflict。

暂停端点 SHALL 先通过 SSE 广播 `service-pausing` 事件，然后设置 `is_paused=true`。恢复端点 SHALL 清除 `is_paused=false`，由 serve loop 检测并重新绑定端口。

#### Scenario: API 暂停服务
- **WHEN** 客户端发送 `POST /api/server/pause` 且服务处于运行状态
- **THEN** 系统 SHALL 广播 `service-pausing` SSE 事件
- **AND** 设置 `is_paused=true`
- **AND** 返回 200 OK，响应体为 `"Pausing"`

#### Scenario: API 恢复服务
- **WHEN** 客户端发送 `POST /api/server/resume` 且服务处于暂停状态
- **THEN** 系统 SHALL 设置 `is_paused=false`
- **AND** 返回 200 OK，响应体为 `"Resuming"`
- **AND** serve loop SHALL 检测到 `is_paused=false` 并重新绑定端口

#### Scenario: API 暂停时服务正在退出
- **WHEN** 客户端发送 `POST /api/server/pause` 且 `shutdown_flag=true`
- **THEN** 系统 SHALL 返回 409 Conflict，响应体为 `"Server is shutting down"`
- **AND** SHALL NOT 修改任何状态标志

#### Scenario: API 幂等暂停
- **WHEN** 客户端发送 `POST /api/server/pause` 且 `is_paused` 已为 true
- **THEN** 系统 SHALL 返回 200 OK，响应体为 `"Already paused"`
- **AND** SHALL NOT 重复广播 `service-pausing` 事件

#### Scenario: API 幂等恢复
- **WHEN** 客户端发送 `POST /api/server/resume` 且 `is_paused` 已为 false（服务已在运行）
- **THEN** 系统 SHALL 返回 200 OK，响应体为 `"Already running"`
- **AND** SHALL NOT 修改任何状态标志

### Requirement: 单实例检查

系统 SHALL 在启动时执行单实例检查，防止多个 RepoHarbor 进程同时运行。在 Windows 平台 SHALL 使用 named mutex（`Global\RepoHarbor-SingleInstance`）实现。若检测到已有实例运行，新进程 SHALL 打开浏览器指向已有实例的 Web UI 并退出。

#### Scenario: 首次启动创建 mutex
- **WHEN** 服务首次启动且无其他 RepoHarbor 进程运行
- **THEN** 系统 SHALL 成功创建 named mutex `Global\RepoHarbor-SingleInstance`
- **AND** 服务正常启动

#### Scenario: 第二实例检测到已有实例
- **WHEN** 服务启动时检测到 `Global\RepoHarbor-SingleInstance` mutex 已存在
- **THEN** 系统 SHALL 在默认浏览器打开 `http://localhost:{配置端口}`
- **AND** 新进程 SHALL 立即退出
- **AND** SHALL NOT 创建托盘图标

#### Scenario: 进程崩溃后 mutex 自动释放
- **WHEN** 服务进程因崩溃或被强制终止
- **THEN** Windows SHALL 自动释放 named mutex
- **AND** 下次启动 SHALL 能成功创建 mutex

### Requirement: 首次启动向导 gating

系统 SHALL 根据 `settings.wizard_completed` 字段控制首次启动行为。当 `wizard_completed` 为 null 时（首次启动），系统 SHALL 自动打开浏览器指向 `/wizard` 页面。当 `wizard_completed` 有值时（后续启动），系统 SHALL NOT 自动打开浏览器，让用户通过托盘菜单手动访问。

#### Scenario: 首次启动自动打开向导
- **WHEN** 服务启动且 `settings.wizard_completed` 为 null
- **THEN** 系统 SHALL 在默认浏览器打开 `http://localhost:{实际端口}/wizard`
- **AND** SHALL 显示 Toast 通知提示用户服务已最小化到系统托盘

#### Scenario: 后续启动不自动打开浏览器
- **WHEN** 服务启动且 `settings.wizard_completed` 有值（非 null）
- **THEN** 系统 SHALL NOT 自动打开浏览器
- **AND** 用户 SHALL 通过托盘菜单"打开 RepoHarbor"手动访问

### Requirement: Toast 通知

系统 SHALL 在首次启动时显示 Windows Toast 通知，告知用户服务已启动并最小化到系统托盘。通知 SHALL 使用 `notify-rust` crate 实现，仅在 `#[cfg(target_os = "windows")]` 条件下编译。后续启动 SHALL NOT 显示 Toast 通知。

#### Scenario: 首次启动显示 Toast
- **WHEN** 服务首次启动（`wizard_completed` 为 null）且运行在 Windows 平台
- **THEN** 系统 SHALL 显示 Toast 通知，标题为 "RepoHarbor"，内容为 "RepoHarbor 已启动并最小化到系统托盘。点击任务栏右下角的 ^ 图标找到 RepoHarbor。"

#### Scenario: 后续启动不显示 Toast
- **WHEN** 服务后续启动（`wizard_completed` 有值）
- **THEN** 系统 SHALL NOT 显示 Toast 通知

#### Scenario: 非 Windows 平台不显示 Toast
- **WHEN** 服务运行在非 Windows 平台
- **THEN** Toast 通知代码 SHALL NOT 编译

### Requirement: Unix SIGTERM 信号处理

系统 SHALL 在 Unix 平台（`#[cfg(all(unix, feature = "headless"))]`）处理 SIGTERM 和 SIGINT 信号。收到信号后 SHALL 设置 `shutdown_flag=true`，触发优雅关闭流程。此功能确保 Docker 容器在 `docker stop` 时能正确接收 SIGTERM 并优雅退出。

#### Scenario: Docker 容器收到 SIGTERM
- **WHEN** Docker 容器运行 RepoHarbor 且执行 `docker stop`
- **THEN** 系统 SHALL 收到 SIGTERM 信号
- **AND** 设置 `shutdown_flag=true`
- **AND** 触发优雅关闭流程（等待任务完成最长 30 秒）
- **AND** 进程 SHALL 在 `stop_grace_period`（35 秒）内退出

#### Scenario: Unix 手动发送 SIGTERM
- **WHEN** 用户执行 `kill <pid>` 发送 SIGTERM
- **THEN** 系统 SHALL 与 Docker 场景执行相同的优雅关闭流程

### Requirement: Health 端点关闭感知

系统 SHALL 在 `GET /api/health` 端点检查 `shutdown_flag`。当 `shutdown_flag=true` 时 SHALL 返回 503 Service Unavailable，告知 Docker 负载均衡器停止路由流量。正常状态下 SHALL 返回 200 OK。

#### Scenario: 正常运行时 health 返回 200
- **WHEN** 服务正常运行且 `shutdown_flag=false`
- **THEN** `GET /api/health` SHALL 返回 200 OK

#### Scenario: 关闭过程中 health 返回 503
- **WHEN** 服务正在关闭（`shutdown_flag=true`）
- **THEN** `GET /api/health` SHALL 返回 503 Service Unavailable
- **AND** 响应体 SHALL 为 `"shutting down"`

#### Scenario: 暂停状态下 health 不可达
- **WHEN** 服务处于暂停状态（HTTP listener 已关闭）
- **THEN** `GET /api/health` SHALL 连接被拒绝
- **AND** Docker 健康检查 SHALL 标记容器为 unhealthy
