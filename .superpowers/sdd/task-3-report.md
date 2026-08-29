# Task 3 Report: Implement Tray Icon Thread

## What Was Implemented

Added the `spawn_tray_thread()` function to `crates/server/src/tray.rs`, placed below `shutdown_signal` and above the `#[cfg(test)]` block. The function:

- **Windows path (`#[cfg(target_os = "windows")]`):** Spawns a dedicated OS thread that:
  - Creates a `Menu` with three `MenuItem`s (Open, Restart, Stop) using `tray_icon::menu::{Menu, MenuItem}`
  - Builds a `TrayIcon` via `TrayIconBuilder::new().with_menu().with_tooltip().with_icon().build()`
  - Runs a Win32 message loop using `PeekMessageW` / `TranslateMessage` / `DispatchMessageW`
  - Polls `MenuEvent::receiver()` (crossbeam channel) for menu click events
  - Polls tokio `mpsc::Receiver<TrayCommand>` for status updates and shutdown
  - Sends `TrayAction` variants back to the async runtime via `action_tx.blocking_send()`
  - Returns `(mpsc::Sender<TrayCommand>, mpsc::Receiver<TrayAction>)` to the caller

- **Non-Windows stub (`#[cfg(not(target_os = "windows"))]`):** Returns dummy channels with no tray functionality.

## API Adaptations

Two deviations from the brief's verbatim code:

1. **`PeekMessageW` HWND parameter:** The brief used `PeekMessageW(&mut msg, 0, 0, 0, PM_REMOVE)`. In `windows-sys 0.61`, `HWND` is defined as `*mut c_void`, not `isize`. Changed the second argument from `0` to `std::ptr::null_mut()` to satisfy the type system.

2. **Removed `use std::sync::Arc;`:** The brief included this import but it is not used anywhere in `spawn_tray_thread` (the `shutdown_signal` function uses the fully-qualified `std::sync::Arc` path). Removed to avoid an unused import warning.

All other API calls matched the actual `tray-icon 0.24.2` / `muda 0.19.1` signatures exactly:
- `MenuItem::new(text, enabled, None)` -> verified
- `Menu::new()` / `Menu::append(&dyn IsMenuItem)` -> verified
- `MenuItem::id() -> &MenuId` (cloneable, PartialEq) -> verified
- `TrayIconBuilder::with_menu(Box<dyn ContextMenu>)` -> verified
- `TrayIconBuilder::with_tooltip(S)` / `with_icon(Icon)` / `build()` -> verified
- `TrayIcon::set_icon(Option<Icon>) -> Result<()>` -> verified
- `MenuEvent::receiver() -> &'a Receiver<MenuEvent>` (crossbeam) -> verified
- `MenuEvent.id` is `pub id: MenuId` (PartialEq) -> verified

## Compilation and Test Results

- `cargo check -p repoharbor-server`: **PASS** (no errors, no new warnings)
- `cargo test -p repoharbor-server`: **PASS** (40 tests, 0 failures, 0 regressions)
  - 4 tray module tests (pre-existing from Task 2)
  - 6 releases route tests
  - 10 async API tests
  - 7 task manager tests
  - 3 orphan cleanup tests
  - 3 scheduler tests
  - 3 settings tests
  - 4 SSE tests

## Files Changed

- `crates/server/src/tray.rs` — Added 91 lines (imports + `spawn_tray_thread` function for both Windows and non-Windows targets)

## Self-Review Findings

1. **Thread safety:** The spawned thread uses `Rc<RefCell<...>>` internally (via `tray_icon::TrayIcon`), which is `!Send`. This is safe because the tray icon and menu are only accessed from within the spawned thread — the `tray` variable is never sent across threads. The `TrayIcon` is `Clone` but we only use it within the thread closure.

2. **Polling loop design:** The 10ms sleep + `try_recv` polling pattern is simple but not optimal. For a production system, a blocking event loop (e.g., `GetMessageW`) would be more efficient. However, the current design allows checking both the Win32 message queue and the tokio channels in a single loop, which is a reasonable trade-off for a background tray daemon.

3. **Error handling:** `load_icon` errors during status updates are silently ignored (`if let Ok(icon) = ...`), which means a missing icon file won't crash the tray but the icon won't update. The initial `load_icon` call for `idle_icon` propagates the error to the caller via `?`, which is correct — if the initial icon can't be loaded, the function should fail.

4. **No new tests added:** The brief did not specify tests for `spawn_tray_thread`, and the function requires actual GUI/Win32 infrastructure to test meaningfully. The 4 existing tray tests continue to pass.

## Concerns

- The `use` statements are placed mid-file (after `shutdown_signal`) rather than at the top of the module. This follows the brief's instructions but is unconventional Rust style. A future cleanup could move them to the top with the existing `use std::path::{Path, PathBuf};`.
