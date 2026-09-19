---
comet_change: background-silent-tray
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-19-background-silent-tray
status: final
---

# 技术设计文档：后台静默运行与系统托盘增强

## 1. Serve Loop 架构

### 1.1 方案：轮询优雅关闭循环

保留现有的 `axum::serve(listener, app).with_graceful_shutdown(...)` 模式。优雅关闭 future 每 100ms 轮询 `is_paused` 和 `shutdown_flag`（与 `tray.rs:41-49` 中现有的 `shutdown_signal` 函数相同的轮询频率）。

```rust
// main.rs — 重构后的 serve loop
let is_paused = Arc::new(AtomicBool::new(false));
let actual_port = Arc::new(AtomicU16::new(0));

loop {
    // 如果已暂停则跳过 bind+serve（例如启动期间暂停）
    if is_paused.load(SeqCst) && !shutdown_flag.load(SeqCst) {
        wait_for_resume(&is_paused, &shutdown_flag).await;
        if shutdown_flag.load(SeqCst) {
            break;
        }
        continue; // 恢复：继续执行 bind+serve
    }

    let (listener, port) = match bind_available_port(configured_port) {
        Some(result) => result,
        None => {
            // 显示错误图标，保持托盘存活，等待用户退出
            let _ = tray_cmd_tx.send(TrayCommand::UpdateStatus(ServiceStatus::Error)).await;
            let _ = tray_cmd_tx.send(TrayCommand::UpdateTooltip(
                "RepoHarbor — 错误: 无可用端口".to_string()
            )).await;
            wait_for_quit(&shutdown_flag).await;
            break;
        }
    };
    actual_port.store(port, SeqCst);

    let app = routes::create_router(state.clone());
    let pause_flag = is_paused.clone();
    let shutdown = shutdown_flag.clone();

    let serve_fut = axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            loop {
                if shutdown.load(SeqCst) || pause_flag.load(SeqCst) {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        });

    // serve 运行直到 graceful shutdown 触发（is_paused 或 shutdown_flag 被设置）
    // axum/hyper 内部会排空连接，SSE 长连接在 graceful shutdown 后被关闭
    let _ = serve_fut.await;

    // 清理：仅在退出时等待运行中任务（暂停时不等待）
    let wait_for_tasks = shutdown_flag.load(SeqCst);
    cleanup_tasks(&state, wait_for_tasks).await;

    if shutdown_flag.load(SeqCst) {
        break;
    }

    // 已暂停 — 等待恢复
    if is_paused.load(SeqCst) {
        wait_for_resume(&is_paused, &shutdown_flag).await;
        if shutdown_flag.load(SeqCst) {
            break;
        }
    }
}

// 最终清理
#[cfg(not(feature = "headless"))]
let _ = tray_cmd_tx.send(TrayCommand::Shutdown).await;
tokio::time::sleep(Duration::from_millis(500)).await;
```

### 1.2 状态标志

| 标志 | 类型 | 位置 | 用途 |
|------|------|----------|---------|
| `shutdown_flag` | `Arc<AtomicBool>` | `AppState`（现有） | 现有关闭信号 — 由 ctrl_c、SIGTERM、托盘 Stop 设置 |
| `is_paused` | `Arc<AtomicBool>` | `AppState`（新增） | 服务暂停时为 true — 调度器/snapshot/stats_cache 跳过工作 |
| `actual_port` | `Arc<AtomicU16>` | `main.rs`（新增） | 存储实际绑定端口 — 供托盘 tooltip 和浏览器打开使用 |

所有操作使用 `Ordering::SeqCst`（与现有代码库一致）。

### 1.3 暂停序列（详细）

```
TrayAction::Pause（或 POST /api/server/pause）          ← [handler 侧]
  │
  ├─ 1. 幂等检查：如果 is_paused 已为 true → 返回          [handler]
  ├─ 2. 检查 shutdown_flag：如果为 true → 返回              [handler]
  ├─ 3. 发送 TrayCommand::UpdateStatus(Pausing)             [handler → tray]
  ├─ 4. 通过 EventBroadcaster 广播 broadcast_service_pausing()  [handler]
  ├─ 5. select! { sleep(2s) | wait_for_quit() → 中止 }      [handler]
  ├─ 6. is_paused.store(true, SeqCst)                       [handler]
  ├─ 7. select! { timeout(30s, wait_tasks) | wait_for_quit() → 中止 }  [handler]
  │     ───────────── handler 完成，serve loop 接管 ─────────────
  ├─ 8. 优雅关闭触发（轮询检测到 is_paused=true）           [serve loop]
  │     axum 停止接受新连接
  ├─ 9. serve_fut 完成 — SSE 连接被关闭                     [serve loop]
  ├─ 10. cleanup_tasks(wait_for_running=false)              [serve loop]
  ├─ 11. 发送 TrayCommand::UpdateStatus(Paused)              [serve loop → tray]
  └─ 12. 进入暂停等待循环（等待 is_paused=false 或 shutdown_flag=true）  [serve loop]
```

### 1.4 恢复序列

```
TrayAction::Resume（或 POST /api/server/resume）
  │
  ├─ 1. 幂等检查：如果 !is_paused → 返回
  ├─ 2. 检查 shutdown_flag：如果为 true → 返回（退出优先级最高）
  ├─ 3. 发送 TrayCommand::UpdateStatus(Resuming)
  ├─ 4. is_paused.store(false, SeqCst)
  └─ 5. Serve loop 检测到 is_paused=false → 继续执行 bind_available_port()
        → axum::serve → 调度器恢复 → TrayCommand::UpdateStatus(Idle/Syncing)
```

### 1.5 cleanup_tasks 函数

```rust
async fn cleanup_tasks(state: &AppState, wait_for_running: bool) {
    if wait_for_running {
        let task_mgr = state.task_manager.clone();
        let _ = tokio::time::timeout(Duration::from_secs(30), async {
            while task_mgr.running_count().await > 0 {
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        }).await;
    }
    // 暂停时不等待任务 — 运行中任务在后台继续
}
```

## 2. 信号处理

### 2.1 ctrl_c 处理器（增强）

现有的 ctrl_c 处理器（`main.rs:99-102`）仅设置 `shutdown_flag`。serve loop 的 graceful shutdown future 和暂停等待循环均轮询 `shutdown_flag`，因此 ctrl_c 设置 `shutdown_flag` 即可触发退出：

```rust
let shutdown_clone = shutdown_flag.clone();
tokio::spawn(async move {
    let _ = tokio::signal::ctrl_c().await;
    shutdown_clone.store(true, Ordering::SeqCst);
});
```

### 2.2 Unix SIGTERM 处理器（新增）

Docker 发送 SIGTERM 而非 SIGINT。`tokio::signal::ctrl_c()` 仅捕获 SIGINT。添加 Unix 专用处理器：

```rust
#[cfg(all(unix, feature = "headless"))]
async fn wait_for_unix_signal(shutdown_flag: Arc<AtomicBool>) {
    use tokio::signal::unix::{signal, SignalKind};
    let mut term = signal(SignalKind::terminate()).expect("SIGTERM handler");
    let mut int = signal(SignalKind::interrupt()).expect("SIGINT handler");
    tokio::select! {
        _ = term.recv() => { tracing::info!("Received SIGTERM"); }
        _ = int.recv() => { tracing::info!("Received SIGINT"); }
    }
    shutdown_flag.store(true, Ordering::SeqCst);
}
```

### 2.3 Health 端点关闭感知（新增）

`GET /api/health` 目前在 DB 可达时始终返回 200。关闭期间应返回 503，让 Docker 负载均衡器停止路由流量：

```rust
pub async fn health(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    if state.shutdown_flag.load(Ordering::SeqCst) {
        return (StatusCode::SERVICE_UNAVAILABLE, "shutting down").into_response();
    }
    // 现有 DB 检查...
}
```

### 2.4 Docker stop_grace_period

更新 `docker-compose.yml` 设置 `stop_grace_period: 35s`，以适应 30 秒的任务排空窗口。

## 3. 托盘 UX

### 3.1 ServiceStatus 扩展

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceStatus {
    Idle,
    Syncing,
    Pausing,    // 新增 — 暂停过渡期间的中间状态
    Paused,     // 新增 — 稳定的暂停状态
    Resuming,   // 新增 — 恢复过渡期间的中间状态
    Error,
}
```

图标映射：
| 状态 | 图标文件 | Tooltip |
|------|----------|---------|
| Idle | repoharbor.ico | `RepoHarbor — 运行中 — localhost:{port}` |
| Syncing | repoharbor-syncing.ico | `RepoHarbor — 同步中 — localhost:{port}` |
| Pausing | repoharbor-syncing.ico | `RepoHarbor — 暂停中... — localhost:{port}` |
| Paused | repoharbor-paused.ico | `RepoHarbor — 已暂停 — localhost:{port}` |
| Resuming | repoharbor-syncing.ico | `RepoHarbor — 恢复中... — localhost:{port}` |
| Error | repoharbor-error.ico | `RepoHarbor — 错误: {message}` |

### 3.2 TrayCommand 扩展

```rust
pub enum TrayCommand {
    UpdateStatus(ServiceStatus),
    UpdateTooltip(String),     // 新增 — 动态 tooltip
    UpdatePort(u16),           // 新增 — 端口变更通知
    Shutdown,
}
```

### 3.3 TrayAction 扩展

```rust
pub enum TrayAction {
    OpenBrowser,
    OpenDesktop,
    Pause,
    Resume,
    Settings,
    Restart,
    Quit,          // 替换 Stop
}
```

### 3.4 菜单结构

```
┌─────────────────────────────────┐
│ 状态: 运行中 | 端口: 8427       │  ← 不可点击的状态行
├─────────────────────────────────┤
│ 打开 RepoHarbor                 │  ← 组1
├─────────────────────────────────┤
│ 打开桌面版 (disabled)           │  ← 组2 — 无桌面版时禁用
├─────────────────────────────────┤
│ 暂停服务 / 恢复服务             │  ← 组3 — 动态互斥显示
├─────────────────────────────────┤
│ 运行时参数设置                  │  ← 组4 — 暂停时禁用
├─────────────────────────────────┤
│ 重启服务                        │  ← 组5
│ 退出程序                        │
└─────────────────────────────────┘
```

### 3.5 单实例检查（新增）

使用 Windows named mutex 防止多个实例同时运行：

```rust
#[cfg(target_os = "windows")]
fn check_single_instance() -> bool {
    use windows_sys::Win32::System::Threading::CreateMutexW;
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};

    fn wide_str(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let name = wide_str("Global\\RepoHarbor-SingleInstance");
    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 1, name.as_ptr());
        if handle.is_null() {
            // CreateMutexW 失败（如内存不足）— 允许启动，不阻塞用户
            tracing::error!("CreateMutexW returned null, skipping single-instance check");
            return true;
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            return false; // 已有其他实例运行
        }
        // handle 故意泄漏 — 持有 mutex 直到进程退出
    }
    true
}
```

如果检测到已有实例运行：打开浏览器指向已有实例的 URL 并退出。

**Cargo.toml 依赖**：`crates/server/Cargo.toml` 需添加 Windows feature：
```toml
[target.'cfg(windows)'.dependencies]
windows-sys = { workspace = true, features = ["Win32_System_Threading", "Win32_Foundation"] }
```

### 3.6 WM_ENDSESSION 处理（新增）

在托盘消息循环中拦截 `WM_ENDSESSION` 触发优雅关闭：

```rust
// 在托盘事件循环中
while PeekMessageW(&mut msg, ...) != 0 {
    unsafe {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    if msg.message == WM_ENDSESSION {
        // 发信号关闭 — Windows 强制终止前有 5 秒窗口
        let _ = action_tx.try_send(TrayAction::Quit);
    }
}
```

### 3.7 首次启动向导 gating（新增）

根据 `wizard_completed` 控制浏览器自动打开行为：

```rust
let wizard_completed = state.settings.read().unwrap().wizard_completed;
if wizard_completed.is_none() {
    // 首次启动 — 自动打开浏览器到向导页
    let _ = webbrowser::open(&format!("http://localhost:{}/wizard", port));
} else {
    // 后续启动 — 不自动打开，让用户通过托盘访问
}
```

### 3.8 Toast 通知（新增）

首次启动时显示 Windows toast 通知，解决托盘溢出问题：

```rust
if wizard_completed.is_none() {
    // 显示 toast: "RepoHarbor 已启动并最小化到系统托盘"
    #[cfg(target_os = "windows")]
    {
        let _ = notify_rust::Notification::new()
            .summary("RepoHarbor")
            .body("RepoHarbor 已启动并最小化到系统托盘。点击任务栏右下角的 ^ 图标找到 RepoHarbor。")
            .show();
    }
}
```

在 `crates/server/Cargo.toml` 中添加 `notify-rust` 作为可选依赖。

**AUMID 说明**：Windows Toast 通知需要 Application User Model ID (AUMID)。`notify-rust` 在 Windows 上默认使用 `notify-rust` 自带的 AUMID，在非 Store 应用中可能不显示 Toast。生产环境应在安装时（Inno Setup）注册自定义 AUMID 并在代码中指定：

```rust
#[cfg(target_os = "windows")]
{
    notify_rust::Notification::new()
        .summary("RepoHarbor")
        .body("RepoHarbor 已启动并最小化到系统托盘。")
        .app_id("com.repoharbor.RepoHarbor")  // AUMID — 需在安装时注册
        .show();
}
```

如果 Toast 通知在测试中不显示，改用 `tray-icon` 的 balloon tip 作为 fallback。

## 4. 后端暂停/恢复支持

### 4.1 后端：broadcast_service_pausing

```rust
// event_broadcaster.rs
pub fn broadcast_service_pausing(&self) {
    let event = SystemEvent {
        event_type: "service_pausing".to_string(),
        data: json!({"message": "Service is pausing for maintenance"}),
        timestamp: chrono::Utc::now().to_rfc3339(),
    };
    let _ = self.sender.send(event);
}
```

### 4.2 暂停/恢复 API 端点（新增）

```rust
// routes/server.rs（新模块）
pub fn router() -> axum::Router<Arc<AppState>> {
    axum::Router::new()
        .route("/api/server/pause", post(pause))
        .route("/api/server/resume", post(resume))
}

async fn pause(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    if state.shutdown_flag.load(Ordering::SeqCst) {
        return (StatusCode::CONFLICT, "Server is shutting down").into_response();
    }
    if state.is_paused.load(Ordering::SeqCst) {
        return (StatusCode::OK, "Already paused").into_response();
    }
    state.event_broadcaster.broadcast_service_pausing();
    // Serve loop 将检测到 is_paused 并处理剩余流程
    state.is_paused.store(true, Ordering::SeqCst);
    (StatusCode::OK, "Pausing").into_response()
}

async fn resume(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    if state.shutdown_flag.load(Ordering::SeqCst) {
        return (StatusCode::CONFLICT, "Server is shutting down").into_response();
    }
    if !state.is_paused.load(Ordering::SeqCst) {
        return (StatusCode::OK, "Already running").into_response();
    }
    state.is_paused.store(false, Ordering::SeqCst);
    (StatusCode::OK, "Resuming").into_response()
}
```

**API 认证说明**：暂停/恢复 API 端点目前不包含认证机制。在生产部署中，应通过反向代理（如 Nginx）或 Docker 网络隔离限制访问。API 认证（如 token 鉴权）作为独立变更处理，不在本次范围内。

## 5. 调度器/Snapshot/StatsCache 暂停感知

### 5.1 调度器（scheduler_loop.rs）

从 `tokio::time::interval(60s)` 改为 `tokio::time::sleep(1s)` 循环 + 经过时间检查：

```rust
// main.rs — 调度器 spawn
tokio::spawn(async move {
    let mut last_tick = std::time::Instant::now();
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if sched_shutdown.load(Ordering::SeqCst) { break; }
        if sched_is_paused.load(Ordering::SeqCst) { continue; }
        if last_tick.elapsed() >= Duration::from_secs(60) {
            scheduler_tick(&sched_state).await;
            last_tick = std::time::Instant::now();
        }
    }
});
```

这确保暂停在 1 秒内被检测到。

### 5.2 Snapshot（snapshot.rs）

现有的 `wait_for_shutdown` 函数已经每 1 秒轮询。添加 `is_paused` 检查：

```rust
async fn wait_for_shutdown_or_pause(
    flag: &Arc<AtomicBool>,
    is_paused: &Arc<AtomicBool>,
) -> bool { // 返回 true 表示关闭，false 表示暂停
    loop {
        if flag.load(Ordering::SeqCst) { return true; }
        if is_paused.load(Ordering::SeqCst) { return false; }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}
```

在 `spawn_snapshot_task` 和 `spawn_stats_cache_task` 中，使用 `select!` 配合新函数。检测到暂停时任务返回（恢复时可重新 spawn）。

### 5.3 StatsCache（snapshot.rs）

与 Snapshot 相同的模式 — 在 `select!` 循环中添加 `is_paused` 检查。

## 6. 测试策略

### 6.1 单元测试

| 测试 | 文件 | 覆盖范围 |
|------|------|----------|
| `bind_available_port` 正常绑定 | `main.rs` | 首次尝试即端口可用 |
| `bind_available_port` 冲突递增 | `main.rs` | 端口被占 → 尝试下一个 |
| `bind_available_port` 接近 65535 边界 | `main.rs` | 无 u16 溢出 |
| `bind_available_port` 全部端口被占 | `main.rs` | 返回 None |
| `status_to_icon_path` Pausing | `tray.rs` | 正确图标路径 |
| `status_to_icon_path` Paused | `tray.rs` | 正确图标路径 |
| `status_to_icon_path` Resuming | `tray.rs` | 正确图标路径 |
| 状态转换：Running→Pausing→Paused | `main.rs` | 标志设置正确 |
| 状态转换：Paused→Resuming→Running | `main.rs` | 标志清除正确 |
| 双重暂停 = no-op | `main.rs` | 幂等 |
| 双重恢复 = no-op | `main.rs` | 幂等 |
| 退出时 Resume 被忽略 | `main.rs` | shutdown_flag 优先检查 |

### 6.2 集成测试

| 测试 | 描述 |
|------|------|
| SSE 广播 `service_pausing` | 验证 EventBroadcaster 发送事件 |
| Health 端点关闭时 503 | 验证 `shutdown_flag` 触发 503 |
| API 暂停/恢复端点 | 验证 `POST /api/server/pause` 设置 `is_paused` |
| API 幂等暂停 | 已暂停时 `POST /api/server/pause` 返回 `"Already paused"` |
| API 幂等恢复 | 已运行时 `POST /api/server/resume` 返回 `"Already running"` |
| API 暂停时退出冲突 | `shutdown_flag=true` 时 pause 返回 409 |
| API 恢复时退出冲突 | `shutdown_flag=true` 时 resume 返回 409 |
| `bind_available_port` 返回 listener + 端口 | 验证同一 socket（无 TOCTOU） |
| `bind_available_port` 全占用返回 None | 100 个端口均被占时返回 None |
| 暂停→恢复完整循环 | pause → wait → resume → serve 重新绑定 |
| 恢复时端口变更 | 暂停期间原端口被占 → 恢复时自动递增 |
| SIGTERM 在暂停状态触发退出 | `is_paused=true` 时 SIGTERM 设置 `shutdown_flag` 并退出 |
| 单实例检查 | 第二次启动检测到已有实例并退出 |

### 6.3 手动测试

| 测试 | 描述 |
|------|------|
| Release 构建无 CMD 窗口 | `cargo build --release` → 运行 → 无控制台 |
| 托盘菜单结构 | 6 项 + 状态行 + 分隔符 |
| 暂停 → 图标变 Pausing → Paused | 30 秒任务等待期间的视觉反馈 |
| 恢复 → 图标变 Resuming → Idle | 端口重新探测期间的视觉反馈 |
| 恢复时端口变更 → tooltip 更新 | Tooltip 显示新端口 |
| 恢复时所有端口被占用 | 显示错误图标，托盘保持存活 |
| 重启时 spawn 失败 | 显示错误图标，当前进程不退出 |
| 端口变更时浏览器重定向 | 前端扫描并重定向 |
| 单实例检查 | 第二次启动打开浏览器并退出 |
| WM_ENDSESSION → 优雅关闭 | 会话注销触发清理 |
| 首次启动浏览器自动打开 | 仅首次启动（wizard_completed=null） |
| 首次启动 Toast 通知 | Windows 通知出现 |

### 6.4 CI 新增步骤

| 步骤 | 命令 |
|------|------|
| Release 模式测试 | `cargo test --release` |
| Headless 编译 | `cargo build --no-default-features --features headless` |
| Clippy | `cargo clippy -- -D warnings` |
| 前端构建 | `cd frontend && npm run build` |

## 7. Spec Patch

以下场景已添加到 `specs/background-daemon/spec.md`：

1. **暂停状态下 SIGTERM 触发退出** — `is_paused=true` 时收到 ctrl_c/SIGTERM 设置 `shutdown_flag`，中断暂停等待，清理，退出
2. **暂停过渡期间 SIGTERM 中止** — 2 秒 SSE 等待或 30 秒任务等待期间收到 ctrl_c/SIGTERM 通过 `select!` 中止，转为退出
3. **退出过程中 Resume 被忽略** — `shutdown_flag=true` 时 `TrayAction::Resume` 被静默丢弃
4. **恢复时端口变更更新 tooltip** — 恢复时 `bind_available_port` 发现不同端口，`TrayCommand::UpdatePort` 更新 tooltip
5. **暂停期间数据库被锁定** — SQLite 连接在暂停期间保持打开，其他进程收到 `SQLITE_BUSY`
6. **Windows 会话注销** — `WM_ENDSESSION` 触发 `TrayAction::Quit`，进程终止，WAL 在下次启动时恢复
7. **恢复时所有端口被占用** — `bind_available_port` 返回 None 时显示错误图标，保持托盘存活
8. **重启时 spawn 失败** — spawn 新进程失败时显示错误图标，当前进程不退出
9. **API 幂等恢复** — 服务已运行时 `POST /api/server/resume` 返回 `"Already running"`

以下场景已在 `specs/runtime-settings/spec.md` 中修改：

7. **端口全占用修正** — 从"显示错误图标 2 秒后退出"改为"显示错误图标，保持托盘存活，不自动退出"

## 8. 风险与缓解措施

| 风险 | 可能性 | 影响 | 缓解措施 |
|------|--------|------|----------|
| `tray-icon` crate 不支持动态菜单文本 | 中 | 中 | 如果可用使用 `MenuItem::set_text()`；否则重建菜单 |
| `notify-rust` crate 增加构建复杂度 | 低 | 低 | 通过 `#[cfg(target_os = "windows")]` 门控 |
| Windows Toast 通知不显示（缺 AUMID） | 中 | 低 | 安装时注册 AUMID；fallback 使用 balloon tip |
| 崩溃后 named mutex 未释放 | 低 | 中 | OS 在进程退出时自动释放 mutex |
| `WM_ENDSESSION` 5 秒窗口不足以完成清理 | 中 | 低 | 接受默认行为 — WAL 恢复 + 下次启动时孤儿清理 |
| API 暂停/恢复与托盘同时使用 | 低 | 低 | 两者设置相同的 `is_paused` 标志 — 幂等 |
| API 端点无认证 | 中 | 中 | 通过反向代理或 Docker 网络隔离限制访问；认证作为独立变更 |
