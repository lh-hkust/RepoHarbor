### Task 3: 后端 — TaskEvent checksum_mismatches 字段与 Settings 扩展

**Files:**
- Modify: `crates/core/src/task_manager.rs:42-63` (TaskEvent)
- Modify: `crates/core/src/task_manager.rs:880-981` (run_release_worker)
- Modify: `crates/core/src/models.rs:171-202` (Settings)
- Modify: `crates/server/src/routes/settings.rs` (scheduled_checksum_action)
- Modify: `crates/server/src/scheduler_loop.rs:41-79` (scheduler_tick)

**Interfaces:**
- Consumes: `ChecksumMismatch` from Task 1, `ChecksumAction` from Task 1
- Produces: `TaskEvent::TaskCompleted.checksum_mismatches: Option<Vec<ChecksumMismatch>>`
- Produces: `Settings.scheduled_checksum_action: Option<String>`
- Produces: Scheduler reads `scheduled_checksum_action` and passes to release sync

- [ ] **Step 1: Add checksum_mismatches field to TaskEvent::TaskCompleted**

In `crates/core/src/task_manager.rs`, update the `TaskEvent` enum (around line 44-63):

```rust
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TaskEvent {
    PhaseChange {
        task_id: String,
        phase: String,
        current: u64,
        total: u64,
    },
    TaskCompleted {
        task_id: String,
        status: String,
        duration_secs: u64,
        files_added: Option<u64>,
        files_modified: Option<u64>,
        files_deleted: Option<u64>,
        error: Option<String>,
        category: Option<String>,
        preview_id: Option<String>,
        preview: Option<serde_json::Value>,
        checksum_mismatches: Option<Vec<ChecksumMismatch>>,
    },
}
```

Add the import at the top of `task_manager.rs`:

```rust
use crate::models::ChecksumMismatch;
```

- [ ] **Step 2: Update all TaskEvent::TaskCompleted constructors to include checksum_mismatches**

In `crates/core/src/task_manager.rs`, find every `TaskEvent::TaskCompleted { ... }` and add:

For sync worker (non-release) events, add `checksum_mismatches: None,`.
For release worker success event (around line 921-932), change to:

```rust
let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
    task_id: task_id.clone(),
    status: "success".to_string(),
    duration_secs: duration,
    files_added: Some(sync_result.files_added as u64),
    files_modified: Some(sync_result.files_modified as u64),
    files_deleted: Some(sync_result.files_deleted as u64),
    error: None,
    category: None,
    preview_id: None,
    preview: None,
    checksum_mismatches: if sync_result.checksum_mismatches.is_empty() { None } else { Some(sync_result.checksum_mismatches.clone()) },
});
```

For all other `TaskEvent::TaskCompleted` occurrences (cancel, error, preview success, preview cancel, preview error, release cancel, release error), add `checksum_mismatches: None,`.

- [ ] **Step 3: Add scheduled_checksum_action to Settings**

In `crates/core/src/models.rs`, add to the `Settings` struct (after `wizard_completed`):

```rust
pub scheduled_checksum_action: Option<String>,
```

In `Settings::default()`, add:

```rust
scheduled_checksum_action: Some("skip_mismatched".to_string()),
```

- [ ] **Step 4: Update settings routes to handle scheduled_checksum_action**

In `crates/server/src/routes/settings.rs`:

Add to `SettingsResponse` struct:

```rust
pub scheduled_checksum_action: Option<String>,
```

In `get_settings`, add:

```rust
scheduled_checksum_action: all.get("scheduled_checksum_action").cloned().or_else(|| Some("skip_mismatched".to_string())),
```

Add to `UpdateSettingsBody`:

```rust
pub scheduled_checksum_action: Option<String>,
```

In `update_settings`, add:

```rust
if let Some(v) = body.scheduled_checksum_action { state.db.set("scheduled_checksum_action", &v).await?; }
```

And in the settings reload block:

```rust
settings.scheduled_checksum_action = all.get("scheduled_checksum_action").cloned();
```

- [ ] **Step 5: Update scheduler_loop to pass scheduled_checksum_action for release items**

In `crates/core/src/task_manager.rs`, update `execute_release_phases` to read the scheduled action from settings:

```rust
let scheduled_action = self.settings.read().unwrap_or_else(|e| e.into_inner())
    .scheduled_checksum_action
    .as_deref()
    .and_then(|s| match s {
        "overwrite" => Some(ChecksumAction::Overwrite),
        "keep_existing" => Some(ChecksumAction::KeepExisting),
        "skip_mismatched" => Some(ChecksumAction::SkipMismatched),
        _ => None,
    });
```

Then update the `sync_releases` call in `execute_release_phases`:

```rust
let result = crate::releases::sync_releases(
    &repo.owner, &repo.repo, &filter, &dest_dir, proxy, scheduled_action,
).await?;
```

Add the import in `task_manager.rs`:

```rust
use crate::models::ChecksumAction;
```

- [ ] **Step 6: Run full test suite**

Run: `cargo test -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [ ] **Step 7: Commit**

```bash
git add crates/core/src/task_manager.rs crates/core/src/models.rs crates/server/src/routes/settings.rs crates/server/src/scheduler_loop.rs
git commit -m "feat: add checksum_mismatches to TaskEvent and scheduled_checksum_action to Settings"
```
