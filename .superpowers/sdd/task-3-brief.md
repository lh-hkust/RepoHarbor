# Task 3: Settings + AppState + auto-cleanup in scheduler_tick

## Task Description

Add `log_auto_cleanup_interval` setting, `last_log_cleanup` field on AppState,
and auto-cleanup logic in `scheduler_tick` that uses the existing `cleanup_old_tasks`
method with configurable interval.

## Files

- Modify: `crates/core/src/models.rs` (add `log_auto_cleanup_interval` to `Settings`)
- Modify: `crates/server/src/state.rs` (add `last_log_cleanup` field, update `AppState::new`)
- Modify: `crates/server/src/scheduler_loop.rs` (add auto-cleanup logic at end of `scheduler_tick`)
- Modify: `crates/server/src/routes/settings.rs` (add `log_auto_cleanup_interval` to update handler)

## Interfaces

- Consumes: `cleanup_old_tasks` (existing, unchanged)
- Produces: `log_auto_cleanup_interval` setting, `last_log_cleanup` on AppState, auto-cleanup in scheduler_tick

## Step 1: Add log_auto_cleanup_interval to Settings struct

In `crates/core/src/models.rs`, add to `Settings` struct (after `log_retention_count`):

```rust
#[serde(default = "default_log_auto_cleanup_interval")]
pub log_auto_cleanup_interval: u32,
```

Add the default function after `default_log_retention_count`:

```rust
fn default_log_auto_cleanup_interval() -> u32 { 300 }
```

Update `Default::default()`:

```rust
log_auto_cleanup_interval: 300,
```

## Step 2: Add last_log_cleanup to AppState

In `crates/server/src/state.rs`, add to `AppState` struct:

```rust
pub last_log_cleanup: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
```

In `AppState::new()`, add to the return value:

```rust
last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
```

Also add to settings loading:

```rust
log_auto_cleanup_interval: settings_map.get("log_auto_cleanup_interval").and_then(|v| v.parse().ok()).unwrap_or(300),
```

## Step 3: Add auto-cleanup to scheduler_tick

In `crates/server/src/scheduler_loop.rs`, add at the end of `scheduler_tick` (after the for loop, before the closing `}`):

```rust
let interval = {
    let settings = state.settings.read().unwrap();
    settings.log_auto_cleanup_interval
};
let should_cleanup = {
    let mut last = state.last_log_cleanup.lock().unwrap();
    match *last {
        None => true,
        Some(t) => t.elapsed().as_secs() >= interval as u64,
    }
};
if should_cleanup {
    let (retention_days, retention_count) = {
        let settings = state.settings.read().unwrap();
        (settings.log_retention_days, settings.log_retention_count)
    };
    let db: &dyn SyncTaskRepository = &*state.db;
    let deleted = db.cleanup_old_tasks(retention_days, retention_count).await.unwrap_or(0);
    if deleted > 0 {
        tracing::info!("auto log cleanup: deleted {} tasks", deleted);
    }
    *state.last_log_cleanup.lock().unwrap() = Some(std::time::Instant::now());
}
```

Also add the import at the top of the file:
```rust
use repoharbor_core::repository::SyncTaskRepository;
```
(Check if it's already imported — the file already uses `SyncItemRepository` from the same module.)

## Step 4: Add log_auto_cleanup_interval to settings update handler

In `crates/server/src/routes/settings.rs`, find the settings update handler and add:

```rust
if let Some(v) = &new_settings.log_auto_cleanup_interval {
    db.set("log_auto_cleanup_interval", &v.to_string()).await?;
}
```

(Check the existing pattern for `log_retention_days` and follow the same pattern.)

## Step 5: Build to verify compilation

Run: `cargo build -p repoharbor-server`
Expected: PASS

## Step 6: Commit

```bash
git add crates/core/src/models.rs crates/server/src/state.rs crates/server/src/scheduler_loop.rs crates/server/src/routes/settings.rs
git commit -m "feat: add auto-cleanup in scheduler_tick with configurable interval"
```

## Global Constraints

- Language: zh-CN (UI text in Chinese, code comments in English)
- No new crate dependencies
- No changes to `sync_tasks` table schema
- Existing `cleanup_old_tasks` must remain unchanged (fallback strategy)
- All SQL user input must use `.bind()` parameter binding (no string interpolation of values)
- `status` parameter is always array format `string[]`

## Testing Guidance

For TDD, write tests that verify:
1. `Settings::default()` has `log_auto_cleanup_interval == 300`
2. `AppState::new()` initializes `last_log_cleanup` to `None`
3. If feasible, test that `scheduler_tick` triggers cleanup when `last_log_cleanup` is `None` (first tick after restart)

Follow existing test patterns in the codebase. If scheduler_tick testing is too complex for unit tests, write tests for the Settings and AppState changes, and note the integration test gap as a concern.
