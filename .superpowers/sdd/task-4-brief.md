### Task 4: 后端 — API checksum_action 参数与 400 校验

**Files:**
- Modify: `crates/server/src/routes/releases.rs:29-51` (SyncReleasesRequest + sync_releases handler)
- Modify: `crates/server/src/routes/sync.rs:37-61` (ExecuteRequest + execute handler)
- Modify: `crates/core/src/task_manager.rs` (RunningTask, submit_release, run_release_worker, execute_release_phases)
- Modify: `crates/server/src/scheduler_loop.rs` (scheduler_tick)

**Interfaces:**
- Consumes: `ChecksumAction` from Task 1
- Produces: `POST /api/releases/sync` accepts `checksum_action` field; `POST /api/sync/execute` accepts `checksum_action` query param
- Produces: `submit_release` accepts `checksum_action: Option<ChecksumAction>`
- Produces: Scheduler calls `submit_release` for release items

- [ ] **Step 1: Add checksum_action to SyncReleasesRequest**

In `crates/server/src/routes/releases.rs`, update `SyncReleasesRequest`:

```rust
#[derive(Deserialize)]
pub struct SyncReleasesRequest {
    pub item_id: String,
    pub checksum_action: Option<String>,
}
```

- [ ] **Step 2: Pass checksum_action through to task manager**

Add a new field to `RunningTask` in `crates/core/src/task_manager.rs`:

```rust
#[derive(Clone)]
struct RunningTask {
    item_id: String,
    cancel_token: CancellationToken,
    started_at: DateTime<Utc>,
    task_id: String,
    source: String,
    checksum_action: Option<ChecksumAction>,
}
```

Update `submit_release` in the `TaskManager` trait to accept an optional action:

```rust
async fn submit_release(&self, item_id: String, source: TaskSource, checksum_action: Option<ChecksumAction>) -> Result<String, TaskError>;
```

In `InMemoryTaskManager::submit_release`, store the action in `RunningTask` and pass to `run_release_worker`.

Update `run_release_worker` signature to accept `checksum_action: Option<ChecksumAction>` and pass to `execute_release_phases`.

Update `execute_release_phases` signature to accept `checksum_action: Option<ChecksumAction>`. In `execute_release_phases`, determine the effective action:

```rust
let effective_action = checksum_action.or_else(|| {
    self.settings.read().unwrap_or_else(|e| e.into_inner())
        .scheduled_checksum_action
        .as_deref()
        .and_then(|s| match s {
            "overwrite" => Some(ChecksumAction::Overwrite),
            "keep_existing" => Some(ChecksumAction::KeepExisting),
            "skip_mismatched" => Some(ChecksumAction::SkipMismatched),
            _ => Some(ChecksumAction::SkipMismatched),
        })
});
```

And pass `effective_action` to `sync_releases`.

- [ ] **Step 3: Update the releases route handler to parse and pass checksum_action**

In `crates/server/src/routes/releases.rs`, update `sync_releases` handler to parse `checksum_action` from the request and pass to `submit_release`.

- [ ] **Step 4: Fix scheduler_loop caller**

In `crates/server/src/scheduler_loop.rs`, update `scheduler_tick` to call `submit_release` for release items (passing `None` for checksum_action, which will fall back to the scheduled setting):

```rust
let result = if item.item_type == "release" {
    state.task_manager.submit_release(
        item.id.clone(),
        TaskSource::Scheduler,
        None,
    ).await
} else {
    state.task_manager.submit(
        item.id.clone(),
        TaskSource::Scheduler,
    ).await
};
```

- [ ] **Step 5: Run full test suite**

Run: `cargo test -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [ ] **Step 6: Commit**

```bash
git add crates/server/src/routes/releases.rs crates/core/src/task_manager.rs crates/server/src/scheduler_loop.rs
git commit -m "feat: add checksum_action to release sync API and scheduler"
```
