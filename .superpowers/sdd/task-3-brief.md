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
