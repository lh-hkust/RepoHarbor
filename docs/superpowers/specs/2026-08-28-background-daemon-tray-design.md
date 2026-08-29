---
comet_change: background-daemon-tray
role: technical-design
canonical_spec: openspec
archived-with: 2026-08-29-background-daemon-tray
status: final
---

# Design Doc: Background Daemon + System Tray

## 1. Overview

RepoHarbor 服务从前台控制台模式迁移到后台守护进程模式，新增 Windows 系统托盘 UI 提供服务启停控制，并实现优雅关闭机制。

## 2. Architecture

### 2.1 Threading Model

```
┌──────────────────────────────────────────────────┐
│                repoharbor-server.exe             │
│                                                  │
│  ┌─────────────────────┐  ┌──────────────────┐  │
│  │   Tokio Runtime     │  │  Tray Thread     │  │
│  │   (main thread)     │  │  (OS thread)     │  │
│  │                     │  │                  │  │
│  │  • axum HTTP server │  │  • tray-icon     │  │
│  │  • scheduler tick   │  │  • Win32 msg loop│  │
│  │  • task manager     │  │  • menu callbacks│  │
│  │  • AppState         │  │  • icon state    │  │
│  │                     │  │                  │  │
│  │  shutdown_flag:     │  │                  │  │
│  │  Arc<AtomicBool>    │  │                  │  │
│  └─────────┬──────────┘  └────────┬─────────┘  │
│            │                       │            │
│            │  tokio::sync::mpsc    │            │
│            │  ┌─────────────────┐  │            │
│            │  │ TrayCommand     │  │            │
│            │  │ (T→R: status,  │  │            │
│            │  │  shutdown)      │  │            │
│            │  ├─────────────────┤  │            │
│            │  │ TrayAction      │  │            │
│            │  │ (R→T: stop,     │  │            │
│            │  │  restart, open) │  │            │
│            │  └─────────────────┘  │            │
│            └───────────────────────┘            │
└──────────────────────────────────────────────────┘
```

- **Tokio runtime** (main thread): runs axum HTTP server, scheduler tick, task manager, and all async logic
- **Tray thread** (dedicated OS thread): runs `tray-icon` crate's Win32 message loop, handles tray icon events
- **Communication**: two `tokio::sync::mpsc` channels for bidirectional communication

### 2.2 Channel Protocol

**TrayCommand** (Tokio → Tray):
```rust
enum TrayCommand {
    UpdateStatus(ServiceStatus),  // idle | syncing | error
    Shutdown,                      // tell tray thread to exit
}
```

**TrayAction** (Tray → Tokio):
```rust
enum TrayAction {
    OpenBrowser,   // user clicked "打开 RepoHarbor"
    Restart,       // user clicked "重启服务"
    Stop,           // user clicked "停止服务"
}
```

## 3. Module Design

### 3.1 `crates/server/src/tray.rs`

```rust
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::sync::mpsc;

pub enum TrayCommand {
    UpdateStatus(ServiceStatus),
    Shutdown,
}

pub enum TrayAction {
    OpenBrowser,
    Restart,
    Stop,
}

pub enum ServiceStatus {
    Idle,
    Syncing,
    Error,
}

/// Spawn the tray icon thread.
/// Returns a sender for commands (tokio→tray) and receiver for actions (tray→tokio).
pub fn spawn_tray_thread(
    port: u16,
    icon_path: &str,
) -> (mpsc::Sender<TrayCommand>, mpsc::Receiver<TrayAction>) {
    let (cmd_tx, mut cmd_rx) = mpsc::channel::<TrayCommand>(8);
    let (action_tx, action_rx) = mpsc::channel::<TrayAction>(8);

    let icon_path = icon_path.to_string();
    std::thread::spawn(move || {
        // 1. Build tray menu
        let menu = TrayMenu::new()
            .add_item("打开 RepoHarbor", TrayAction::OpenBrowser)
            .add_item("重启服务", TrayAction::Restart)
            .add_item("停止服务", TrayAction::Stop);

        // 2. Create tray icon
        let mut tray = TrayIcon::new(icon_path)
            .with_tooltip("RepoHarbor")
            .with_menu(menu);

        // 3. Win32 message loop
        loop {
            // Process tray events (blocking with timeout)
            if let Some(event) = tray.recv_timeout(Duration::from_millis(100)) {
                if let Some(action) = event.as_action() {
                    let _ = action_tx.blocking_send(action);
                }
            }

            // Check for commands from tokio (non-blocking)
            if let Ok(cmd) = cmd_rx.try_recv() {
                match cmd {
                    TrayCommand::UpdateStatus(status) => {
                        let icon = match status {
                            ServiceStatus::Idle => "repoharbor.ico",
                            ServiceStatus::Syncing => "repoharbor-syncing.ico",
                            ServiceStatus::Error => "repoharbor-error.ico",
                        };
                        tray.set_icon(icon);
                    }
                    TrayCommand::Shutdown => break,
                }
            }
        }
        // Tray icon is removed when tray is dropped
    });

    (cmd_tx, action_rx)
}
```

### 3.2 `crates/server/src/main.rs` (modified)

```rust
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(...)
        .init();

    let port: u16 = /* ... CLI or settings ... */;
    let state = Arc::new(AppState::new().await?);
    let shutdown_flag = Arc::new(AtomicBool::new(false));

    // Orphan cleanup
    repoharbor_server::scheduler_loop::cleanup_orphaned_tasks(&state).await;

    // Spawn tray thread
    let (tray_cmd_tx, mut tray_action_rx) =
        repoharbor_server::tray::spawn_tray_thread(port, "repoharbor.ico");

    // Spawn tray action handler in tokio
    let shutdown_clone = shutdown_flag.clone();
    let state_clone = state.clone();
    tokio::spawn(async move {
        while let Some(action) = tray_action_rx.recv().await {
            match action {
                TrayAction::OpenBrowser => {
                    let url = format!("http://localhost:{}", port);
                    let _ = webbrowser::open(&url);
                }
                TrayAction::Stop => {
                    shutdown_clone.store(true, Ordering::SeqCst);
                }
                TrayAction::Restart => {
                    shutdown_clone.store(true, Ordering::SeqCst);
                    // Spawn new process before exit
                    let _ = std::process::Command::new(
                        std::env::current_exe().unwrap()
                    ).spawn();
                }
            }
        }
    });

    // Ctrl+C handler
    let shutdown_clone2 = shutdown_flag.clone();
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        shutdown_clone2.store(true, Ordering::SeqCst);
    });

    // Scheduler tick (existing, unchanged)
    let sched_state = state.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        loop {
            interval.tick().await;
            if shutdown_flag.load(Ordering::SeqCst) {
                break;
            }
            repoharbor_server::scheduler_loop::scheduler_tick(&sched_state).await;
            // Update tray status
            let status = if /* has running tasks */ {
                ServiceStatus::Syncing
            } else {
                ServiceStatus::Idle
            };
            let _ = tray_cmd_tx.send(TrayCommand::UpdateStatus(status)).await;
        }
    });

    // HTTP server with graceful shutdown
    let app = routes::create_router(state.clone())
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http());
    let addr = format!("0.0.0.0:{}", port);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!("listening on {}", addr);

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal(shutdown_flag.clone()))
        .await?;

    // Post-HTTP shutdown: wait for tasks (max 30s)
    let task_mgr = state.task_manager.clone();
    let _ = tokio::time::timeout(
        Duration::from_secs(30),
        task_mgr.wait_for_all_tasks(),
    ).await;

    // Notify tray to exit
    let _ = tray_cmd_tx.send(TrayCommand::Shutdown).await;
    // Give tray thread time to clean up
    tokio::time::sleep(Duration::from_millis(500)).await;

    Ok(())
}

async fn shutdown_signal(flag: Arc<AtomicBool>) {
    loop {
        if flag.load(Ordering::SeqCst) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}
```

### 3.3 `scripts/installer/start.bat` (modified)

```bat
@echo off
start /b powershell -WindowStyle Hidden -Command "repoharbor-server.exe --port 8080"
```

Changes from original:
- `start /b` + `-WindowStyle Hidden` → no visible window
- Removed `echo` messages (no console to display on)
- Removed `pause` (no console to pause on)

### 3.4 Status Icon Files

Three ICO files in `scripts/installer/`:
- `repoharbor.ico` — green background, white "R" (already exists)
- `repoharbor-syncing.ico` — yellow background, white "R"
- `repoharbor-error.ico` — red background, white "R"

All three added to ISS `[Files]` section.

## 4. Graceful Shutdown Flow

```
User clicks "停止服务" or Ctrl+C
         │
         ▼
shutdown_flag.store(true)
         │
         ▼
axum::serve graceful_shutdown resolves
  → stops accepting new connections
  → waits for in-flight requests
         │
         ▼
wait_for_all_tasks() (max 30s)
  → task_manager checks running tasks
  → if all complete within 30s: clean exit
  → if timeout: force exit
         │
         ▼
TrayCommand::Shutdown sent to tray thread
  → tray thread exits loop
  → tray icon removed
         │
         ▼
Process exits
         │
         ▼
Next startup: cleanup_orphaned_tasks()
  → marks interrupted tasks as `interrupted`
```

## 5. Restart Flow

```
User clicks "重启服务"
         │
         ▼
shutdown_flag.store(true)
std::process::Command::new(current_exe).spawn()
         │
         ▼
New process starts (binds to port)
  → if port still in use: retry 3 times with 1s delay
         │
         ▼
Old process exits (graceful shutdown)
  → port released
  → new process takes over
```

## 6. Testing Strategy

### 6.1 Unit Tests

| Test | Module | What it verifies |
|------|--------|-----------------|
| `test_tray_menu_structure` | tray.rs | 3 menu items created with correct labels |
| `test_shutdown_flag_set_on_stop` | tray.rs | `AtomicBool` set when `TrayAction::Stop` received |
| `test_status_icon_mapping` | tray.rs | Status → icon file mapping (idle/syncing/error) |
| `test_graceful_shutdown_signal` | main.rs | `shutdown_signal()` future resolves when flag set |
| `test_restart_spawns_new_process` | main.rs | `Command::new(current_exe)` spawns correctly |

### 6.2 Manual Tests

| Test | Steps | Expected |
|------|-------|----------|
| Close window | Start via start.bat, close window | Service still running, Web UI accessible |
| Open browser | Right-click tray → "打开 RepoHarbor" | Browser opens http://localhost:8080 |
| Stop service | Right-click tray → "停止服务" | Service exits, tray icon disappears |
| Restart | Right-click tray → "重启服务" | Service restarts, port available <3s |
| Autostart hidden | Reboot with autostart enabled | No visible window, service running |
| Status icon | Start sync task | Tray icon changes to yellow |

## 7. Dependencies

| Crate | Version | Purpose |
|-------|---------|---------|
| `tray-icon` | latest | System tray icon and menu |
| `webbrowser` | 0.8+ | Open default browser for "打开 RepoHarbor" |

No other new dependencies. `tokio::signal` and `std::process::Command` are already available.

## 8. Risks and Mitigations

| Risk | Mitigation |
|------|-----------|
| Tray icon not visible on some Windows versions | Use standard Win32 API via tray-icon crate, tested on Win10/11 |
| Port not released on restart | Retry bind 3 times with 1s delay |
| Tray thread blocks forever | `recv_timeout(100ms)` prevents blocking, checks shutdown command |
| Process killed via Task Manager | Next startup: `cleanup_orphaned_tasks` handles interrupted tasks |
| Status icon files missing at runtime | Fallback to base icon if variant not found |

