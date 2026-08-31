# Task 5 Review Package: Settings API + Restart Endpoint

## Task
- **Plan Task:** Task 5: 设置 API 与重启端点
- **Commit range:** 68232b1..4c725b9
- **Diff stats:** 2 files changed, 31 insertions(+)

## Changed Files
1. `crates/server/src/routes/settings.rs` (+30 lines)
2. `crates/server/src/routes/mod.rs` (+1 line)

## Risk Signals
- Security-sensitive: YES (autostart modifies registry, restart spawns process)
- Public API change: YES (new fields in response/request, new endpoint)
- Process spawning: YES (restart handler spawns new process)
- Diff size: NO (31 lines, well under 200 threshold)

## Spec Requirements to Verify

From the design doc:
1. `SettingsResponse` has `listen_port: Option<u16>` and `auto_start: bool`
2. `get_settings` returns `listen_port` from DB and `auto_start` from registry
3. `UpdateSettingsBody` has `listen_port: Option<u16>` and `auto_start: Option<bool>`
4. `update_settings` PUT handler: saves `listen_port` to DB, saves `auto_start` to DB + calls autostart enable/disable
5. `restart_server` handler: spawns new process with `current_exe()`, sets `shutdown_flag` to true
6. Route registered: `POST /api/settings/restart`
7. `auto_start` field in `SettingsResponse` is `bool` (not `Option<bool>`) — reads from registry directly
8. Settings struct update block includes `listen_port` and `auto_start`

## Compilation Evidence
- `cargo build -p repoharbor-server`: PASS
