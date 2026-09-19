## 1. CMD 窗口隐藏与 panic hook

- [x] 1.1 在 `crates/server/src/main.rs` 顶部添加 `#![cfg_attr(all(target_os = "windows", not(debug_assertions)), windows_subsystem = "windows")]`，验证 `cargo build --release` 编译成功且运行时无 CMD 窗口
- [x] 1.2 在 `main()` 中设置 panic hook，将 panic 信息写入日志文件，验证 Release 构建下 panic 信息不丢失
- [x] 1.3 更新 `scripts/installer/start.bat` 使用 `start` 命令异步启动 `repoharbor-server.exe`，添加"关闭此窗口不会停止服务"提示，验证关闭 bat 窗口不终止服务
- [x] 1.4 验证 `cargo build`（Debug 模式）仍保留控制台窗口，`tracing` 日志输出正常

## 2. 端口自动递增探测（消除 TOCTOU 竞态）

- [x] 2.1 在 `crates/server/src/main.rs` 中实现 `bind_available_port(start: u16) -> Option<(tokio::net::TcpListener, u16)>`，使用 `socket2::Socket` 设置 `SO_REUSEADDR` 后绑定（不释放端口），通过 `from_std` 转换为 tokio listener，使用 `..=65535` + `take(100)` 避免 u16 溢出，验证单元测试覆盖正常绑定、端口冲突递增、接近 65535 边界、全部占用返回 None
- [x] 2.2 将实际绑定端口存入 `Arc<AtomicU16>`，替换当前闭包中不可变的 `port` 变量，验证 `TrayAction::OpenBrowser` 使用动态端口
- [x] 2.3 重构端口绑定逻辑：将 `resolve_port()` 返回的端口传入 `bind_available_port()`，替换当前重试 3 次后失败的逻辑，验证启动日志记录实际绑定端口

## 3. main.rs 重构为 serve loop

- [x] 3.1 将 `axum::serve(listener, app).await` 重构为可重入的 `loop`，支持暂停后重新探测端口和绑定，提取 `cleanup_tasks` 为独立函数在暂停关闭和 shutdown 关闭路径上都调用，验证正常启动→退出流程不受影响
- [x] 3.2 添加 `is_paused: Arc<AtomicBool>` 标志（使用 `SeqCst` 序），复用现有 `shutdown_flag` 检测退出，实现状态转换矩阵，验证暂停→恢复→正常退出流程正确
- [x] 3.3 实现 graceful shutdown future 轮询 `is_paused` 和 `shutdown_flag`（每 100ms），验证暂停后 axum 停止接受新连接并排空现有 SSE 连接

## 4. 状态标志与 cleanup_tasks

- [x] 4.1 在 `AppState` 中添加 `is_paused: Arc<AtomicBool>` 字段，验证编译通过
- [x] 4.2 实现 `cleanup_tasks(state: &AppState, wait_for_running: bool)` 函数：`wait_for_running=true` 时等待运行中任务完成（最长 30 秒），`false` 时直接返回，验证暂停和退出路径都正确调用

## 5. TrayAction/TrayCommand/ServiceStatus 枚举扩展

- [x] 5.1 在 `crates/server/src/tray.rs` 中扩展 `TrayAction` 枚举，新增 `OpenDesktop`、`Pause`、`Resume`、`Settings`、`Quit` 变体（移除原 `Stop`），验证编译通过
- [x] 5.2 扩展 `ServiceStatus` 枚举新增 `Pausing`、`Paused`、`Resuming` 变体，添加 `status_to_icon_path` 对应图标，添加单元测试验证各状态图标路径正确
- [x] 5.3 扩展 `TrayCommand` 枚举新增 `UpdateStatus(ServiceStatus)`、`UpdateTooltip(String)`、`UpdatePort(u16)`、`Shutdown` 变体，验证编译通过
- [x] 5.4 更新 `tray.rs` 中 `#[cfg(not(target_os = "windows"))]` 的 stub 实现，确保新增枚举变体在非 Windows 平台编译通过
- [x] 5.5 更新 `main.rs` 中的 `tray_action_rx` 事件处理 match 块，添加所有新变体的处理分支

## 6. 托盘菜单扩展与 tooltip

- [x] 6.1 在 `spawn_tray_thread` 中创建 6 项菜单（使用分隔符分组）：打开 RepoHarbor | 打开桌面版 | 暂停/恢复服务（动态显示） | 运行参数设置 | 重启服务 | 退出程序，验证菜单项顺序和分组正确
- [x] 6.2 实现动态菜单项：暂停时显示"恢复服务"，运行时显示"暂停服务"（通过 `MenuItem::set_enabled` 或动态重建菜单），验证状态切换正确
- [x] 6.3 实现"打开桌面版"菜单项的条件禁用：无 desktop 编译支持时不显示或禁用，提示"桌面版即将推出"，验证 `cfg` 属性正确控制行为
- [x] 6.4 实现托盘 tooltip 动态显示 `"RepoHarbor — {状态} — localhost:{端口}"`，验证端口自动递增后 tooltip 更新
- [x] 6.5 实现菜单顶部不可点击的状态信息行（当前状态 + 运行端口），验证信息正确显示
- [x] 6.6 实现暂停时"运行时参数设置"菜单项禁用，验证暂停状态下无法打开设置页
- [x] 6.7 将 `action_tx.blocking_send` 替换为 `try_send`，channel 满时记录日志并忽略，验证托盘 UI 不因 channel 积压而冻结

## 7. 暂停/恢复逻辑

- [x] 7.1 实现暂停逻辑：收到 `TrayAction::Pause` 时先通过 SSE 广播 `service-pausing` 事件，等待 2 秒，设置 `is_paused=true`，停止调度轮询、snapshot 任务和 stats_cache 任务，验证暂停后 HTTP 请求不可达
- [x] 7.2 实现暂停时等待进行中任务完成（最长 30 秒），使用 `select!` 守护等待可被 `shutdown_flag` 中止，验证有任务运行时暂停等待任务完成
- [x] 7.3 实现恢复逻辑：收到 `TrayAction::Resume` 时检查 `shutdown_flag`（若为 true 则静默丢弃），设置 `is_paused=false`，调用 `bind_available_port()` 重新探测端口（使用 `SO_REUSEADDR`），重新启动 `axum::serve` 和调度轮询，验证恢复后 HTTP 请求可达且调度正常运行
- [x] 7.4 实现恢复时端口被占用自动重新探测，发送 `TrayCommand::UpdatePort(新端口)` 更新 tooltip，验证 tooltip 和菜单链接更新为新端口
- [x] 7.5 实现恢复时所有端口被占用的错误处理：`bind_available_port` 返回 None 时显示错误图标，tooltip 显示 `"RepoHarbor — 错误: 无可用端口"`，保持托盘存活不自动退出，验证用户可通过"退出程序"手动退出
- [x] 7.6 实现暂停/恢复时的图标切换：暂停时发送 `TrayCommand::UpdateStatus(Pausing)` 然后 `Paused`，恢复时发送 `Resuming` 然后根据调度状态发送 `Idle` 或 `Syncing`，验证图标正确切换
- [x] 7.7 实现 `broadcast_service_pausing()` 方法在 `EventBroadcaster` 中，发送 `service_pausing` 系统事件，验证 SSE 客户端收到事件

## 8. 暂停下异常处理

- [x] 8.1 实现暂停状态下退出程序：执行 `cleanup_tasks`（不尝试关闭已停止的 HTTP listener），验证进程正常退出且托盘图标消失
- [x] 8.2 实现暂停状态下重启服务：执行 `cleanup_tasks` + spawn 新进程 + 退出当前进程，spawn 失败时显示错误图标且当前进程不退出，验证重启后新进程正常运行，验证 spawn 失败时错误处理正确
- [x] 8.3 实现暂停状态下 SIGTERM 触发退出：`is_paused=true` 时收到 SIGTERM/ctrl_c 设置 `shutdown_flag=true`，暂停等待循环检测到并退出，执行 `cleanup_tasks`，验证 Docker `docker stop` 在暂停状态下能正确退出
- [x] 8.4 实现暂停过渡期间 SIGTERM 中止：2 秒 SSE 等待或 30 秒任务等待期间收到 SIGTERM/ctrl_c 通过 `select!` 中止，设置 `shutdown_flag=true`，跳过剩余暂停步骤直接执行 `cleanup_tasks` 并退出
- [x] 8.5 实现退出过程中 Resume 被忽略：`shutdown_flag=true` 时 `TrayAction::Resume` 和 `POST /api/server/resume` 被静默丢弃，不修改任何状态标志，验证退出流程不受影响
- [x] 8.6 验证暂停状态下数据库被锁定：SQLite 连接在暂停期间保持打开，其他进程收到 `SQLITE_BUSY`，恢复后数据库连接可正常读写
- [x] 8.7 实现 Windows 会话注销处理：在托盘消息循环中拦截 `WM_ENDSESSION` 消息，发送 `TrayAction::Quit` 触发优雅关闭，验证会话注销时进程执行 cleanup

## 9. API 暂停/恢复端点

- [x] 9.1 创建 `routes/server.rs` 模块，实现 `POST /api/server/pause` 端点：检查 `shutdown_flag`（返回 409）、检查 `is_paused` 幂等（返回 200 "Already paused"）、广播 `service_pausing`、设置 `is_paused=true`、返回 200 "Pausing"
- [x] 9.2 实现 `POST /api/server/resume` 端点：检查 `shutdown_flag`（返回 409）、检查 `!is_paused` 幂等（返回 200 "Already running"）、设置 `is_paused=false`、返回 200 "Resuming"
- [x] 9.3 验证 API 端点与托盘菜单操作等效（设置相同的 `is_paused` 标志），验证幂等性和退出优先级

## 10. 单实例检查

- [x] 10.1 实现 `check_single_instance()` 函数（Windows named mutex `Global\RepoHarbor-SingleInstance`），使用 `windows_sys::Win32::System::Threading::CreateMutexW` 和 `windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS}`，添加 `wide_str` 辅助函数，添加 `CreateMutexW` 返回 null 时的 fallback（记录日志并允许启动），验证首次启动创建 mutex 成功
- [x] 10.2 实现第二实例检测：mutex 已存在时在默认浏览器打开 `http://localhost:{配置端口}` 并退出，不创建托盘图标，验证第二实例正确退出
- [x] 10.3 在 `crates/server/Cargo.toml` 中添加 `Win32_System_Threading` 和 `Win32_Foundation` features，验证编译通过

## 11. 首次启动向导 gating + Toast 通知

- [x] 11.1 实现首次启动向导 gating：读取 `settings.wizard_completed`，为 null 时自动在默认浏览器打开 `http://localhost:{实际端口}/wizard`，非 null 时不自动打开，验证首次启动和后续启动行为正确
- [x] 11.2 实现 Toast 通知：首次启动时使用 `notify-rust` 显示 Windows Toast 通知（标题 "RepoHarbor"，内容 "RepoHarbor 已启动并最小化到系统托盘..."，指定 `.app_id("com.repoharbor.RepoHarbor")` AUMID），后续启动不显示，验证 `#[cfg(target_os = "windows")]` 门控正确，Toast 不显示时 fallback 使用 balloon tip
- [x] 11.3 在 `crates/server/Cargo.toml` 中添加 `notify-rust` 作为可选依赖（`#[cfg(target_os = "windows")]`），验证编译通过

## 12. Unix SIGTERM 信号处理

- [x] 12.1 实现 `wait_for_unix_signal(shutdown_flag: Arc<AtomicBool>)` 函数（`#[cfg(all(unix, feature = "headless"))]`），使用 `tokio::signal::unix` 捕获 SIGTERM 和 SIGINT，设置 `shutdown_flag=true`，验证 Docker 容器 `docker stop` 时进程收到 SIGTERM 并优雅退出
- [x] 12.2 更新 `docker-compose.yml` 设置 `stop_grace_period: 35s`，验证 Docker 有足够时间完成 30 秒任务排空

## 13. Health 端点关闭感知

- [x] 13.1 在 `GET /api/health` 端点添加 `shutdown_flag` 检查：`shutdown_flag=true` 时返回 503 Service Unavailable（响应体 "shutting down"），正常状态返回 200 OK，验证 Docker 负载均衡器在关闭期间停止路由流量

## 14. 调度器/Snapshot/StatsCache 暂停感知

- [x] 14.1 将调度器从 `tokio::time::interval(60s)` 改为 `tokio::time::sleep(1s)` 循环 + 经过时间检查，暂停后最多 1 秒内生效，验证暂停响应时间
- [x] 14.2 在 `snapshot.rs` 的 `wait_for_shutdown` 函数中添加 `is_paused` 检查，检测到暂停时任务返回（恢复时可重新 spawn），验证暂停后 snapshot 任务停止
- [x] 14.3 在 `stats_cache` 任务中添加 `is_paused` 检查，与 snapshot 相同的模式，验证暂停后 stats_cache 任务停止

## 15. 托盘参数设置（浏览器设置页）

- [x] 15.1 实现"运行时参数设置"菜单项：点击后在默认浏览器打开 `http://localhost:{实际端口}/settings`，验证浏览器正确打开设置页
- [x] 15.2 验证 headless 模式下"参数设置"菜单项不显示（`#[cfg(not(feature = "headless"))]` 控制）

## 16. 图标资源与构建脚本

- [x] 16.1 创建 `repoharbor-paused.ico` 图标文件（灰色调），放置在 `scripts/installer/` 目录，验证 `status_to_icon_path` 正确引用
- [x] 16.2 更新 `scripts/installer/repoharbor.iss` 的 `[Files]` 段添加 `repoharbor-paused.ico`，验证 Inno Setup 编译成功
- [x] 16.3 更新 `scripts/build-release.ps1` 的 portable ZIP 步骤添加所有 4 个图标文件，验证 portable ZIP 包含图标
- [x] 16.4 更新 `scripts/build-release.ps1` 中生成 `start.bat` 的模板代码，使用 `start` 命令异步启动
- [x] 16.5 更新 Inno Setup 安装程序的端口检查提示文本，说明服务启动时会自动探测可用端口
- [x] 16.6 在 Inno Setup `[Registry]` 段注册 AUMID（`HKCU\Software\Classes\AppUserModelId\com.repoharbor.RepoHarbor`），确保 Windows Toast 通知正常显示

## 17. 集成验证

- [x] 17.1 验证完整流程：Release 构建 → 无 CMD 窗口 → 托盘显示 → 端口冲突自动递增 → 暂停/恢复 → 端口设置 → 退出程序，全部功能正常
- [x] 17.2 验证 `cargo test` 全部通过，新增单元测试覆盖端口探测、状态图标映射、u16 边界
- [x] 17.3 验证 `cargo test --release` 在 Release 模式下通过（CI 中新增步骤）
- [x] 17.4 验证 `cargo clippy -- -D warnings` 无警告
- [x] 17.5 验证 `cargo build --no-default-features --features headless` 编译成功（headless 模式不受影响）
