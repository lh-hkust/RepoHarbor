---
change: background-silent-tray
design-doc: docs/superpowers/specs/2026-09-18-background-silent-tray-design.md
base-ref: dc40984a8c2db269d95daf979a162c3bebc59c5a
archived-with: 2026-09-19-background-silent-tray
---

# 后台静默运行与系统托盘增强 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 RepoHarbor 服务端从线性 `axum::serve` 架构重构为支持暂停/恢复的 serve loop，新增系统托盘增强（6 项菜单、动态 tooltip、状态图标）、单实例检查、首次启动向导 gating、Toast 通知、Unix SIGTERM 处理、Health 端点关闭感知。

**Architecture:** 保留 `axum::serve(listener, app).with_graceful_shutdown(...)` 模式，重构为可重入 loop。使用 `Arc<AtomicBool>` 状态标志（`is_paused`、`shutdown_flag`）控制流程。托盘通过 `mpsc::channel` 与主线程通信。API 端点复用同一标志。

**Tech Stack:** Rust (axum 0.7, tokio, sea-orm), tray-icon 0.24, windows-sys 0.61, socket2 (新增), notify-rust (新增), Inno Setup, PowerShell

## Global Constraints

- 所有 `AtomicBool` 的 load/store 使用 `Ordering::SeqCst`
- 端口默认 8427，最多探测 100 个端口
- Windows-only 代码用 `#[cfg(target_os = "windows")]` 门控
- Headless 模式用 `#[cfg(not(feature = "headless"))]` 门控
- 非 Windows stub 必须编译通过
- Commit message 格式: `<type>(<scope>): <subject>`，英文，小写开头
- 不提交 `.comet/`、`.env`、`*.db`、`target/`、`node_modules/`

## 文件结构

| 文件 | 职责 | 操作 |
|------|------|------|
| `crates/server/src/main.rs` | serve loop、端口探测、信号处理、启动流程 | 重构 |
| `crates/server/src/tray.rs` | TrayAction/TrayCommand/ServiceStatus 枚举、托盘 UI | 扩展 |
| `crates/server/src/state.rs` | AppState 结构体 | 修改（添加 is_paused） |
| `crates/server/src/event_broadcaster.rs` | SSE 事件广播 | 修改（添加 broadcast_service_pausing） |
| `crates/server/src/routes/mod.rs` | 路由注册 | 修改（添加 server 路由） |
| `crates/server/src/routes/server.rs` | API 暂停/恢复端点 | 新建 |
| `crates/server/src/routes/health.rs` | Health 端点 | 修改（添加 503） |
| `crates/server/src/scheduler_loop.rs` | 调度器 | 修改（暂停感知） |
| `crates/server/src/snapshot.rs` | Snapshot + StatsCache | 修改（暂停感知） |
| `crates/server/src/lib.rs` | 模块声明 | 修改（添加 server 模块） |
| `crates/server/Cargo.toml` | 依赖管理 | 修改（添加 socket2、notify-rust、Win32 features） |
| `scripts/installer/start.bat` | 启动脚本 | 修改 |
| `scripts/installer/repoharbor.iss` | Inno Setup | 修改 |
| `scripts/build-release.ps1` | 构建脚本 | 修改 |
| `docker-compose.yml` | Docker 配置 | 修改 |

---

## Phase 1: 基础设施（任务 1-4）

### Task 1: CMD 窗口隐藏与 panic hook

**Files:**
- Modify: `crates/server/src/main.rs:1-6`（顶部属性）
- Modify: `crates/server/src/main.rs:21-29`（main 函数开头）

- **Step 1: 添加 windows_subsystem 属性** [1.1]

在 `crates/server/src/main.rs` 第 1 行添加：
```rust
#![cfg_attr(all(target_os = "windows", not(debug_assertions)), windows_subsystem = "windows")]
```

- **Step 2: 添加 panic hook**

在 `main()` 函数开头（tracing 初始化之前）添加：
```rust
std::panic::set_hook(Box::new(|panic_info| {
    tracing::error!("PANIC: {}", panic_info);
}));
```

- **Step 3: 更新 start.bat**

将 `scripts/installer/start.bat` 修改为：
```batch
@echo off
cd /d "%~dp0"
echo.
echo  RepoHarbor is starting...
echo  Open http://localhost:8427 in your browser.
echo  Close this window will NOT stop the service.
echo  Use the tray icon to quit.
echo.
start "" repoharbor-server.exe
```

- **Step 4: 验证编译**

Run: `cargo build --release -p repoharbor-server`
Expected: 编译成功，运行时无 CMD 窗口（Release 模式）

- **Step 5: 验证 Debug 模式保留控制台**

Run: `cargo build -p repoharbor-server`
Expected: Debug 模式仍有控制台输出

- **Step 6: Commit**

```bash
git add crates/server/src/main.rs scripts/installer/start.bat
git commit -m "feat(core): hide cmd window in release build and add panic hook"
```

### Task 2: 端口自动递增探测

**Files:**
- Modify: `crates/server/src/main.rs`（替换现有端口绑定逻辑 lines 164-186）
- Modify: `crates/server/Cargo.toml`（添加 socket2 依赖）

**Interfaces:**
- Produces: `fn bind_available_port(start: u16) -> Option<(tokio::net::TcpListener, u16)>`

- **Step 1: 添加 socket2 依赖到 Cargo.toml**

在 `crates/server/Cargo.toml` 的 `[dependencies]` 段添加：
```toml
socket2 = "0.5"
```

- **Step 2: 实现 bind_available_port 函数**

在 `crates/server/src/main.rs` 中添加函数（在 `resolve_port` 之后）：
```rust
fn bind_available_port(start: u16) -> Option<(tokio::net::TcpListener, u16)> {
    (start..=65535).take(100).find_map(|p| {
        let socket = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::STREAM, None)?;
        socket.set_reuse_address(true)?;
        socket.set_nonblocking(true)?;
        socket.bind(("127.0.0.1", p).into())?;
        socket.listen(1024)?;
        let tokio_listener = tokio::net::TcpListener::from_std(socket.into())?;
        Some((tokio_listener, p))
    })
}
```

- **Step 3: 写单元测试**

在 `main.rs` 测试模块中添加：
```rust
#[test]
fn test_bind_available_port_success() {
    let result = bind_available_port(8427);
    assert!(result.is_some());
    let (_, port) = result.unwrap();
    assert!(port >= 8427);
}

#[test]
fn test_bind_available_port_all_occupied() {
    // 绑定一个端口使其占用，然后尝试从该端口开始
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    // 端口已被占用，应递增到下一个
    let result = bind_available_port(port);
    assert!(result.is_some());
    let (_, bound_port) = result.unwrap();
    assert_ne!(bound_port, port);
}
```

- **Step 4: 运行测试**

Run: `cargo test -p repoharbor-server test_bind_available_port -- --nocapture`
Expected: PASS

- **Step 5: 替换 main 中的端口绑定逻辑**

将 `main.rs` lines 164-186（现有 3 次重试逻辑）替换为：
```rust
let (listener, actual_port) = match bind_available_port(port) {
    Some(result) => result,
    None => {
        tracing::error!("No available port found starting from {}", port);
        // 显示错误图标，保持托盘存活
        #[cfg(not(feature = "headless"))]
        {
            let _ = tray_cmd_tx.send(TrayCommand::UpdateStatus(ServiceStatus::Error)).await;
        }
        // 等待用户通过托盘退出
        while !shutdown_flag.load(Ordering::SeqCst) {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        return;
    }
};
tracing::info!("Server listening on port {}", actual_port);
```

- **Step 6: 验证编译和测试**

Run: `cargo test -p repoharbor-server`
Expected: 全部测试通过

- **Step 7: Commit**

```bash
git add crates/server/src/main.rs crates/server/Cargo.toml
git commit -m "feat(core): implement port auto-increment with so_reuseaddr"
```

### Task 3: main.rs 重构为 serve loop

**Files:**
- Modify: `crates/server/src/main.rs`（重构 serve 部分 lines 188-222）

**Interfaces:**
- Consumes: `bind_available_port()` from Task 2
- Produces: serve loop 结构，支持暂停后重新绑定

- **Step 1: 添加 is_paused 和 actual_port 标志**

在 `main()` 中 `shutdown_flag` 之后添加：
```rust
let is_paused = Arc::new(AtomicBool::new(false));
let actual_port = Arc::new(AtomicU16::new(0));
```

- **Step 2: 提取 cleanup_tasks 函数**

在 `main.rs` 中添加：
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
}
```

- **Step 3: 重构为 serve loop**

将现有 `axum::serve(...)` 部分替换为（参考设计文档 §1.1）：
```rust
loop {
    if is_paused.load(Ordering::SeqCst) && !shutdown_flag.load(Ordering::SeqCst) {
        while is_paused.load(Ordering::SeqCst) && !shutdown_flag.load(Ordering::SeqCst) {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        if shutdown_flag.load(Ordering::SeqCst) { break; }
        continue;
    }

    let (listener, port) = match bind_available_port(port) {
        Some(result) => result,
        None => {
            #[cfg(not(feature = "headless"))]
            {
                let _ = tray_cmd_tx.send(TrayCommand::UpdateStatus(ServiceStatus::Error)).await;
            }
            while !shutdown_flag.load(Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            break;
        }
    };
    actual_port.store(port, Ordering::SeqCst);

    let app = routes::create_router(state.clone()).layer(cors.clone()).layer(TraceLayer::new_for_http());
    let pause_flag = is_paused.clone();
    let shutdown = shutdown_flag.clone();

    let serve_fut = axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            loop {
                if shutdown.load(Ordering::SeqCst) || pause_flag.load(Ordering::SeqCst) {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        });

    let _ = serve_fut.await;

    let wait_for_tasks = shutdown_flag.load(Ordering::SeqCst);
    cleanup_tasks(&state, wait_for_tasks).await;

    if shutdown_flag.load(Ordering::SeqCst) { break; }
}
```

- **Step 4: 更新 tray shutdown 命令**

在 loop 之后保留：
```rust
#[cfg(not(feature = "headless"))]
{
    let _ = tray_cmd_tx.send(TrayCommand::Shutdown).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
}
```

- **Step 5: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 6: 验证正常启动→退出流程**

Run: `cargo test -p repoharbor-server`
Expected: 全部测试通过

- **Step 7: Commit**

```bash
git add crates/server/src/main.rs
git commit -m "refactor(core): restructure main.rs into reentrant serve loop"
```

### Task 4: 状态标志与 AppState 修改

**Files:**
- Modify: `crates/server/src/state.rs:28-55`（AppState 结构体）
- Modify: `crates/server/src/state.rs:108-382`（AppState::new）

- **Step 1: 在 AppState 中添加 is_paused 字段**

在 `state.rs` 的 `AppState` 结构体中 `shutdown_flag` 之后添加：
```rust
pub is_paused: Arc<AtomicBool>,
```

- **Step 2: 在 AppState::new 中初始化 is_paused**

在 `AppState::new` 的两个代码路径中，`shutdown_flag` 初始化之后添加：
```rust
is_paused: Arc::new(AtomicBool::new(false)),
```

- **Step 3: 更新 main.rs 使用 state.is_paused**

将 `main.rs` 中的 `let is_paused = Arc::new(AtomicBool::new(false));` 改为从 state 获取：
```rust
let is_paused = state.is_paused.clone();
```

- **Step 4: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 5: Commit**

```bash
git add crates/server/src/state.rs crates/server/src/main.rs
git commit -m "feat(core): add is_paused flag to appstate"
```

---

## Phase 2: 托盘枚举扩展（任务 5）

### Task 5: TrayAction/TrayCommand/ServiceStatus 枚举扩展

**Files:**
- Modify: `crates/server/src/tray.rs:4-21`（枚举定义）
- Modify: `crates/server/src/tray.rs:23-30`（status_to_icon_path）
- Modify: `crates/server/src/tray.rs:139-147`（非 Windows stub）

- **Step 1: 扩展 ServiceStatus 枚举**

将 `tray.rs` ServiceStatus 改为：
```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceStatus {
    Idle,
    Syncing,
    Pausing,
    Paused,
    Resuming,
    Error,
}
```

- **Step 2: 扩展 status_to_icon_path**

```rust
pub fn status_to_icon_path(status: ServiceStatus, icon_dir: &str) -> String {
    match status {
        ServiceStatus::Idle => format!("{}/repoharbor.ico", icon_dir),
        ServiceStatus::Syncing | ServiceStatus::Pausing | ServiceStatus::Resuming => format!("{}/repoharbor-syncing.ico", icon_dir),
        ServiceStatus::Paused => format!("{}/repoharbor-paused.ico", icon_dir),
        ServiceStatus::Error => format!("{}/repoharbor-error.ico", icon_dir),
    }
}
```

- **Step 3: 扩展 TrayCommand 枚举**

```rust
pub enum TrayCommand {
    UpdateStatus(ServiceStatus),
    UpdateTooltip(String),
    UpdatePort(u16),
    Shutdown,
}
```

- **Step 4: 扩展 TrayAction 枚举**

```rust
pub enum TrayAction {
    OpenBrowser,
    OpenDesktop,
    Pause,
    Resume,
    Settings,
    Restart,
    Quit,
}
```

- **Step 5: 更新非 Windows stub**

确保 stub 实现中所有新枚举变体编译通过。stub `spawn_tray_thread` 返回 dummy channels。

- **Step 6: 写单元测试**

```rust
#[test]
fn test_status_to_icon_path_pausing() {
    let path = status_to_icon_path(ServiceStatus::Pausing, "/icons");
    assert_eq!(path, "/icons/repoharbor-syncing.ico");
}

#[test]
fn test_status_to_icon_path_paused() {
    let path = status_to_icon_path(ServiceStatus::Paused, "/icons");
    assert_eq!(path, "/icons/repoharbor-paused.ico");
}

#[test]
fn test_status_to_icon_path_resuming() {
    let path = status_to_icon_path(ServiceStatus::Resuming, "/icons");
    assert_eq!(path, "/icons/repoharbor-syncing.ico");
}
```

- **Step 7: 运行测试**

Run: `cargo test -p repoharbor-server test_status_to_icon_path`
Expected: PASS

- **Step 8: Commit**

```bash
git add crates/server/src/tray.rs
git commit -m "feat(ui): extend tray enums with pause/resume/status variants"
```

---

## Phase 3: 托盘菜单与 tooltip（任务 6）

### Task 6: 托盘菜单扩展与 tooltip

**Files:**
- Modify: `crates/server/src/tray.rs:62-137`（spawn_tray_thread 函数）

- **Step 1: 创建 6 项菜单（分隔符分组）**

在 `spawn_tray_thread` 中替换现有 3 项菜单为 6 项 + 状态行 + 分隔符。菜单项顺序：
1. 状态信息行（不可点击）
2. 分隔符 | "打开 RepoHarbor"
3. 分隔符 | "打开桌面版"（disabled）
4. 分隔符 | "暂停服务"/"恢复服务"（动态）
5. 分隔符 | "运行时参数设置"
6. 分隔符 | "重启服务" | "退出程序"

- **Step 2: 实现 tooltip 动态显示**

在托盘创建时设置初始 tooltip：`"RepoHarbor — 运行中 — localhost:{port}"`。收到 `TrayCommand::UpdateTooltip(text)` 时调用 `tray_icon.set_tooltip(Some(&text))`。

- **Step 3: 实现端口更新**

收到 `TrayCommand::UpdatePort(port)` 时更新菜单状态行和 tooltip 中的端口号。

- **Step 4: 实现暂停时禁用设置菜单**

收到 `TrayCommand::UpdateStatus(Pausing|Paused)` 时禁用"运行时参数设置"菜单项；收到 `UpdateStatus(Idle|Syncing)` 时启用。

- **Step 5: 替换 blocking_send 为 try_send**

在 `spawn_tray_thread` 中所有 `action_tx.blocking_send(...)` 替换为 `action_tx.try_send(...)`，channel 满时记录日志并忽略。

- **Step 6: 更新 main.rs 中的 tray action handler**

扩展 `main.rs` 中的 `tray_action_rx` match 块，添加所有新变体的处理分支：
```rust
match action {
    TrayAction::OpenBrowser => { /* 打开浏览器 */ }
    TrayAction::OpenDesktop => { /* TODO: 桌面版 */ }
    TrayAction::Pause => { /* 调用暂停逻辑 */ }
    TrayAction::Resume => { /* 调用恢复逻辑 */ }
    TrayAction::Settings => { /* 打开 /settings */ }
    TrayAction::Restart => { /* spawn 新进程 + 退出 */ }
    TrayAction::Quit => { /* 设置 shutdown_flag */ }
}
```

- **Step 7: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 8: Commit**

```bash
git add crates/server/src/tray.rs crates/server/src/main.rs
git commit -m "feat(ui): expand tray menu to 6 items with dynamic tooltip"
```

---

## Phase 4: 暂停/恢复逻辑（任务 7）

### Task 7: 暂停/恢复逻辑实现

**Files:**
- Modify: `crates/server/src/main.rs`（tray action handler 中 Pause/Resume 分支）
- Modify: `crates/server/src/event_broadcaster.rs`（添加 broadcast_service_pausing）

- **Step 1: 在 EventBroadcaster 中添加 broadcast_service_pausing**

在 `event_broadcaster.rs` 中添加：
```rust
pub fn broadcast_service_pausing(&self) {
    let event = SystemEvent {
        event_type: "service_pausing".to_string(),
        data: serde_json::json!({"message": "Service is pausing for maintenance"}),
        timestamp: chrono::Utc::now().to_rfc3339(),
    };
    let _ = self.sender.send(event);
}
```

- **Step 2: 实现暂停逻辑（handler 侧）**

在 `main.rs` 的 tray action handler 中实现 `TrayAction::Pause`：
```rust
TrayAction::Pause => {
    if state.is_paused.load(Ordering::SeqCst) { continue; }
    if shutdown_flag.load(Ordering::SeqCst) { continue; }
    let _ = tray_cmd_tx.send(TrayCommand::UpdateStatus(ServiceStatus::Pausing)).await;
    state.event_broadcaster.broadcast_service_pausing();
    tokio::select! {
        _ = tokio::time::sleep(Duration::from_secs(2)) => {}
        _ = wait_for_quit(&shutdown_flag) => { continue; }
    }
    state.is_paused.store(true, Ordering::SeqCst);
    // serve loop 检测到 is_paused 后关闭 listener
}
```

- **Step 3: 实现恢复逻辑（handler 侧）**

```rust
TrayAction::Resume => {
    if shutdown_flag.load(Ordering::SeqCst) { continue; }
    if !state.is_paused.load(Ordering::SeqCst) { continue; }
    let _ = tray_cmd_tx.send(TrayCommand::UpdateStatus(ServiceStatus::Resuming)).await;
    state.is_paused.store(false, Ordering::SeqCst);
    // serve loop 检测到 is_paused=false 后重新绑定
}
```

- **Step 4: 实现退出时 Resume 被忽略**

在 Resume 处理开头检查 `shutdown_flag`（已在 Step 3 中实现）。

- **Step 5: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 6: Commit**

```bash
git add crates/server/src/main.rs crates/server/src/event_broadcaster.rs
git commit -m "feat(core): implement pause/resume logic with sse broadcast"
```

---

## Phase 5: 暂停下异常处理（任务 8）

### Task 8: 暂停下异常处理

**Files:**
- Modify: `crates/server/src/main.rs`（Quit/Restart handler、serve loop 中暂停等待）

- **Step 1: 实现暂停状态下退出程序**

在 `TrayAction::Quit` handler 中：
```rust
TrayAction::Quit => {
    shutdown_flag.store(true, Ordering::SeqCst);
    // serve loop 中 cleanup_tasks(wait_for_running=true)
}
```

- **Step 2: 实现暂停状态下重启服务**

在 `TrayAction::Restart` handler 中：
```rust
TrayAction::Restart => {
    cleanup_tasks(&state, true).await;
    match std::process::Command::new(std::env::current_exe()?).spawn() {
        Ok(_child) => {
            shutdown_flag.store(true, Ordering::SeqCst);
        }
        Err(e) => {
            tracing::error!("Failed to spawn new process: {}", e);
            let _ = tray_cmd_tx.send(TrayCommand::UpdateStatus(ServiceStatus::Error)).await;
        }
    }
}
```

- **Step 3: 实现 SIGTERM 在暂停状态下触发退出**

在 serve loop 的暂停等待循环中，`shutdown_flag` 被设置时退出循环并执行 cleanup。

- **Step 4: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 5: Commit**

```bash
git add crates/server/src/main.rs
git commit -m "feat(core): handle pause-state exceptions and restart spawn failure"
```

---

## Phase 6: API 端点（任务 9）

### Task 9: API 暂停/恢复端点

**Files:**
- Create: `crates/server/src/routes/server.rs`
- Modify: `crates/server/src/routes/mod.rs:1-23`（添加 server 模块）
- Modify: `crates/server/src/routes/mod.rs:37-192`（注册路由）
- Modify: `crates/server/src/lib.rs`（如果需要）

- **Step 1: 创建 routes/server.rs**

```rust
use axum::{extract::State, http::StatusCode, response::IntoResponse};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use crate::state::AppState;

pub fn router() -> axum::Router<Arc<AppState>> {
    use axum::routing::post;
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

- **Step 2: 在 mod.rs 中注册 server 模块**

在 `routes/mod.rs` 的模块声明中添加：
```rust
pub mod server;
```

在 `create_router` 函数中添加：
```rust
.nest("/api/server", server::router())
```

- **Step 3: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 4: 写集成测试**

```rust
#[tokio::test]
async fn test_api_pause_resume() {
    // 测试 pause 设置 is_paused=true
    // 测试 resume 设置 is_paused=false
    // 测试幂等性
    // 测试 shutdown_flag 时返回 409
}
```

- **Step 5: Commit**

```bash
git add crates/server/src/routes/server.rs crates/server/src/routes/mod.rs
git commit -m "feat(api): add pause/resume endpoints with idempotency"
```

---

## Phase 7: 单实例检查（任务 10）

### Task 10: 单实例检查

**Files:**
- Modify: `crates/server/src/main.rs`（添加 check_single_instance 函数）
- Modify: `crates/server/Cargo.toml`（添加 Win32_System_Threading feature）

- **Step 1: 更新 Cargo.toml windows-sys features**

将 `crates/server/Cargo.toml` 中 `windows-sys` 的 features 改为：
```toml
windows-sys = { version = "0.61", features = ["Win32_Foundation", "Win32_UI_WindowsAndMessaging", "Win32_System_Threading"], optional = true }
```

- **Step 2: 实现 check_single_instance 函数**

在 `main.rs` 中添加：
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
            tracing::error!("CreateMutexW returned null, skipping single-instance check");
            return true;
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            return false;
        }
    }
    true
}

#[cfg(not(target_os = "windows"))]
fn check_single_instance() -> bool { true }
```

- **Step 3: 在 main() 中调用**

在 `main()` 中 `AppState::new` 之前调用：
```rust
if !check_single_instance() {
    let _ = webbrowser::open(&format!("http://localhost:{}", port));
    return Ok(());
}
```

- **Step 4: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 5: Commit**

```bash
git add crates/server/src/main.rs crates/server/Cargo.toml
git commit -m "feat(core): add windows named mutex single-instance check"
```

---

## Phase 8: 首次启动向导 + Toast（任务 11）

### Task 11: 首次启动向导 gating + Toast 通知

**Files:**
- Modify: `crates/server/src/main.rs`（启动后浏览器打开逻辑）
- Modify: `crates/server/Cargo.toml`（添加 notify-rust 依赖）

- **Step 1: 添加 notify-rust 依赖**

在 `crates/server/Cargo.toml` 中添加：
```toml
[target.'cfg(windows)'.dependencies]
notify-rust = "4"
```

- **Step 2: 实现首次启动向导 gating**

在 `main.rs` serve loop 中第一次成功绑定端口后添加：
```rust
let wizard_completed = state.settings.read().unwrap().wizard_completed.clone();
if wizard_completed.is_none() {
    let _ = webbrowser::open(&format!("http://localhost:{}/wizard", actual_port.load(Ordering::SeqCst)));
    #[cfg(target_os = "windows")]
    {
        let _ = notify_rust::Notification::new()
            .summary("RepoHarbor")
            .body("RepoHarbor 已启动并最小化到系统托盘。点击任务栏右下角的 ^ 图标找到 RepoHarbor。")
            .app_id("com.repoharbor.RepoHarbor")
            .show();
    }
}
```

- **Step 3: 移除现有的无条件浏览器打开逻辑**

删除 `main.rs` 中现有的 `#[cfg(not(feature = "headless"))] { let _ = webbrowser::open(...) }` 代码。

- **Step 4: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 5: Commit**

```bash
git add crates/server/src/main.rs crates/server/Cargo.toml
git commit -m "feat(core): add wizard gating and toast notification on first launch"
```

---

## Phase 9: Unix SIGTERM + Health + 调度器感知（任务 12-14）

### Task 12: Unix SIGTERM 信号处理

**Files:**
- Modify: `crates/server/src/main.rs`（添加 Unix 信号处理）
- Modify: `docker-compose.yml`（添加 stop_grace_period）

- **Step 1: 实现 wait_for_unix_signal 函数**

在 `main.rs` 中添加：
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

- **Step 2: 在 main() 中 spawn Unix 信号处理**

在 headless 模式下替换现有 ctrl_c 处理：
```rust
#[cfg(all(unix, feature = "headless"))]
{
    let shutdown_clone = shutdown_flag.clone();
    tokio::spawn(async move { wait_for_unix_signal(shutdown_clone).await; });
}
#[cfg(not(all(unix, feature = "headless")))]
{
    let shutdown_clone = shutdown_flag.clone();
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        shutdown_clone.store(true, Ordering::SeqCst);
    });
}
```

- **Step 3: 更新 docker-compose.yml**

添加 `stop_grace_period: 35s`：
```yaml
services:
  repoharbor:
    build: .
    ports:
      - "${REPOHARBOR_PORT:-8427}:8427"
    environment:
      - REPOHARBOR_DATA_DIR=${REPOHARBOR_DATA_DIR:-/data/repoharbor}
    volumes:
      - repoharbor-data:${REPOHARBOR_DATA_DIR:-/data/repoharbor}
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8427/api/health"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s
    stop_grace_period: 35s
    restart: unless-stopped
```

- **Step 4: Commit**

```bash
git add crates/server/src/main.rs docker-compose.yml
git commit -m "feat(core): add unix sigterm handler and docker grace period"
```

### Task 13: Health 端点关闭感知

**Files:**
- Modify: `crates/server/src/routes/health.rs:21-40`

- **Step 1: 在 health_check 中添加 shutdown_flag 检查**

在 `health.rs` 的 `health_check` 函数开头添加：
```rust
pub async fn health_check(State(state): State<Arc<AppState>>) -> Response {
    if state.shutdown_flag.load(Ordering::SeqCst) {
        return (StatusCode::SERVICE_UNAVAILABLE, "shutting down").into_response();
    }
    // 现有 DB 检查...
}
```

- **Step 2: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 3: Commit**

```bash
git add crates/server/src/routes/health.rs
git commit -m "feat(api): return 503 from health endpoint during shutdown"
```

### Task 14: 调度器/Snapshot/StatsCache 暂停感知

**Files:**
- Modify: `crates/server/src/main.rs`（调度器 spawn）
- Modify: `crates/server/src/snapshot.rs:167-222`（spawn_snapshot_task、wait_for_shutdown）
- Modify: `crates/server/src/snapshot.rs:347-367`（spawn_stats_cache_task）

- **Step 1: 重构调度器为 1 秒轮询**

在 `main.rs` 的调度器 spawn 中，从 `tokio::time::interval(60s)` 改为 `tokio::time::sleep(1s)` 循环 + 经过时间检查（参考设计文档 §5.1）。

- **Step 2: 在 snapshot 中添加 is_paused 检查**

修改 `wait_for_shutdown` 为 `wait_for_shutdown_or_pause`，添加 `is_paused` 参数。检测到暂停时任务返回。

- **Step 3: 在 stats_cache 中添加 is_paused 检查**

与 snapshot 相同的模式。

- **Step 4: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- **Step 5: Commit**

```bash
git add crates/server/src/main.rs crates/server/src/snapshot.rs
git commit -m "feat(core): add pause awareness to scheduler and background tasks"
```

---

## Phase 10: 托盘设置 + 图标 + 构建脚本（任务 15-16）

### Task 15: 托盘参数设置（浏览器设置页）

**Files:**
- Modify: `crates/server/src/main.rs`（Settings handler）

- **Step 1: 实现 Settings handler**

在 tray action handler 中：
```rust
TrayAction::Settings => {
    let port = actual_port.load(Ordering::SeqCst);
    let _ = webbrowser::open(&format!("http://localhost:{}/settings", port));
}
```

- **Step 2: 验证 headless 模式下菜单项不显示**

确保 `#[cfg(not(feature = "headless"))]` 控制。

- **Step 3: Commit**

```bash
git add crates/server/src/main.rs
git commit -m "feat(ui): open settings page in browser from tray menu"
```

### Task 16: 图标资源与构建脚本

**Files:**
- Create: `scripts/installer/repoharbor-paused.ico`（灰色调图标）
- Modify: `scripts/installer/repoharbor.iss`
- Modify: `scripts/build-release.ps1`

- **Step 1: 创建 repoharbor-paused.ico**

创建灰色调图标文件，放置在 `scripts/installer/` 目录。

- **Step 2: 更新 repoharbor.iss**

在 `[Files]` 段添加 `repoharbor-paused.ico`。在 `[Registry]` 段添加 AUMID 注册：
```pascal
Root: HKCU; Subkey: "Software\Classes\AppUserModelId\com.repoharbor.RepoHarbor"; ValueType: string; ValueName: "DisplayName"; ValueData: "RepoHarbor"; Flags: uninsdeletekey
```

- **Step 3: 更新 build-release.ps1**

在 portable ZIP 步骤添加 `repoharbor-paused.ico`。更新 `start.bat` 模板使用 `start` 命令。

- **Step 4: 更新 Inno Setup 端口检查提示文本**

说明服务启动时会自动探测可用端口。

- **Step 5: Commit**

```bash
git add scripts/installer/ scripts/build-release.ps1
git commit -m "build(installer): add paused icon and aumid registration"
```

---

## Phase 11: Windows 会话注销 + 集成验证（任务 8.7 + 17）

### Task 17: Windows 会话注销处理

**Files:**
- Modify: `crates/server/src/tray.rs`（消息循环中拦截 WM_ENDSESSION）

- **Step 1: 在消息循环中拦截 WM_ENDSESSION**

在 `spawn_tray_thread` 的 Win32 消息循环中添加：
```rust
if msg.message == WM_ENDSESSION {
    let _ = action_tx.try_send(TrayAction::Quit);
}
```

- **Step 2: Commit**

```bash
git add crates/server/src/tray.rs
git commit -m "feat(core): handle wm_endsession for windows session logout"
```

### Task 18: 集成验证

- **Step 1: 验证完整流程**

Run: `cargo build --release -p repoharbor-server`
验证：Release 构建 → 无 CMD 窗口 → 托盘显示 → 端口冲突自动递增 → 暂停/恢复 → 端口设置 → 退出程序

- **Step 2: 运行全部测试**

Run: `cargo test -p repoharbor-server`
Expected: 全部通过

- **Step 3: Release 模式测试**

Run: `cargo test --release -p repoharbor-server`
Expected: 全部通过

- **Step 4: Clippy 检查**

Run: `cargo clippy -- -D warnings`
Expected: 无警告

- **Step 5: Headless 编译验证**

Run: `cargo build --no-default-features --features headless -p repoharbor-server`
Expected: 编译成功

- **Step 6: 前端构建验证**

Run: `cd frontend && npm run build`
Expected: 构建成功

- **Step 7: Commit**

```bash
git add -A
git commit -m "test(core): verify full integration of background-silent-tray"
```
