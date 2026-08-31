# Task 5 Brief: 设置 API 与重启端点

## Context
- **Change:** runtime-settings
- **Branch:** feature/20260831/runtime-settings
- **Base commit:** 68232b1
- **Plan:** docs/superpowers/plans/2026-08-31-runtime-settings.md (Task 5, lines 835-1024)

## Files to Modify
1. `crates/server/src/routes/settings.rs` (currently 105 lines) — add fields, autostart, restart handler
2. `crates/server/src/routes/mod.rs` (currently 71 lines) — register restart route

## Current State of settings.rs
- `SettingsResponse` struct (lines 8-20): 16 fields, no `listen_port` or `auto_start`
- `get_settings` handler (lines 22-44): returns SettingsResponse, no listen_port/auto_start
- `UpdateSettingsBody` struct (lines 46-64): 16 fields, no `listen_port` or `auto_start`
- `update_settings` handler (lines 66-105): handles 16 fields, no listen_port/auto_start
- Imports: `axum::{extract::State, Json}`, `std::sync::Arc`, `serde::{Deserialize, Serialize}`, `crate::state::AppState`, `crate::routes::error::ApiError`, `repoharbor_core::paths`

## Current State of mod.rs
- Line 18: `use axum::routing::{get, post, delete, patch};` — `post` is already imported
- Line 37: `.route("/api/settings", get(settings::get_settings).put(settings::update_settings))`
- No restart route exists

## Available Dependencies
- `crate::autostart` module (from Task 2): `enable_autostart(&str)`, `disable_autostart()`, `is_autostart_enabled() -> bool`
- `AppState.shutdown_flag: Arc<AtomicBool>` (from Task 3)
- `ApiError::Internal(String)` variant exists (error.rs:8)

## Implementation Steps (from plan)

### Step 1: Add new fields to SettingsResponse
Add `listen_port: Option<u16>` and `auto_start: bool` after `scheduled_checksum_action` field.

### Step 2: Add new fields to GET handler response
In `get_settings`, add:
- `listen_port: all.get("listen_port").and_then(|v| v.parse().ok()),`
- `auto_start: crate::autostart::is_autostart_enabled(),`

### Step 3: Add new fields to UpdateSettingsBody
Add `listen_port: Option<u16>` and `auto_start: Option<bool>` after `scheduled_checksum_action`.

### Step 4: Add autostart and listen_port handling to PUT handler
In `update_settings`, after the `scheduled_checksum_action` if-let and before `let all = state.db.get_all()`:
- `if let Some(v) = body.listen_port { state.db.set("listen_port", &v.to_string()).await?; }`
- `if let Some(v) = body.auto_start { ... }` — set DB value + call autostart enable/disable

Also add to the settings update block (after `scheduled_checksum_action`):
- `settings.listen_port = all.get("listen_port").and_then(|v| v.parse().ok());`
- `settings.auto_start = all.get("auto_start").map(|v| v == "true");`

### Step 5: Add restart handler
Add `restart_server` function at the end of settings.rs:
```rust
pub async fn restart_server(State(state): State<Arc<AppState>>) -> Result<Json<serde_json::Value>, ApiError> {
    let exe = std::env::current_exe()
        .map_err(|e| ApiError::Internal(format!("Cannot determine exe path: {}", e)))?;
    std::process::Command::new(exe).spawn()
        .map_err(|e| ApiError::Internal(format!("Failed to spawn new process: {}", e)))?;
    state.shutdown_flag.store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(Json(serde_json::json!({"status": "restarting"})))
}
```

### Step 6: Register restart route
In mod.rs, after line 37 (the `/api/settings` route), add:
```rust
        .route("/api/settings/restart", post(settings::restart_server))
```

### Step 7: Run compilation to verify
Run: `cargo build -p repoharbor-server`
Expected: PASS — compiles without errors

### Step 8: Commit
```bash
git add crates/server/src/routes/settings.rs crates/server/src/routes/mod.rs
git commit -m "feat: add restart API endpoint and autostart integration in settings API"
```

## Risk Signal Self-Report
After completing the task, self-report any risk signals:
- **Security-sensitive surface**: Does this task involve security-sensitive operations? (YES — autostart modifies registry, restart spawns process)
- **Public API change**: Does this task change API contracts? (YES — new fields in response/request, new endpoint)
- **Process spawning**: Does this task spawn new processes? (YES — restart handler)
- **Diff size**: Is the diff > 200 lines? (Report actual size)

## Constraints
- Do NOT modify any files other than `crates/server/src/routes/settings.rs` and `crates/server/src/routes/mod.rs`
- Do NOT change the Settings struct or its fields
- Do NOT modify test files in `tests/` directory
- The `post` function is already imported in mod.rs — do NOT add it again
- Use `crate::autostart::` prefix for autostart function calls (module is registered in lib.rs)
- Use `std::sync::atomic::Ordering::SeqCst` for the shutdown_flag store
