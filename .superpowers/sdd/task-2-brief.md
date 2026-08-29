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
