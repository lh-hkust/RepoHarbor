# Architecture Review: Progress Perception System

> Reviewer: Senior Software Architect  
> Date: 2026-10-09  
> Scope: Architecture and integration decisions for the progress perception feature  
> Method: Source code verification against analysis document claims

---

## Executive Summary

The progress perception system addresses a real and well-scoped problem: RepoHarbor has progress data that is under-utilized or discarded, and several operations block the UI. The grouping into A/B/C/D/E is reasonable, and the decision to not rewrite the SSE transport layer is correct.

However, **three factual errors in the source analysis document** undermine specific acceptance criteria, and **several hidden cross-group dependencies** are not captured in `children.yaml`. Two acceptance criteria (A10, A16) are partially or fully based on false premises and need revision before implementation begins.

**Blocking issues: 2** (fabricated events, false dead-code claim)  
**Design changes needed: 3** (priority adjustments, missing backend tasks)  
**Hidden dependencies found: 5**

---

## 1. Per-Aspect Assessment

### 1.1 SSE System Integration

**Assessment: Sound decision, but the problem description contains errors**

The decision to not rewrite the SSE transport layer is correct. The two SSE systems serve genuinely different purposes:

| System | Endpoint | Channel | Purpose |
|--------|----------|---------|---------|
| Per-Task SSE | `/api/tasks/:taskId/events` | `task_manager.subscribe()` (broadcast 256) | Detailed progress for a specific task, filtered by task_id |
| Global SSE | `/api/events/stream` | `event_broadcaster.subscribe()` | System-wide lifecycle notifications |

Merging them would require either multiplexing task events onto the global channel (flooding) or adding task-scoped subscriptions to the global channel (complexity). The current separation is architecturally sound.

**The real gap** is in `event_bridge.rs` — it only forwards lifecycle events (started/completed/failed/partial) to the global channel, not progress events (`PhaseChange`). The `dock_id` is passed as `""` (empty string) in all calls:

```rust
// event_bridge.rs:39 — dock_id is ""
event_broadcaster.broadcast_sync_started("", &item_id, &item_id);
// event_bridge.rs:66-67 — dock_id is ""
event_broadcaster.broadcast_sync_completed("", &item_id, &item_id, *duration_secs as f64);
```

This is confirmed and the fix (A14/B7) is straightforward: retrieve `dock_id` from `RunningTaskInfo` or query the item's dock_id.

**CRITICAL FINDING — `sync_progress` event does not exist:**

The analysis document (§1.1, §1.3 item 1) claims that `sync_progress` is "explicitly discarded" at `NotificationContext.tsx:397`. Source verification shows:

- No `broadcast_sync_progress` method exists in `EventBroadcaster` (`event_broadcaster.rs`)
- No `sync_progress` string appears anywhere in the Rust backend (`grep -r "sync_progress" --include="*.rs"` → no results)
- No `sync_progress` appears in frontend TypeScript (`grep -r "sync_progress" --include="*.tsx"` → no results)
- The `SSE_EVENT_TYPES` array in `NotificationContext.tsx:77-81` does not include `sync_progress`
- The `severityMap` in `NotificationContext.tsx:92-105` does not include `sync_progress`

The event was **never implemented**. Acceptance criterion A10 ("sync_progress 全局事件不再被丢弃") and task E2 are based on a non-existent event. This is a **blocking issue** — see §3.1.

**CRITICAL FINDING — `clone_progress` event does not exist:**

The analysis document (§1.1, §1.2, §1.3 item 5) claims that `clone_progress` data exists but is "not handled" in `useSyncItemOperations.ts`. Source verification shows:

- The `TaskEvent` enum (`task_manager.rs:119-139`) has only two variants: `PhaseChange` and `TaskCompleted`
- No `CloneProgress` variant exists
- No `clone_progress` string appears in the Rust backend (`grep -r "clone_progress" --include="*.rs"` → no results)
- The analysis claims a `percent` field in `clone_progress` is "only rendered in DockCenterView" — no such field or event exists

Acceptance criterion A1 mentions "clone_progress 事件被正确处理并渲染为克隆进度" — this event needs to be **created from scratch**, not just "fixed." This requires backend work (new `TaskEvent` variant + git clone progress callback) that is not captured in any child task.

### 1.2 202+SSE Migration Pattern (Group C)

**Assessment: Pattern is sound but has integration risks**

The approach of converting synchronous HTTP operations to `202 + task_id + SSE progress` using the existing `TaskManager` infrastructure is the right call. It avoids introducing a new async framework and reuses the existing worker pattern.

**Current state verified:**
- `WorkerKind` enum (`task_manager.rs:217-225`) has: `Sync`, `Preview`, `ReleasePreview`, `Release { checksum_action, preview_id }`
- No `FileMigration` or `FileDeletion` variants exist yet
- No `submit_file_operation` method exists yet
- `dock_migration_locks` mechanism already exists in `InMemoryTaskManager` (line 238), which is good for preventing concurrent migrations

**Verified sync HTTP operations that need migration:**
- `items.rs:457-470` — `move_item` does synchronous `std::fs::rename` / `paths::copy_dir_recursive` in handler
- `docks.rs:456-539` — dock migration does synchronous file operations with `GLOBAL_MIGRATION_LOCK`
- `repositories.rs:186` — delete repository does synchronous `std::fs::remove_dir_all`

**Risk: Semaphore starvation.** The `TaskManager` uses a single `Semaphore` for all worker types. Adding file operations (which can be long-running, e.g., 600s+ for large dock migrations) could exhaust permits and starve sync operations. Consider a separate semaphore pool for file operations, or a higher permit count.

**Risk: File operation logic coupling.** The file operation logic currently lives in route handlers (`docks.rs`, `items.rs`, `repositories.rs`). Moving it into `WorkerKind::FileMigration` requires either:
- Moving the logic into `task_manager.rs` (tight coupling to specific routes)
- Creating a trait/callback pattern (more flexible but more complex)

The brief's decision D5 ("后端进度回调使用 `Option<ProgressCallback>` 模式") is compatible with either approach.

**Risk: API contract change.** The 202+SSE migration changes the HTTP response from 200 (synchronous) to 202 (async). Existing API consumers (not just the frontend) will break. The brief does not address backward compatibility or versioning.

### 1.3 Progress State Persistence (A9)

**Assessment: Context-level lifting is the right approach**

**Verified:** `useSyncItemOperations.ts:24` stores `taskProgress` in `useState<Map<string, TaskEvent>>`. The hook's `cleanupAllEventSources` (line 39-44) clears all state on unmount. Since the hook is called per-page component, switching pages loses all progress state.

Lifting to Context level is the correct solution. A `ProgressContext` that:
1. Maintains a global `taskProgress` Map
2. Manages EventSource subscriptions centrally
3. Survives page switches

**Alternative considered:** `sessionStorage` persistence. This is less clean because:
- Requires serialization/deserialization of `TaskEvent` objects
- Doesn't handle active EventSource lifecycle
- Introduces storage size limits

**Risk: Duplicate subscriptions.** If both the Context and individual components subscribe to the same task's SSE events, there will be duplicate processing. The Context must centralize subscription management and expose progress data via context value, not via direct subscription.

**Risk: Memory growth.** The Context-level Map will accumulate completed task entries. Need a cleanup strategy (TTL-based eviction or explicit cleanup on task completion).

### 1.4 Supervisor Change Structure

**Assessment: Dependency graph has gaps**

The `children.yaml` defines:

| Child | Depends on | Covers |
|-------|-----------|--------|
| group-a-frontend-rendering | [] | A1, A2, A7, A8 |
| group-b-backend-events | [] | A11, A12, A13, A14, A16 |
| group-c-async-operations | [group-b-backend-events] | A3, A4 |
| group-d-storage-system | [group-b-backend-events] | A5, A6 |
| group-e-architecture-cleanup | [] | A9, A10, A15 |

**Issues found:**

1. **E2/A10 has a hidden backend dependency** — A10 requires `sync_progress` to exist as a global event, but it doesn't exist. This needs a backend task to create `broadcast_sync_progress` in `EventBroadcaster` and wire it through `event_bridge.rs`. This task is not in any child. See §3.1.

2. **A1 has a hidden backend dependency** — A1 requires `clone_progress` event to exist, but it doesn't. This needs a backend task to add a `CloneProgress` variant to `TaskEvent` and emit it during git clone. This task is not in any child. See §3.2.

3. **A16 is based on a false premise** — `release_found` and `release_updated` are NOT dead code. They are called in `releases.rs:62` and `releases.rs:151` respectively. See §3.3.

4. **E1 (DockCenterView dedup, A15) has a soft dependency on Group A** — If E1 refactors DockCenterView to use `useSyncItemOperations`, but Group A is simultaneously modifying the hook and related components, there will be merge conflicts. The dependency is not captured.

5. **C6 (frontend 202 adaptation) has a soft dependency on Group A** — The frontend progress UI components being built in Group A will be needed by Group C's frontend adaptation (C6/C7/C8). This is not captured.

**Work distribution assessment:**

| Child | Acceptance items | Estimated effort | Balance |
|-------|-----------------|-----------------|---------|
| A | A1, A2, A7, A8 | 4 items, ~3 days | Light — missing A3-A6 from original Group A |
| B | A11, A12, A13, A14, A16 | 5 items, ~3 days | Balanced, but A16 is invalid |
| C | A3, A4 | 2 items, ~5 days | Heavy per-item — 202+SSE migration is complex |
| D | A5, A6 | 2 items, ~3 days | Balanced |
| E | A9, A10, A15 | 3 items, ~2 days | Light, but A10 is blocked |

The original analysis (§5.2) had more tasks per group (A1-A7, B1-B9, C1-C8, D1-D8, E1-E4), but the `children.yaml` consolidates them into fewer acceptance criteria. This is generally fine, but it means some original tasks (e.g., A4: RepoRow inline progress, B4: SHA256 progress, B9: dock_status_changed subscription) are not covered by any acceptance criterion.

### 1.5 Priority and Sequencing

**Assessment: Mostly correct, but two items need re-prioritization**

| Priority | Items | Assessment |
|----------|-------|------------|
| P1 | A1-A3, A5, A6, A7, B7, E2 | A5 and E2 need re-prioritization — see below |
| P2 | C3, C4-C5, B1-B2, B3, D1-D3, D4-D5 | Correct |
| P3 | D6, D7-D8, E1, E3, E4, B8 | Correct |

**A5 (clone_progress fix) should be P2, not P1:**
The analysis rates this as P1 ("0.5 days, high value — clone progress data being discarded"). But `clone_progress` event doesn't exist — it needs to be created first, requiring:
- New `TaskEvent::CloneProgress { task_id, percent, current, total }` variant
- Git clone progress callback (parsing git output for percentage)
- Event emission in `prepare_source` / clone phase

This is 1-2 days of backend work, not 0.5 days of frontend work. It should be in Group B's scope and rated P2.

**E2 (sync_progress not discarded) should be P2 or P3:**
The analysis rates this as P1 ("0.5 days, high value — global progress visible"). But `sync_progress` doesn't exist — it needs to be created first, requiring:
- New `broadcast_sync_progress` method in `EventBroadcaster`
- Progress forwarding in `event_bridge.rs` (from `PhaseChange` events)
- Frontend subscription and rendering

This is 1-2 days of full-stack work, not 0.5 days of frontend work. It should be a cross-group task and rated P2.

**B7 (dock_id fix) at P1 is correct** — simple fix in `event_bridge.rs`, high impact on event filtering.

---

## 2. Integration Risks and Mitigation

### 2.1 SSE Channel Flooding (Risk: Medium)

If `event_bridge.rs` starts forwarding `PhaseChange` events to the global SSE channel (for sync_progress support), high-frequency progress events could flood the global channel, affecting all connected clients.

**Mitigation:** Throttle progress events in `event_bridge.rs` — forward at most 1 event per second per task, or use a coalescing strategy.

### 2.2 TaskManager Semaphore Starvation (Risk: Medium)

Adding `FileMigration`/`FileDeletion` workers to the same semaphore pool as sync workers could cause long-running file operations to block sync tasks.

**Mitigation:** Use a separate semaphore for file operations, or increase `max_concurrent` and add priority-based scheduling.

### 2.3 API Contract Breakage (Risk: High)

The 202+SSE migration changes HTTP response codes from 200 to 202. Any non-frontend API consumers (scripts, CLI tools, integrations) will break.

**Mitigation:** 
- Add a feature flag or Accept header to control response format
- Document the API change in migration notes
- Consider returning 200 with a `task_id` field for backward compatibility, and only use 202 for new clients

### 2.4 Merge Conflicts Between Groups A and E (Risk: Low-Medium)

Group A modifies `useSyncItemOperations.ts` and related components. Group E (E1/A15) refactors `DockCenterView.tsx` to use the same hook. If done in parallel, merge conflicts are likely.

**Mitigation:** Sequence E1 after A1-A3, or have E1 branch from the `feature/progress-perception` branch after Group A's changes are merged.

### 2.5 EventSource Lifecycle Management (Risk: Medium)

Lifting progress state to Context (A9) requires centralizing EventSource management. If individual components still create their own EventSources, there will be duplicate subscriptions and memory leaks.

**Mitigation:** The Context should be the sole EventSource manager. Components should consume progress data via context value, not via direct subscription.

---

## 3. Hidden Dependencies Discovered

### 3.1 A10/E2 Depends on Non-Existent Backend Event (BLOCKING)

**Acceptance criterion A10:** "sync_progress 全局事件不再被丢弃 — NotificationContext 不再显式 return 丢弃 sync_progress 事件 — 存储到全局 progress Map 供消费"

**Reality:** `sync_progress` event does not exist in the codebase. No `broadcast_sync_progress` method, no event emission, no frontend subscription. The event was described in the analysis document but was never implemented.

**Required action:** 
1. Add a backend task (in Group B) to create `broadcast_sync_progress` in `EventBroadcaster`
2. Wire it through `event_bridge.rs` to forward `PhaseChange` events as `sync_progress` global events
3. Add `sync_progress` to `SSE_EVENT_TYPES` in `NotificationContext.tsx`
4. Then E2 can consume it

**Impact:** A10 cannot be completed without this backend work. E2 is blocked.

### 3.2 A1 Depends on Non-Existent Backend Event (BLOCKING)

**Acceptance criterion A1:** "clone_progress 事件被正确处理并渲染为克隆进度"

**Reality:** `clone_progress` event does not exist in the `TaskEvent` enum. No `CloneProgress` variant, no emission, no frontend handler.

**Required action:**
1. Add a backend task to create `TaskEvent::CloneProgress { task_id, percent, current, total }` variant
2. Emit it during git clone (parsing git output for progress percentage)
3. Add handler in `useSyncItemOperations.ts`
4. Then A1's frontend rendering can work

**Impact:** A1's clone_progress portion cannot be completed without backend work. The `phase_change` rendering (progress bar from current/total) can proceed independently.

### 3.3 A16 Based on False Premise (BLOCKING)

**Acceptance criterion A16:** "release_found 和 release_updated 事件从 EventBroadcaster 中删除（或实现）— 不再作为死代码存在"

**Reality:** Both events ARE called:
- `broadcast_release_found` is called in `releases.rs:62`
- `broadcast_release_updated` is called in `releases.rs:151`

They are NOT dead code. The analysis document (§1.3 item 7) is factually wrong.

**Required action:** Remove A16 from Group B's scope, or redefine it. If the intent is to verify these events are properly handled in the frontend, they ARE in `SSE_EVENT_TYPES` and `severityMap` in `NotificationContext.tsx`. The events work correctly.

### 3.4 E1 (A15) Soft-Depends on Group A

**Hidden dependency:** E1 refactors `DockCenterView.tsx` to use `useSyncItemOperations` hook. Group A modifies the same hook and related components. Parallel development will cause merge conflicts.

**Not captured in:** `children.yaml` — E has `depends_on: []`

### 3.5 C6/C7/C8 Soft-Depend on Group A

**Hidden dependency:** Group C's frontend adaptation (C6: handle 202 responses, C7: migration progress dialog, C8: move/delete progress UI) will need the progress UI components built in Group A (SyncProgressBar, etc.).

**Not captured in:** `children.yaml` — C depends only on B, not on A

### 3.6 Missing Tasks from Original Analysis

The following tasks from the original analysis (§5.2) are not covered by any acceptance criterion in `children.yaml`:

| Original task | Description | Status |
|--------------|-------------|--------|
| A4 | RepoRow inline progress indicator | Not covered |
| B4 | SHA256 verification progress | Not covered |
| B5 | Snapshot per-dock progress | Not covered (needed by D1) |
| B6 | Stats scan progress events | Not covered (needed by D2) |
| B9 | dock_status_changed frontend subscription | Not covered |
| D6 | Server restart real polling | Not covered |
| D7 | Config import progress | Not covered |
| D8 | Data directory migration UI | Not covered |

**B5 and B6 are particularly concerning** because Group D depends on them (D1/D2 need snapshot/stats progress events from B5/B6), but B5/B6 are not in Group B's acceptance criteria. This is a hidden dependency gap.

### 3.7 `dock_status_changed` is Dead Code (Confirmed)

`broadcast_dock_status_changed` is defined in `event_broadcaster.rs:192` but is **never called** anywhere in the codebase (`grep "\.broadcast_dock_status_changed\(" --include="*.rs"` → no results). This is genuinely dead code on the backend side, unlike `release_found`/`release_updated`.

The analysis correctly identifies this as a gap (§1.3 item 6), but the acceptance criterion A16 incorrectly targets `release_found`/`release_updated` instead.

---

## 4. Recommendations for Design Changes

### 4.1 Fix Factual Errors in Analysis (BLOCKING)

1. **Remove or redefine A10** — `sync_progress` doesn't exist. Either:
   - Add a backend task to create it (in Group B), then E2 can consume it
   - Or redefine A10 to mean "create and wire sync_progress event" as a cross-group task

2. **Add backend task for clone_progress** — A1's clone_progress requirement needs a backend task in Group B to:
   - Add `TaskEvent::CloneProgress { task_id, percent: f64, current: u64, total: u64 }` variant
   - Emit during git clone (parse git output for progress)
   - Add handler in `useSyncItemOperations.ts`

3. **Remove or redefine A16** — `release_found`/`release_updated` are NOT dead code. Either:
   - Remove A16 entirely
   - Redefine to target `dock_status_changed` (which IS dead code — never called)

### 4.2 Add Missing Backend Tasks to Group B

Add the following to Group B's scope:
- **B-new-1:** Create `sync_progress` global event (for A10/E2)
- **B-new-2:** Create `clone_progress` TaskEvent variant (for A1)
- **B5:** Snapshot per-dock progress events (needed by D1)
- **B6:** Stats scan progress events (needed by D2)

Without B5/B6, Group D's dependency on B is correct but incomplete — D depends on B for progress events that B doesn't currently produce.

### 4.3 Adjust Priorities

| Item | Current | Recommended | Reason |
|------|---------|-------------|--------|
| A5 (clone_progress) | P1 | P2 | Requires backend event creation, not just frontend fix |
| E2 (sync_progress) | P1 | P2 | Requires backend event creation, not just frontend fix |
| B7 (dock_id fix) | P1 | P1 | Correct — simple fix, high impact |
| A1-A3 (SyncProgressBar) | P1 | P1 | Correct — phase_change data exists |
| A6 (batch aggregation) | P1 | P1 | Correct — pure frontend |
| A7 (backoff ETA) | P1 | P1 | Correct — data exists |

### 4.4 Add Soft Dependencies to children.yaml

```yaml
# Recommended updates
children:
  - name: group-a-frontend-rendering
    depends_on: []
    covers: [A1, A2, A7, A8]
    # Note: A1's clone_progress portion requires backend event creation (see B-new-2)
  - name: group-b-backend-events
    depends_on: []
    covers: [A11, A12, A13, A14, A16]
    # Add: B-new-1 (sync_progress), B-new-2 (clone_progress), B5, B6
  - name: group-c-async-operations
    depends_on: [group-b-backend-events]
    covers: [A3, A4]
    # Add soft dependency: group-a-frontend-rendering (for C6/C7/C8 UI components)
  - name: group-d-storage-system
    depends_on: [group-b-backend-events]
    covers: [A5, A6]
    # Dependency is correct but B must include B5/B6
  - name: group-e-architecture-cleanup
    depends_on: []
    covers: [A9, A10, A15]
    # Add soft dependency: group-a-frontend-rendering (for E1/A15 DockCenterView refactor)
    # A10 is blocked until B-new-1 is complete
```

### 4.5 Consider Separate Semaphore for File Operations

When implementing `WorkerKind::FileMigration`/`FileDeletion`, use a separate semaphore pool to prevent file operations from starving sync operations. The current single-semaphore design (`task_manager.rs:286`) will not scale well with mixed workloads.

### 4.6 ProgressContext Design

For A9 (progress state persistence), the `ProgressContext` should:
1. Be a React Context provider wrapping the app
2. Maintain a `Map<string, TaskEvent>` for task progress
3. Centralize all EventSource subscriptions (replacing per-component subscriptions)
4. Expose `getProgress(taskId)` and `subscribe(taskId)` methods
5. Implement TTL-based eviction for completed tasks (e.g., 5 minutes after completion)
6. Handle EventSource reconnection (delegate to `useSseReconnect`)

---

## 5. Testability Assessment

| Acceptance | Independently verifiable? | Notes |
|-----------|--------------------------|-------|
| A1 (progress bar) | Partially | phase_change rendering: yes. clone_progress: blocked by missing event |
| A2 (batch aggregation) | Yes | Can test with multiple sync items |
| A3 (dock migration 202) | Yes | Can test with large dock migration |
| A4 (move/delete 202) | Yes | Can test with large file operations |
| A5 (storage snapshot) | Yes | Can test with multiple docks |
| A6 (factory reset steps) | Yes | Can test with factory reset |
| A7 (backoff ETA) | Yes | Can test with rate-limited sync |
| A8 (result summary) | Yes | Can test with completed sync |
| A9 (page switch persistence) | Yes | Can test by switching pages during sync |
| A10 (sync_progress) | **No** | Blocked by missing backend event |
| A11 (compare progress) | Yes | Can test with large directory tree |
| A12 (apply progress) | Yes | Can test with large file set |
| A13 (release download) | Yes | Can test with multi-asset release |
| A14 (dock_id fix) | Yes | Can verify in global SSE events |
| A15 (DockCenterView dedup) | Yes | Can verify behavior unchanged |
| A16 (dead code cleanup) | **Invalid** | release_found/release_updated are NOT dead code |

---

## 6. Scalability Assessment

**Current capacity:**
- TaskManager broadcast channel: 256 capacity (`task_manager.rs:285`)
- EventBroadcaster: configurable capacity (default unknown)
- Semaphore: `max_concurrent` (set at initialization)
- Frontend poll slots: `MAX_CONCURRENT_POLLS = 4` (`NotificationContext.tsx:83`)

**With progress perception changes:**
- Global SSE channel load will increase if `sync_progress` events are forwarded (throttle needed)
- File operations will add to TaskManager load (separate semaphore recommended)
- ProgressContext Map will grow with concurrent tasks (TTL eviction needed)
- Frontend poll slot limit of 4 may be too low if many file operations are in flight

**Recommendation:** Increase `MAX_CONCURRENT_POLLS` to 8 when file operations are converted to 202+SSE, and implement throttling for global progress events.

---

## 7. Migration Safety Assessment

**Risk level: Medium-High**

The 202+SSE migration changes the API contract for multiple endpoints:
- `PUT /api/docks/:id` (dock migration)
- `POST /api/items/:id/move` (move sync item)
- `DELETE /api/repositories/:id` (delete repository)
- `DELETE /api/items/:id` (delete sync item)
- `DELETE /api/docks/:id` (delete dock)

**Safety concerns:**
1. No backward compatibility strategy — existing API consumers will break
2. No feature flag to toggle between sync and async modes
3. No rollback plan if the migration causes issues
4. Error handling changes — sync operations return errors immediately, async operations return errors via SSE

**Recommendations:**
1. Add an `Accept: application/vnd.repoharbor.v2+json` header to opt into 202 responses
2. Default to 200 for backward compatibility, return 202 only when the header is present
3. Document the migration in API changelog
4. Add integration tests that verify both 200 and 202 response paths

---

## 8. Overall Assessment

| Dimension | Rating | Notes |
|-----------|--------|-------|
| Architectural soundness | Good | SSE separation is correct, 202+SSE pattern is sound, Context lifting is right |
| Analysis accuracy | Fair | Three factual errors undermine specific criteria (sync_progress, clone_progress, dead code) |
| Integration risk | Medium | API contract change, semaphore starvation, merge conflicts |
| Dependency completeness | Fair | 5 hidden dependencies not captured, 2 blocking |
| Testability | Good | Most criteria independently verifiable, 2 blocked |
| Scalability | Good | Current design scales with minor adjustments |
| Migration safety | Medium-High | No backward compatibility strategy |

**Verdict:** The architecture is fundamentally sound, but the analysis document contains three factual errors that create blocking issues. These must be corrected before implementation begins. The hidden dependencies (especially A10 and A1's backend requirements) need to be captured as explicit tasks in the appropriate child groups.

**Recommended next steps:**
1. Fix the three factual errors in the analysis document
2. Add missing backend tasks (sync_progress, clone_progress, B5, B6) to Group B
3. Adjust priorities for A5 and E2
4. Add soft dependencies to children.yaml
5. Define API backward compatibility strategy for 202+SSE migration
