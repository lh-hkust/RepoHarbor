# Brainstorm Summary

- Change: background-daemon-tray
- Date: 2026-08-28

## Confirmed Technical Approach

**Architecture**: Dedicated OS thread for tray-icon event loop + `tokio::sync::mpsc` channels for bidirectional communication with tokio runtime.

**Key decisions confirmed by user**:
1. No Windows SCM service — hidden window + tray-icon approach (D1 from OpenSpec design.md)
2. `tray-icon` crate for system tray (D2)
3. PowerShell `-WindowStyle Hidden` for start.bat (D3)
4. `tokio::signal::ctrl_c()` for graceful shutdown (D4)
5. Tray menu: "打开 RepoHarbor" / "重启服务" / "停止服务" (D5)
6. **NEW**: Tray icon shows service status (idle=green, syncing=yellow, error=red) — user confirmed
7. **NEW**: Approach A (dedicated OS thread + channels) for tray-tokio integration — user confirmed

**Threading model**:
- Main thread: tokio runtime (axum, scheduler, task manager)
- Dedicated OS thread: tray-icon Win32 message loop
- Channels: TrayCommand (tokio→tray, status updates + shutdown), TrayAction (tray→tokio, user actions)

**Graceful shutdown flow**:
- `axum::serve().with_graceful_shutdown()` stops accepting connections
- Wait up to 30s for running tasks
- Unfinished tasks marked `interrupted` on next startup
- Tray thread receives Shutdown command, removes icon, exits

**Status icons**: 3 ICO variants (idle/syncing/error) with overlay badges on base icon

## Key Trade-offs and Risks

1. Hidden window can be killed via Task Manager → tray provides explicit "停止服务" menu
2. Restart port may not release immediately → wait 1s, retry bind 3 times
3. Tray icon compatibility across Windows versions → standard Win32 API, Win10/11 compatible
4. Cross-thread coordination complexity → channels provide clean separation

## Testing Strategy

- **Unit tests**: tray menu structure, shutdown flag, status icon mapping, graceful shutdown signal
- **Manual tests**: close window service survives, tray menu actions, restart, autostart hidden
- **No integration tests** for tray (requires Windows GUI)

## Spec Patches

None — OpenSpec delta specs are complete and accurate.
