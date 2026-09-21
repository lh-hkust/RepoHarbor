## Context

RepoHarbor 服务端（`crates/server`）已有基础系统托盘实现（`tray.rs`）和端口优先级解析（`main.rs: resolve_port()`）。托盘使用 `tray-icon` crate（v0.24），Windows 事件循环通过 `PeekMessageW`/`DispatchMessageW` 处理。Feature flags 已有 `default`（含 tray）和 `headless`（无 tray）两种模式。

当前不足：
1. Release 构建仍显示 CMD 窗口（缺少 `#![windows_subsystem = "windows"]`）
2. 端口冲突时重试 3 次后直接失败退出，无自动递增
3. 托盘菜单仅 3 项，缺少暂停/恢复、参数设置、退出区分
4. 无暂停状态图标和暂停/恢复逻辑
5. main.rs 线性结构（`axum::serve().await`）无法支持暂停/恢复循环

## Goals / Non-Goals

**Goals:**
- Release 构建彻底无 CMD 窗口，panic 信息不丢失
- 端口冲突自动递增探测（消除 TOCTOU 竞态）
- 托盘菜单从 3 项扩展到 6 项（动态暂停/恢复），支持暂停/恢复
- 暂停/恢复有完整状态转换矩阵和异常处理
- 托盘 tooltip 和菜单动态显示实际运行端口

**Non-Goals:**
- 不引入 Tauri WebView（独立 change 处理）
- 不实现端口热重载 listener（使用重启生效）
- 不重命名 Feature Flags（保持 `default`/`headless`）
- 不实现跨平台托盘（保持 Windows-only，macOS/Linux 维持 stub）
- 不引入 Win32 原生对话框（使用浏览器设置页替代）

## Decisions

### Decision 1: `#![windows_subsystem = "windows"]` 条件编译 + panic hook

使用 `cfg_attr` 在 Release + Windows 条件下添加 `windows_subsystem = "windows"`：

```rust
#![cfg_attr(all(target_os = "windows", not(debug_assertions)), windows_subsystem = "windows")]
```

同时设置 panic hook 将 panic 信息写入日志文件：

```rust
std::panic::set_hook(Box::new(|panic_info| {
    tracing::error!("PANIC: {}", panic_info);
    // 写入 crash dump 文件
}));
```

**Rationale**: Debug 构建保留控制台用于查看 `tracing` 输出；Release 构建彻底隐藏窗口。panic hook 确保无控制台模式下崩溃信息不丢失。

### Decision 2: 端口探测消除 TOCTOU 竞态

使用 `std::net::TcpListener::bind` 探测成功后直接通过 `from_std` 转换为 tokio listener，不释放端口：

```rust
fn bind_available_port(start: u16) -> Option<(tokio::net::TcpListener, u16)> {
    (start..=65535).take(100).find_map(|p| {
        let socket = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::STREAM, None)?;
        socket.set_reuse_address(true)?;  // 缓解 TIME_WAIT，允许快速重绑定
        socket.set_nonblocking(true)?;
        socket.bind(("127.0.0.1", p).into())?;
        socket.listen(1024)?;
        let tokio_listener = tokio::net::TcpListener::from_std(socket.into())?;
        Some((tokio_listener, p))
    })
}
```

使用 `..=65535` 和 `take(100)` 避免 u16 溢出。探测和实际使用是同一个 socket，彻底消除竞态。`SO_REUSEADDR` 在初始绑定和恢复重绑定时均生效，缓解暂停→恢复循环中的 TIME_WAIT 端口占用问题。

**Cargo.toml 依赖**：`crates/server/Cargo.toml` 需添加 `socket2` 依赖。

### Decision 3: main.rs 重构为 serve loop 支持暂停/恢复

将 `main.rs` 的线性 `axum::serve().await` 结构重构为可重入的 serve loop：

```rust
let is_paused = Arc::new(AtomicBool::new(false));

// task cleanup 提取为独立函数，在暂停关闭和 shutdown 关闭两条路径上都调用
async fn cleanup_tasks(state: &AppState) { /* ... */ }

loop {
    let (listener, actual_port) = bind_available_port(configured_port)?;
    let app = routes::create_router(state.clone());
    let pause_flag = is_paused.clone();
    let shutdown = shutdown_flag.clone();

    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            loop {
                if pause_flag.load(Ordering::SeqCst) || shutdown.load(Ordering::SeqCst) {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await?;

    if shutdown_flag.load(Ordering::SeqCst) {
        cleanup_tasks(&state).await;
        break; // 真正退出
    }

    // 被暂停了，等待恢复信号
    while is_paused.load(Ordering::SeqCst) && !shutdown_flag.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    // 恢复时重新进入 loop，重新探测端口和绑定
}
```

**状态转换矩阵**:

| is_paused | shutdown_flag | 行为 |
|-----------|---------------|------|
| false | false | 正常运行 |
| true | false | 暂停（HTTP 停止，调度停止，托盘运行） |
| false | true | 正常退出（task cleanup 后退出） |
| true → false | false | 恢复（重新探测端口+绑定+重启调度） |
| true | true | 暂停下退出（跳过 HTTP 清理，仅 task cleanup） |
| true → restart | - | 暂停下重启（task cleanup + spawn 新进程） |

**过渡状态说明**：`Pausing` 和 `Resuming` 是瞬态状态，仅在 handler 中短暂存在（通过 `TrayCommand::UpdateStatus` 设置图标），不持久化为独立标志。`Pausing` 在步骤 3-10 期间显示（SSE 广播 → 端口关闭），`Resuming` 在步骤 3-5 期间显示（`is_paused=false` → 端口绑定完成）。这些过渡状态由 `ServiceStatus` 枚举表达，不映射到 `is_paused`/`shutdown_flag` 的独立组合。

### Decision 4: 暂停时 HTTP listener 关闭

暂停时 graceful shutdown future 检测到 `is_paused=true` 后返回，axum 停止接受新连接并排空现有连接（SSE 长连接在排空阶段被关闭）：

```rust
axum::serve(listener, app)
    .with_graceful_shutdown(async { /* wait for is_paused */ })
    .await
    .ok();
```

前端实现指数退避重连（1s, 2s, 4s, 8s, 上限 30s）。

### Decision 5: 恢复时重新探测端口

恢复时调用 `bind_available_port()` 重新探测（原端口可能已被占用）。该函数已使用 `socket2` 设置 `SO_REUSEADDR`，缓解 TIME_WAIT 端口占用问题。如探测到的端口与暂停前不同，更新托盘 tooltip 和菜单链接。

### Decision 6: 动态端口存储

将实际绑定端口存入 `Arc<AtomicU16>`，在闭包中读取动态值：

```rust
let actual_port = Arc::new(AtomicU16::new(port));
// 绑定成功后更新
actual_port.store(bound_port, Ordering::SeqCst);
// 闭包中读取
let url = format!("http://localhost:{}", actual_port.load(Ordering::SeqCst));
```

### Decision 7: TrayAction 枚举扩展

```rust
pub enum TrayAction {
    OpenBrowser,
    OpenDesktop,
    Pause,
    Resume,
    Settings,       // 打开浏览器设置页
    Restart,
    Quit,
}
```

### Decision 8: 托盘参数设置改为浏览器设置页

放弃 Win32 原生对话框方案。托盘"运行时参数设置"直接在默认浏览器打开 `http://localhost:{port}/settings`，复用已有的 MUI 设置页面。避免：
- Win32 对话框与 Web UI 体验割裂
- `windows-sys` 需要额外 `Win32_UI_Dialogs` feature
- 对话框创建失败的 fallback 问题
- 国际化和输入验证复杂度

### Decision 9: 调度器暂停快速响应

将调度器从 `tokio::time::interval` 改为 `tokio::time::sleep` 循环，暂停后最多 1 秒内生效：

```rust
loop {
    if is_paused.load(Ordering::SeqCst) || sched_shutdown.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_secs(1)).await;
        continue;
    }
    tokio::time::sleep(Duration::from_secs(60)).await;
    if sched_shutdown.load(Ordering::SeqCst) { break; }
    if is_paused.load(Ordering::SeqCst) { continue; }
    scheduler_tick(&sched_state).await;
}
```

### Decision 10: 所有 AtomicBool 使用 SeqCst 序

`is_paused` 和 `shutdown_flag` 的所有 load/store 操作均使用 `Ordering::SeqCst`，确保多核 CPU 上的跨线程可见性。

### Decision 11: 托盘 tooltip 动态更新

托盘 tooltip 动态显示：`"RepoHarbor — {状态} — localhost:{端口}"`。菜单顶部增加不可点击的状态信息行。端口自动递增后 tooltip 和菜单链接同步更新。

## Risks / Trade-offs

- **[暂停后 HTTP 端口释放延迟]** → 恢复时使用 `SO_REUSEADDR`（通过 `socket2`）+ 重新探测端口
- **[暂停时 SSE 连接断开]** → graceful shutdown 排空连接 + 前端指数退避重连
- **[Win32 对话框在 headless 模式不可用]** → 改用浏览器设置页，headless 模式下"参数设置"菜单项不显示
- **[端口自动探测范围限制]** → 最多 100 个端口或到 65535，极端情况下显示错误图标，保持托盘存活
- **[暂停图标资源]** → 需新增 `repoharbor-paused.ico` 图标文件
- **[start.bat 与 windows_subsystem 不兼容]** → 更新 start.bat 使用 `start` 命令异步启动
- **[Portable ZIP 缺少图标]** → 更新 build-release.ps1 打包图标文件
- **[Inno Setup 缺少 paused 图标]** → 更新 .iss 文件添加新图标
- **[CI 未测试 Release 构建]** → 在 build-release.yml 中添加 `cargo test --release` 步骤
- **[非 Windows stub 需更新]** → 新增 TrayAction 变体需同步更新 stub 实现
- **[Windows Toast 通知不显示（缺 AUMID）]** → 安装时注册 AUMID；fallback 使用 balloon tip
- **[API 端点无认证]** → 通过反向代理或 Docker 网络隔离限制访问；认证作为独立变更
- **[重启 spawn 失败]** → 显示错误图标，保持当前进程运行不退出

## Open Questions

- 暂停状态下是否应保持 Web UI 只读访问？（当前设计为完全停止 HTTP，可作为后续优化）
- 暂停超过 1 小时后是否应托盘闪烁提醒？（可选优化，不阻塞本次变更）
