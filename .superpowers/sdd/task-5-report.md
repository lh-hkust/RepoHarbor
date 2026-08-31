# Task 5 Report: 设置 API 与重启端点

## Task Status: DONE

## Commit
- **Hash**: `4c725b9d4a84650ee3e2eb008e881a2c5d50989f`
- **Message**: `feat: add restart API endpoint and autostart integration in settings API`

## Changed Files
1. `crates/server/src/routes/settings.rs` — 30 insertions (new fields in SettingsResponse/UpdateSettingsBody, autostart+listen_port handling in update_settings, restart_server handler)
2. `crates/server/src/routes/mod.rs` — 1 insertion (restart route registration)

## Compilation Evidence
```
$ cargo build -p repoharbor-server
   Compiling repoharbor-server v0.1.0
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 9.87s
```
Result: **PASS** — compiles without errors. Only pre-existing warnings in repoharbor-core (unrelated to this task).

## Risk Signals Self-Report

| Risk Signal | Detected | Details |
|---|---|---|
| Security-sensitive surface | YES | Autostart modifies OS registry/launch agent; restart endpoint spawns a new process and triggers server shutdown |
| Public API change | YES | New fields (`listen_port`, `auto_start`) in GET /api/settings response and PUT /api/settings body; new endpoint POST /api/settings/restart |
| Process spawning | YES | `restart_server` handler spawns a new process via `std::process::Command::new(exe).spawn()` |
| Diff size > 200 lines | NO | 31 insertions across 2 files |

## Concerns and Notes
1. **Restart endpoint security**: The `POST /api/settings/restart` endpoint is unauthenticated and can spawn a new process and shut down the server. In a production deployment, this endpoint should be protected by authentication/authorization middleware.
2. **Autostart error handling**: If `enable_autostart` or `disable_autostart` fails, the DB value is already set but the actual OS-level autostart state may be inconsistent. This is a best-effort approach — the error is returned to the caller but the DB setting persists.
3. **Settings struct `auto_start` type**: The `Settings` struct (in `models.rs`) uses `Option<bool>` for `auto_start`, while `SettingsResponse` uses `bool` (via `is_autostart_enabled()`). This is intentional — the response reflects the actual OS-level autostart state, not just the DB value.
4. **LSP false positives**: As noted in the task brief, LSP may show stale errors about `state.rs` and `autostart.rs`. These were confirmed as false positives — the actual code compiles and all fields/functions exist.
