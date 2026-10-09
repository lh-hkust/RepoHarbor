# Backend Feasibility Review: Progress Perception System

**Reviewer:** CodeAgent (maas-glm-5.1-zhipu)
**Date:** 2026-10-09
**Scope:** Acceptance criteria A10, A11, A12, A13, A14, A16; Design decisions D5, D6
**Source analysis:** `docs/internal/analysis/2026-09-30-progress-perception-systematic-analysis.md`
**Brief:** `docs/comet/changes/feature-progress-perception/brief.md`

---

## Executive Summary

| Criterion | Verdict | Key Finding |
|-----------|---------|-------------|
| A10 (sync_progress discarded) | Feasible | sync_progress absent from SSE_EVENT_TYPES and severityMap; silently ignored. Analysis line reference inaccurate. |
| A11 (compare_trees progress) | Feasible with risk | Synchronous function; adding callback is a signature change despite D5 claim. |
| A12 (apply_sync progress) | Feasible with risk | Same as A11 — synchronous, signature change required. |
| A13 (sync_releases progress) | Feasible | Async function; analysis referenced wrong line (227 vs actual 423). |
| A14 (dock_id in events) | Feasible with risk | RunningTask/RunningTaskInfo lack dock_id; event_bridge.rs hardcodes `""`. |
| A16 (dead code release events) | **BLOCKING** | `broadcast_release_found` and `broadcast_release_updated` are NOT dead code — they are called in `routes/releases.rs:62` and `routes/releases.rs:151`. |
| D5 (no signature change) | Misleading | Adding `Option<ProgressCallback>` IS a signature change. |
| D6 (TaskManager reuse) | Feasible with risk | TaskManager is tightly coupled to sync items; new WorkerKind variants need refactoring. |

**Overall:** 6 of 7 criteria are feasible. A16 is a blocking factual error in the analysis document. D5's claim is misleading. D6 is feasible but requires more refactoring than implied.

---

## A10: sync_progress Event Silently Discarded by Frontend

### Analysis Claim
> The frontend discards `sync_progress` events at `NotificationContext.tsx:397` via a direct return.

### Verification

**File:** `frontend/src/context/NotificationContext.tsx`

- `SSE_EVENT_TYPES` (line 77-81): `['sync_started', 'sync_completed', 'sync_failed', 'sync_partial', 'auth_failed', 'disk_warning', 'dock_created', 'dock_deleted', 'quota_exceeded', 'release_found', 'release_updated', 'system_update', 'service_pausing']` — **`sync_progress` is absent**.
- `severityMap` (line 92-104): Maps each event type to a severity. **`sync_progress` is absent**.
- `handleSseMessage` (line 381): Checks `if (severityMap[nType])` — since `sync_progress` is not in `severityMap`, this returns `undefined` (falsy), so the event is silently ignored.
- Line 397 is inside the `seenIds` duplicate-check logic, **not** a `sync_progress`-specific return.

### Assessment

| Aspect | Result |
|--------|--------|
| Code location accurate? | Partially — line 397 is not the specific discard point |
| Implementation feasible? | Yes |
| Risk level | Low |

**Recommendation:** Add `'sync_progress'` to `SSE_EVENT_TYPES` and `severityMap` (e.g., `'sync_progress': 'info'`). Handle it in the progress bar component rather than the notification system, since it's a high-frequency event.

---

## A11: compare_trees Lacks Progress Callback

### Analysis Claim
> `compare_trees` at `sync.rs:170` is synchronous and iterates files without progress events.

### Verification

**File:** `crates/core/src/sync.rs`

```rust
// Line 170
pub fn compare_trees(source: &Path, dest: &Path, excludes: &[String]) -> Vec<PreviewChange> {
```

- Function is synchronous (no `async`).
- Called via `tokio::task::spawn_blocking` in `task_manager.rs`.
- Iterates `source_files` and `dest_files` in a loop — no progress callback.
- Returns `Vec<PreviewChange>` — no progress channel.

### Assessment

| Aspect | Result |
|--------|--------|
| Code location accurate? | Yes — line 170 confirmed |
| Implementation feasible? | Yes, but requires adding `Option<ProgressCallback>` parameter |
| Signature change? | **Yes** — contradicts D5 claim |
| Risk level | Medium — synchronous callback must be thread-safe; called inside `spawn_blocking` |

**Recommendation:** Add `progress: Option<&dyn Fn(ProgressUpdate)>` parameter. Since `compare_trees` runs in `spawn_blocking`, the callback must use `Send + Sync` types. Consider using a channel instead of a closure if the callback needs to cross thread boundaries.

---

## A12: apply_sync Lacks Progress Callback

### Analysis Claim
> `apply_sync` at `sync.rs:211` is synchronous and iterates changes without progress events.

### Verification

**File:** `crates/core/src/sync.rs`

```rust
// Line 211
pub fn apply_sync(
```

- Function is synchronous (no `async`).
- Called via `tokio::task::spawn_blocking` in `task_manager.rs`.
- Iterates `changes` in a loop — no progress callback.
- Returns `Result<SyncResult, SyncError>`.

### Assessment

| Aspect | Result |
|--------|--------|
| Code location accurate? | Yes — line 211 confirmed |
| Implementation feasible? | Yes, same pattern as A11 |
| Signature change? | **Yes** — contradicts D5 claim |
| Risk level | Medium — same threading concerns as A11 |

**Recommendation:** Same as A11. The callback should report item index, total count, and current file path.

---

## A13: sync_releases Lacks Progress Events

### Analysis Claim
> `sync_releases` at `releases.rs:227` lacks progress events.

### Verification

**File:** `crates/core/src/releases.rs`

```rust
// Line 423 (NOT 227)
pub async fn sync_releases(
```

- Function is `async` — unlike `compare_trees`/`apply_sync`.
- Line 227 is `download_asset_internal`, a different function.
- The actual download loop is in `sync_releases` lines 458-616, iterating over filtered releases and assets.
- No progress events emitted during the loop.

**Note:** There is also a `sync_releases` in `crates/server/src/routes/releases.rs:109` (the HTTP handler), which calls the core function.

### Assessment

| Aspect | Result |
|--------|--------|
| Code location accurate? | **No** — analysis referenced line 227 (download_asset_internal), actual function is at line 423 |
| Implementation feasible? | Yes — async function is easier to instrument than synchronous ones |
| Signature change? | Optional — can use a channel parameter or emit events directly |
| Risk level | Low — async context allows direct event broadcasting |

**Recommendation:** Since `sync_releases` is async, it can hold a reference to `EventBroadcaster` or accept a `Sender<ProgressUpdate>` directly. This is simpler than the synchronous callback pattern needed for A11/A12.

---

## A14: event_bridge.rs Hardcodes dock_id as Empty String

### Analysis Claim
> `event_bridge.rs` hardcodes `dock_id` as `""` because `RunningTaskInfo` doesn't carry it.

### Verification

**File:** `crates/server/src/event_bridge.rs`

```rust
// Line 39
event_broadcaster.broadcast_sync_started("", &item_id, &item_id);
// Line 60
event_broadcaster.broadcast_sync_partial("", ...);
// Line 66
event_broadcaster.broadcast_sync_completed("", ...);
// Line 91
event_broadcaster.broadcast_sync_partial("", ...);
// Line 98
event_broadcaster.broadcast_sync_failed("", &item_id, &item_id, err_msg);
```

All five call sites pass `""` as the first argument (dock_id).

**File:** `crates/core/src/task_manager.rs`

```rust
// Line 206-214
pub struct RunningTaskInfo {
    pub task_id: String,
    pub item_id: String,
    pub source: String,
    pub phase: Option<String>,
    pub current: u64,
    pub total: u64,
    pub started_at: DateTime<Utc>,
}
// NO dock_id field

// Line 244-252
struct RunningTask {
    item_id: String,
    cancel_token: CancellationToken,
    started_at: DateTime<Utc>,
    task_id: String,
    source: String,
    phase: TaskPhase,
    backoff_retry_count: u32,
}
// NO dock_id field
```

`submit_task` (line 322) receives `item.dock_id` but does not store it in `RunningTask`. `get_task_status` (line 558) returns `RunningTaskInfo` without dock_id.

### Assessment

| Aspect | Result |
|--------|--------|
| Code location accurate? | Yes — event_bridge.rs lines 39, 60, 66, 91, 98 confirmed |
| Implementation feasible? | Yes — add `dock_id: String` to both `RunningTask` and `RunningTaskInfo` |
| Impact | Moderate — `RunningTaskInfo` is `Serialize`, so frontend API response changes |
| Risk level | Medium — struct changes ripple through TaskManager, event_bridge, and API responses |

**Recommendation:**
1. Add `dock_id: String` to `RunningTask` and `RunningTaskInfo`.
2. Populate `dock_id` in `submit_task` from `item.dock_id`.
3. Update `event_bridge.rs` to use `task_info.dock_id` instead of `""`.
4. Update `get_task_status` to include `dock_id` in the returned struct.
5. Frontend can then use `dock_id` from SSE events for dock-scoped filtering.

---

## A16: release_found / release_updated Claimed as Dead Code

### Analysis Claim
> `broadcast_release_found` and `broadcast_release_updated` in `event_broadcaster.rs` are dead code — never called.

### Verification

**File:** `crates/server/src/event_broadcaster.rs`

```rust
// Line 169
pub fn broadcast_release_found(&self, repo: &str, tag: &str) {
// Line 180
pub fn broadcast_release_updated(&self, repo: &str, tag: &str, field: &str) {
```

**File:** `crates/server/src/routes/releases.rs`

```rust
// Line 62
.broadcast_release_found(&repo_full, &release.tag_name);
// Line 151
.broadcast_release_updated(&item.repo_id, "latest", "sync");
```

**Both functions ARE called.** They are not dead code.

### Assessment

| Aspect | Result |
|--------|--------|
| Code location accurate? | Functions exist at claimed locations |
| Factual accuracy? | **No — claim is false.** Both functions are actively called. |
| Risk level | **Blocking** — the analysis document contains a factual error |

**Recommendation:** The analysis document must be corrected. These functions are actively used in the release sync HTTP handler (`routes/releases.rs`). If the brief intends to repurpose these event types for progress perception, the existing callers must be reviewed for compatibility — they cannot simply be removed.

---

## D5: "Not Changing Existing Function Signatures"

### Brief Claim
> Backend progress callback using `Option<ProgressCallback>` pattern, not changing existing function signatures.

### Verification

Adding `Option<ProgressCallback>` (or `Option<&dyn Fn(ProgressUpdate)>`) as a parameter to `compare_trees` and `apply_sync` **is a signature change**. Every caller of these functions must be updated.

Current callers of `compare_trees`:
- `task_manager.rs` (via `spawn_blocking`)

Current callers of `apply_sync`:
- `task_manager.rs` (via `spawn_blocking`)

### Assessment

| Aspect | Result |
|--------|--------|
| Claim accurate? | **No** — adding a parameter IS a signature change |
| Impact | Low — only `task_manager.rs` calls these functions directly |
| Risk level | Low (limited blast radius) but the claim is misleading |

**Recommendation:** Correct the brief's wording. The signature change is small in blast radius (only `task_manager.rs` is affected), but it IS a signature change. Consider using a default parameter pattern (e.g., a separate `compare_trees_with_progress` wrapper) if backward compatibility is critical.

---

## D6: "Reuse TaskManager Infrastructure with New WorkerKind Variants"

### Brief Claim
> Sync HTTP → 202+SSE using existing TaskManager infrastructure, new WorkerKind variants.

### Verification

**File:** `crates/core/src/task_manager.rs`

```rust
// Line 217-225
enum WorkerKind {
    Sync,
    Preview,
    ReleasePreview,
    Release { checksum_action, preview_id },
}
```

`submit_task` (line 322) accepts an `item_id` and looks up a `SyncItem` from the repository. The entire task lifecycle is built around sync items:
- `submit_task` takes `item_id: &str` — no generic operation context.
- `execute_sync_phases` assumes the task is a sync operation with clone/compare/apply phases.
- `RunningTask` stores `item_id` — no generic operation ID.
- Task progress events (`TaskEvent`) carry `item_id` — not a generic operation ID.

For file operations (dock migration, item move, repository delete), the TaskManager would need:
1. New `WorkerKind` variants (e.g., `DockMigration { dock_id }`, `FileMove { item_id, dest_dock_id }`).
2. Refactoring `submit_task` to accept a generic operation context instead of just `item_id`.
3. New execution paths in the task worker loop for each variant.
4. `RunningTask` to optionally carry operation-specific metadata.

### Assessment

| Aspect | Result |
|--------|--------|
| Claim accurate? | Partially — new WorkerKind variants are feasible, but "existing infrastructure" needs refactoring |
| Implementation feasible? | Yes, but requires more work than implied |
| Risk level | Medium-High — TaskManager is central infrastructure; changes have wide blast radius |

**Recommendation:**
1. Add new `WorkerKind` variants for file operations.
2. Refactor `submit_task` to accept an enum or trait object describing the operation, not just `item_id`.
3. Add execution branches in the worker loop for each new variant.
4. Ensure `RunningTask` can carry operation-specific metadata (e.g., `dock_id` for migrations).
5. Consider a separate `FileOperationTaskManager` if the refactoring proves too invasive.

---

## Identified Risks and Mitigation

### Risk 1: Synchronous Callback Thread Safety (A11, A12)

`compare_trees` and `apply_sync` run inside `spawn_blocking`. Progress callbacks must be `Send + Sync` and must not block.

**Mitigation:** Use `std::sync::mpsc::Sender` or `tokio::sync::watch::Sender` instead of closures. The sender can be created before `spawn_blocking` and consumed after.

### Risk 2: High-Frequency SSE Events (A10)

`sync_progress` events could be emitted at file-level granularity (hundreds per second for large syncs). This could overwhelm the SSE channel and the frontend.

**Mitigation:** Throttle progress events — emit at most every N files or every T milliseconds. Use a coalescing buffer on the backend side.

### Risk 3: RunningTaskInfo Serialization Change (A14)

Adding `dock_id` to `RunningTaskInfo` changes the JSON response of `GET /api/tasks/:taskId/status`. Frontend must be updated to handle the new field.

**Mitigation:** Add `dock_id` as `Option<String>` (serde `skip_serializing_if`) to avoid breaking existing clients.

### Risk 4: TaskManager Refactoring Blast Radius (D6)

TaskManager is central infrastructure used by all sync operations. Refactoring `submit_task` could break existing sync flows.

**Mitigation:** Use an enum-based dispatch pattern — keep `submit_task` for sync items and add `submit_file_operation` for file operations. Share the worker pool and event channel but separate the execution logic.

### Risk 5: Analysis Document Factual Error (A16)

The analysis document incorrectly claims `broadcast_release_found` and `broadcast_release_updated` are dead code. If the brief's design relies on repurposing these functions, the existing callers in `routes/releases.rs` must be accounted for.

**Mitigation:** Correct the analysis document. Review whether the existing release event callers conflict with the new progress perception design.

---

## Overall Assessment

**Verdict: Conditionally Feasible**

The progress perception system is technically feasible with the following conditions:

1. **A16 must be corrected** — the analysis document's claim that `broadcast_release_found`/`broadcast_release_updated` are dead code is factually wrong. These functions are actively called in `routes/releases.rs:62` and `routes/releases.rs:151`.

2. **D5 wording should be corrected** — adding `Option<ProgressCallback>` to `compare_trees` and `apply_sync` IS a signature change, despite the brief's claim. The blast radius is small (only `task_manager.rs` calls these functions), but the claim is misleading.

3. **D6 requires more refactoring than implied** — TaskManager is tightly coupled to sync items. New `WorkerKind` variants alone are insufficient; `submit_task` and the worker loop need refactoring to support non-sync operations.

4. **A14 requires struct changes** — `RunningTask` and `RunningTaskInfo` must gain a `dock_id` field. This changes the API response schema.

5. **A11/A12 threading concerns** — progress callbacks in synchronous functions running inside `spawn_blocking` require careful thread-safe design.

No blocking technical infeasibilities exist. The main blocker is the factual error in A16, which must be resolved before implementation can proceed.
