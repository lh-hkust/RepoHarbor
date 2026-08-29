---
archived-with: 2026-08-29-background-daemon-tray
status: final
---
# Background Daemon + System Tray Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform RepoHarbor from a foreground console app to a background daemon with a Windows system tray icon for service control.

**Architecture:** Dedicated OS thread for tray icon (Win32 message loop) + tokio runtime for HTTP server and task management. Bidirectional communication via `tokio::sync::mpsc` channels. Graceful shutdown via `AtomicBool` flag and `axum::serve().with_graceful_shutdown()`.

**Tech Stack:** Rust, tokio, axum, tray-icon v0.24, webbrowser v1, image v0.25 (ICO decoding), windows-sys v0.61 (Win32 message loop)

**Base ref:** `77f67d8f4614ecb84a370ce0c179abbb04a0cb42`

## Global Constraints

- Target platform: Windows 10/11 x64
- Rust toolchain: rustc 1.87.0 (workspace constraint — image v0.25.10 is incompatible, use v0.25.9)
- All new deps go in `crates/server/Cargo.toml` (not workspace-level)
- Icon files live in `scripts/installer/` and are installed to `{app}` directory
- The existing `repoharbor.ico` file must not be modified
- All existing 174 tests must continue to pass
- UI text in Chinese (zh-CN)
- No comments in code unless explicitly requested

---

### Task 1: Add Dependencies

**Files:**
- Modify: `crates/server/Cargo.toml`

**Interfaces:**
- Produces: `tray-icon`, `webbrowser`, `image`, `windows-sys` crates available for import

- [ ] **Step 1: Add dependencies to Cargo.toml**

In `crates/server/Cargo.toml`, after the `tokio-stream = "0.1"` line in `[dependencies]`, add:

```toml
tray-icon = { version = "0.24", features = ["common-controls-v6"] }
webbrowser = "1"
image = { version = "0.25", default-features = false, features = ["ico", "png", "bmp"] }
windows-sys = { version = "0.61", features = ["Win32_UI_WindowsAndMessaging", "Win32_Foundation"] }
```

- [ ] **Step 2: Verify dependencies resolve**

Run: `cargo check -p repoharbor-server`
Expected: PASS (compiles with no errors)

- [ ] **Step 3: Commit**

```bash
git add crates/server/Cargo.toml Cargo.lock
git commit -m "deps: add tray-icon, webbrowser, image, windows-sys for background daemon"
```

---

### Task 2: Create Tray Module Types and Icon Helper (TDD)

**Files:**
- Create: `crates/server/src/tray.rs`
- Modify: `crates/server/src/lib.rs:1-4`

**Interfaces:**
- Produces: `TrayCommand` enum, `TrayAction` enum, `ServiceStatus` enum, `status_to_icon_path()` function, `load_icon()` function, `shutdown_signal()` function

- [ ] **Step 1: Write the failing tests**

Create `crates/server/src/tray.rs` with test module:

```rust
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub enum TrayCommand {
    UpdateStatus(ServiceStatus),
    Shutdown,
}

#[derive(Debug)]
pub enum TrayAction {
    OpenBrowser,
    Restart,
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceStatus {
    Idle,
    Syncing,
    Error,
}

pub fn status_to_icon_path(status: ServiceStatus, icon_dir: &Path) -> PathBuf {
    let filename = match status {
        ServiceStatus::Idle => "repoharbor.ico",
        ServiceStatus::Syncing => "repoharbor-syncing.ico",
        ServiceStatus::Error => "repoharbor-error.ico",
    };
    icon_dir.join(filename)
}

pub fn load_icon(path: &Path) -> Result<tray_icon::Icon, Box<dyn std::error::Error>> {
    let img = image::open(path)?;
    let rgba = img.to_rgba8();
    let (width, height) = (rgba.width(), rgba.height());
    let icon = tray_icon::Icon::from_rgba(rgba.into_raw(), width, height)?;
    Ok(icon)
}

pub async fn shutdown_signal(flag: std::sync::Arc<std::sync::atomic::AtomicBool>) {
    use std::sync::atomic::Ordering;
    loop {
        if flag.load(Ordering::SeqCst) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    #[test]
    fn test_status_to_icon_path_idle() {
        let dir = PathBuf::from("C:\\app");
        let path = status_to_icon_path(ServiceStatus::Idle, &dir);
        assert_eq!(path, PathBuf::from("C:\\app\\repoharbor.ico"));
    }

    #[test]
    fn test_status_to_icon_path_syncing() {
        let dir = PathBuf::from("C:\\app");
        let path = status_to_icon_path(ServiceStatus::Syncing, &dir);
        assert_eq!(path, PathBuf::from("C:\\app\\repoharbor-syncing.ico"));
    }

    #[test]
    fn test_status_to_icon_path_error() {
        let dir = PathBuf::from("C:\\app");
        let path = status_to_icon_path(ServiceStatus::Error, &dir);
        assert_eq!(path, PathBuf::from("C:\\app\\repoharbor-error.ico"));
    }

    #[tokio::test]
    async fn test_shutdown_signal_resolves_when_flag_set() {
        let flag = Arc::new(AtomicBool::new(false));
        let flag_clone = flag.clone();

        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            flag_clone.store(true, Ordering::SeqCst);
        });

        let result = tokio::time::timeout(
            Duration::from_secs(2),
            shutdown_signal(flag),
        ).await;

        assert!(result.is_ok());
    }
}
```

- [ ] **Step 2: Register module in lib.rs**

Replace `crates/server/src/lib.rs` content:

```rust
pub mod state;
pub mod routes;
pub mod embed;
pub mod scheduler_loop;
pub mod tray;
```

- [ ] **Step 3: Run tests to verify they pass**

Run: `cargo test -p repoharbor-server tray::tests`
Expected: PASS (4 tests)

- [ ] **Step 4: Commit**

```bash
git add crates/server/src/tray.rs crates/server/src/lib.rs
git commit -m "feat: add tray module with types, icon helper, and shutdown signal"
```

---

### Task 3: Implement Tray Icon Thread

**Files:**
- Modify: `crates/server/src/tray.rs`

**Interfaces:**
- Consumes: `TrayCommand`, `TrayAction`, `ServiceStatus`, `load_icon()` from Task 2
- Produces: `spawn_tray_thread()` function returning `(Sender<TrayCommand>, Receiver<TrayAction>)`

- [ ] **Step 1: Add spawn_tray_thread function**

Add the following to `crates/server/src/tray.rs`, below the `shutdown_signal` function and above the `#[cfg(test)]` block:

```rust
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;
use tray_icon::menu::{Menu, MenuEvent, MenuItem};
use tray_icon::{TrayIconBuilder};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

#[cfg(target_os = "windows")]
pub fn spawn_tray_thread(
    icon_dir: &Path,
) -> Result<(mpsc::Sender<TrayCommand>, mpsc::Receiver<TrayAction>), Box<dyn std::error::Error>> {
    let (cmd_tx, mut cmd_rx) = mpsc::channel::<TrayCommand>(8);
    let (action_tx, action_rx) = mpsc::channel::<TrayAction>(8);

    let idle_icon = load_icon(&icon_dir.join("repoharbor.ico"))?;
    let icon_dir = icon_dir.to_path_buf();

    std::thread::spawn(move || {
        let menu = Menu::new();
        let open_item = MenuItem::new("打开 RepoHarbor", true, None);
        let restart_item = MenuItem::new("重启服务", true, None);
        let stop_item = MenuItem::new("停止服务", true, None);
        let _ = menu.append(&open_item);
        let _ = menu.append(&restart_item);
        let _ = menu.append(&stop_item);

        let open_id = open_item.id().clone();
        let restart_id = restart_item.id().clone();
        let stop_id = stop_item.id().clone();

        let tray = match TrayIconBuilder::new()
            .with_menu(Box::new(menu))
            .with_tooltip("RepoHarbor")
            .with_icon(idle_icon)
            .build()
        {
            Ok(t) => t,
            Err(e) => {
                tracing::error!("Failed to create tray icon: {}", e);
                return;
            }
        };

        let mut msg: MSG = unsafe { std::mem::zeroed() };
        let event_receiver = MenuEvent::receiver();

        loop {
            while unsafe { PeekMessageW(&mut msg, 0, 0, 0, PM_REMOVE) } != 0 {
                unsafe {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }

            if let Ok(event) = event_receiver.try_recv() {
                if event.id == open_id {
                    let _ = action_tx.blocking_send(TrayAction::OpenBrowser);
                } else if event.id == restart_id {
                    let _ = action_tx.blocking_send(TrayAction::Restart);
                } else if event.id == stop_id {
                    let _ = action_tx.blocking_send(TrayAction::Stop);
                }
            }

            if let Ok(cmd) = cmd_rx.try_recv() {
                match cmd {
                    TrayCommand::UpdateStatus(status) => {
                        let icon_path = status_to_icon_path(status, &icon_dir);
                        if let Ok(icon) = load_icon(&icon_path) {
                            let _ = tray.set_icon(Some(icon));
                        }
                    }
                    TrayCommand::Shutdown => break,
                }
            }

            std::thread::sleep(Duration::from_millis(10));
        }
    });

    Ok((cmd_tx, action_rx))
}

#[cfg(not(target_os = "windows"))]
pub fn spawn_tray_thread(
    _icon_dir: &Path,
) -> Result<(mpsc::Sender<TrayCommand>, mpsc::Receiver<TrayAction>), Box<dyn std::error::Error>> {
    let (cmd_tx, _) = mpsc::channel::<TrayCommand>(1);
    let (_, action_rx) = mpsc::channel::<TrayAction>(1);
    Ok((cmd_tx, action_rx))
}
```

- [ ] **Step 2: Verify compilation**

Run: `cargo check -p repoharbor-server`
Expected: PASS (no errors)

- [ ] **Step 3: Run all tests to verify no regressions**

Run: `cargo test -p repoharbor-server`
Expected: All existing tests pass

- [ ] **Step 4: Commit**

```bash
git add crates/server/src/tray.rs
git commit -m "feat: implement tray icon thread with Win32 message loop"
```

---

### Task 4: Modify main.rs for Full Integration

**Files:**
- Modify: `crates/server/src/main.rs` (currently 37 lines, full rewrite)

**Interfaces:**
- Consumes: `spawn_tray_thread()`, `TrayCommand`, `TrayAction`, `ServiceStatus`, `shutdown_signal()` from Task 2-3
- Produces: Modified `main()` with tray, graceful shutdown, and task wait

- [ ] **Step 1: Rewrite main.rs**

Replace the entire content of `crates/server/src/main.rs`:

```rust
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use repoharbor_server::tray::{self, TrayAction, TrayCommand};
use repoharbor_server::{state::AppState, routes};
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env()
            .add_directive("repoharbor_server=debug".parse()?)
            .add_directive("tower_http=debug".parse()?))
        .init();

    let port: u16 = std::env::args().position(|a| a == "--port")
        .and_then(|i| std::env::args().nth(i + 1))
        .and_then(|s| s.parse().ok()).unwrap_or(8080);

    let state = Arc::new(AppState::new().await?);
    let shutdown_flag = Arc::new(AtomicBool::new(false));

    repoharbor_server::scheduler_loop::cleanup_orphaned_tasks(&state).await;

    let icon_dir = std::env::current_exe()?
        .parent()
        .ok_or("Cannot determine exe directory")?
        .to_path_buf();

    let (tray_cmd_tx, mut tray_action_rx) = match tray::spawn_tray_thread(&icon_dir) {
        Ok(result) => result,
        Err(e) => {
            tracing::warn!("Failed to spawn tray icon: {}. Running without tray.", e);
            let (cmd_tx, _) = tokio::sync::mpsc::channel::<TrayCommand>(1);
            let (_, action_rx) = tokio::sync::mpsc::channel::<TrayAction>(1);
            (cmd_tx, action_rx)
        }
    };

    let shutdown_clone = shutdown_flag.clone();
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
                    let _ = std::process::Command::new(
                        std::env::current_exe().unwrap()
                    ).spawn();
                }
            }
        }
    });

    let shutdown_clone2 = shutdown_flag.clone();
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        shutdown_clone2.store(true, Ordering::SeqCst);
    });

    let sched_state = state.clone();
    let sched_shutdown = shutdown_flag.clone();
    let sched_tray_tx = tray_cmd_tx.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        loop {
            interval.tick().await;
            if sched_shutdown.load(Ordering::SeqCst) {
                break;
            }
            repoharbor_server::scheduler_loop::scheduler_tick(&sched_state).await;
            let running = sched_state.task_manager.running_count().await;
            let status = if running > 0 {
                tray::ServiceStatus::Syncing
            } else {
                tray::ServiceStatus::Idle
            };
            let _ = sched_tray_tx.send(TrayCommand::UpdateStatus(status)).await;
        }
    });

    let app = routes::create_router(state.clone())
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http());
    let addr = format!("0.0.0.0:{}", port);
    tracing::info!("listening on {}", addr);
    let listener = tokio::net::TcpListener::bind(&addr).await?;

    axum::serve(listener, app)
        .with_graceful_shutdown(tray::shutdown_signal(shutdown_flag.clone()))
        .await?;

    let task_mgr = state.task_manager.clone();
    let _ = tokio::time::timeout(
        Duration::from_secs(30),
        async {
            while task_mgr.running_count().await > 0 {
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        },
    ).await;

    let _ = tray_cmd_tx.send(TrayCommand::Shutdown).await;
    tokio::time::sleep(Duration::from_millis(500)).await;

    Ok(())
}
```

- [ ] **Step 2: Verify compilation**

Run: `cargo check -p repoharbor-server`
Expected: PASS (no errors)

- [ ] **Step 3: Run all tests**

Run: `cargo test`
Expected: All 174+ tests pass

- [ ] **Step 4: Release build**

Run: `cargo build --release -p repoharbor-server`
Expected: PASS (produces `target/release/repoharbor-server.exe`)

- [ ] **Step 5: Commit**

```bash
git add crates/server/src/main.rs
git commit -m "feat: integrate tray icon, graceful shutdown, and task wait in main"
```

---

### Task 5: Modify start.bat

**Files:**
- Modify: `scripts/installer/start.bat` (currently 9 lines, full rewrite)

**Interfaces:**
- Produces: `start.bat` that launches server with no visible window

- [ ] **Step 1: Rewrite start.bat**

Replace the entire content of `scripts/installer/start.bat`:

```bat
@echo off
start /b powershell -WindowStyle Hidden -Command "repoharbor-server.exe --port 8080"
```

- [ ] **Step 2: Commit**

```bash
git add scripts/installer/start.bat
git commit -m "feat: start.bat launches server in hidden window mode"
```

---

### Task 6: Create Status Icon Files

**Files:**
- Create: `scripts/installer/repoharbor-syncing.ico`
- Create: `scripts/installer/repoharbor-error.ico`

**Interfaces:**
- Produces: Two new ICO files for tray status icons (yellow = syncing, red = error)

- [ ] **Step 1: Generate repoharbor-syncing.ico (yellow background, white "R")**

Run this Python script:

```python
from PIL import Image, ImageDraw, ImageFont
import struct

def create_icon(bg_color, filename):
    sizes = [256, 128, 64, 48, 32, 16]
    images = []
    for size in sizes:
        img = Image.new('RGBA', (size, size), bg_color + (255,))
        draw = ImageDraw.Draw(img)
        try:
            font = ImageFont.truetype("arialbd.ttf", int(size * 0.6))
        except:
            font = ImageFont.load_default()
        text = "R"
        bbox = draw.textbbox((0, 0), text, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        x = (size - tw) // 2 - bbox[0]
        y = (size - th) // 2 - bbox[1]
        draw.text((x, y), text, fill=(255, 255, 255, 255), font=font)
        images.append(img)
    images[0].save(filename, format='ICO', sizes=[(s, s) for s in sizes])

create_icon((204, 153, 0), "scripts/installer/repoharbor-syncing.ico")
create_icon((204, 0, 0), "scripts/installer/repoharbor-error.ico")
```

Run: `python -c "exec(open('scripts/gen_icons.py').read())"` (or inline)
Expected: Two ICO files created in `scripts/installer/`

- [ ] **Step 2: Verify files exist**

Run: `dir scripts\installer\*.ico`
Expected: Three ICO files: `repoharbor.ico`, `repoharbor-syncing.ico`, `repoharbor-error.ico`

- [ ] **Step 3: Commit**

```bash
git add scripts/installer/repoharbor-syncing.ico scripts/installer/repoharbor-error.ico
git commit -m "feat: add syncing and error status icons for tray"
```

---

### Task 7: Update ISS for Status Icons

**Files:**
- Modify: `scripts/installer/repoharbor.iss:37-41` (Files section)

**Interfaces:**
- Produces: ISS that includes all three ICO files in the installation

- [ ] **Step 1: Add status icons to [Files] section**

In `scripts/installer/repoharbor.iss`, after the line `Source: "repoharbor.ico"; DestDir: "{app}"; Flags: ignoreversion`, add:

```iss
Source: "repoharbor-syncing.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "repoharbor-error.ico"; DestDir: "{app}"; Flags: ignoreversion
```

- [ ] **Step 2: Verify ISS compiles (if Inno Setup is available)**

Run: `iscc scripts\installer\repoharbor.iss` (if available)
Expected: Setup.exe created successfully (or skip if ISCC not installed)

- [ ] **Step 3: Commit**

```bash
git add scripts/installer/repoharbor.iss
git commit -m "feat: include status icons in installer"
```

---

### Task 8: Final Build and Test

**Files:**
- No file changes (verification only)

- [ ] **Step 1: Full release build**

Run: `cargo build --release -p repoharbor-server`
Expected: PASS

- [ ] **Step 2: Run all tests**

Run: `cargo test`
Expected: All tests pass (174+ tests)

- [ ] **Step 3: Build installer (if Inno Setup available)**

Run: `iscc scripts\installer\repoharbor.iss`
Expected: `dist/repoharbor-v*-windows-x64-setup.exe` created

- [ ] **Step 4: Manual test — start service via start.bat**

1. Copy `repoharbor-server.exe`, `start.bat`, and all `.ico` files to a test directory
2. Double-click `start.bat`
3. Expected: No visible console window, tray icon appears in system tray
4. Open `http://localhost:8080` in browser — web UI loads

- [ ] **Step 5: Manual test — tray menu "打开 RepoHarbor"**

1. Right-click tray icon
2. Click "打开 RepoHarbor"
3. Expected: Default browser opens `http://localhost:8080`

- [ ] **Step 6: Manual test — tray menu "停止服务"**

1. Right-click tray icon
2. Click "停止服务"
3. Expected: Service exits within 30s, tray icon disappears

- [ ] **Step 7: Manual test — tray menu "重启服务"**

1. Start service via `start.bat`
2. Right-click tray icon
3. Click "重启服务"
4. Expected: Old process exits, new process starts, port available within 3s

- [ ] **Step 8: Manual test — Ctrl+C graceful shutdown**

1. Start `repoharbor-server.exe` directly (not via start.bat)
2. Press Ctrl+C in the console
3. Expected: Service shuts down gracefully, tray icon disappears

- [ ] **Step 9: Manual test — status icon change**

1. Start service
2. Trigger a sync task (via API or UI)
3. Expected: Tray icon changes to yellow (syncing) during task, back to green (idle) after

- [ ] **Step 10: Final commit (if any uncommitted changes)**

```bash
git add -A
git commit -m "test: verify background daemon and tray functionality"
```
