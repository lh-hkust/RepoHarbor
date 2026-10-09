# UX Audit: Duration Handling & Intuitiveness

**Auditor:** Frontend UX Expert (Progress Feedback Design)
**Date:** 2026-10-09
**Scope:** Progress Perception System — spec.md, brief.md, 7 HTML mockups, existing frontend code

---

## Q1: Task Duration Analysis — Fast vs. Slow Progress Differentiation

### Duration-to-Pattern Mapping Table

| Category | Operation | Typical Duration | Pattern Used | Appropriate? | Risk |
|----------|-----------|-----------------|--------------|--------------|------|
| **Fast** | Delete sync item (#12) | 1-30s | F1 (determinate bar) + F7 (result badge) | ⚠️ Partially | 0→100% flash on small repos |
| **Fast** | Config import (#19) | 1-10s | Not specified (P3) | ❌ No design | Spinner-only currently |
| **Fast** | Server restart (#18) | 1-5s | F6 (countdown) → poll health | ✅ Yes | Fixed countdown may mislead |
| **Medium** | Compare trees (#2) | 1-30s | F1 (determinate bar) | ✅ Yes | None significant |
| **Medium** | Apply sync (#3) | 1-60s | F1 (determinate bar) | ✅ Yes | None significant |
| **Medium** | Move sync item (#9) | 1-60s | F1 + F7 | ⚠️ Partially | Small moves = flash; large moves = no per-file detail |
| **Medium** | Factory reset (#17) | 5-30s | F2 (stepper) | ✅ Yes | None |
| **Slow** | Git clone (#1) | 5-120s | F2 (phase dots) + F1 (determinate bar) | ✅ Yes | Indeterminate fallback for unknown total |
| **Slow** | Release download (#4) | 5-300s+ | F4 (aggregate) + F1 (per-asset) | ✅ Yes | None |
| **Slow** | Dock migration (#8) | 10-600s+ | F2 + F4 (modal with per-item) | ✅ Yes | Live log may overwhelm non-technical users |
| **Slow** | Storage snapshot (#13) | seconds-minutes | F4 (aggregate per-dock) | ✅ Yes | None |

### Per-Category Assessment

#### Fast Tasks (1-5s): Delete, Config Import, Server Restart

**Current planned pattern:** F1 (determinate progress bar) for delete/move operations (spec §操作模式映射, row "移动/删除 → F1 + F7").

**Problem — "Flash" risk:** For a delete operation on a small sync item (1-2s), the SyncProgressBar mockup (`sync-progress-bar.html`) shows a full progress bar with phase dots, percentage, and current/total. A task completing in 800ms will render the bar at ~30%, then immediately jump to 100% and show the completed state. This creates a visual "flash" — the progress bar appears and disappears so fast the user perceives flickering, not progress.

**Recommendation:** Fast tasks (< 3s expected duration) should use a **spinner + text label** pattern (existing `CircularProgress` with "Deleting..." text), NOT a progress bar. The spec's F5 (indeterminate) is more appropriate than F1 for these. Only switch to F1 if the operation exceeds a threshold (e.g., 3s without completion). This is a **duration-adaptive** approach:

```
if elapsed < 3s → spinner + "Deleting..."
if elapsed >= 3s → switch to F1 progress bar with current/total
```

The current code in `useSyncItemOperations.ts:184-195` (`handleDeleteSyncItem`) does a blocking `await api.deleteSyncItem()` with no progress at all — the planned 202+SSE conversion (C5) is correct, but the UI should degrade gracefully for fast completions.

#### Medium Tasks (5-60s): Compare, Apply, Move, Factory Reset

**Current planned pattern:** F1 (determinate bar) for compare/apply; F2 (stepper) for factory reset.

**Assessment:** Appropriate. The `sync-progress-bar.html` mockup shows phase dots (clone → compare → apply) with a 6px progress bar and percentage. For 10-30s operations, this gives users enough information without overwhelming them. The factory reset stepper (`factory-reset-stepper.html`) with 4 steps (stop services → remove data → clear config → restart) is well-suited for a 5-30s multi-phase operation.

**Minor concern — compare phase label:** The mockup shows "Comparing directory tree" which is technically accurate but may confuse non-technical users who don't know what a "directory tree" is. Consider "Checking for changes" as a friendlier alternative.

#### Slow Tasks (60s+): Git Clone, Release Download, Dock Migration

**Current planned pattern:** F2+F1 for clone, F4+F1 for release download, F2+F4 for dock migration.

**Assessment:** Mostly appropriate. The indeterminate state in `sync-progress-bar.html` (lines 488-526) correctly handles the "unknown total" case with an indeterminate bar and "Cloning large repository..." text. However:

**Problem — no ETA for slow tasks:** The `eta-countdown.html` mockup provides ETA countdowns for backoff waits, but **not for clone/download operations**. A user staring at "Cloning... 30%" for 2 minutes has no idea if it will finish in 10 seconds or 10 minutes. The spec mentions ETA only for backoff (A7), not for clone/download.

**Recommendation:** For slow tasks (> 30s elapsed), derive an ETA from `current / total * elapsed_time` and display it as "~2m remaining (estimated)". The `eta-countdown.html` mockup's "Estimate ETA" variant (`~30s (estimated)`) with the gray tertiary color is the right pattern — clearly marked as approximate.

**Problem — phase stuck risk:** For a large clone (1.2GB), the indeterminate bar in the mockup shows no progress at all. If the clone takes 5 minutes, the user sees an indeterminate wave animation for 5 minutes with no feedback. This is the "progress bar stuck" anti-pattern.

**Recommendation:** Even without a precise total, show **bytes received** (e.g., "Cloning... 450MB received") as a monotonically increasing counter. This gives users evidence of progress even without a percentage.

---

## Q2: Intuitiveness Assessment

### Per-Mockup Evaluation

#### A1: SyncProgressBar (`sync-progress-bar.html`)

| Aspect | Rating | Notes |
|--------|--------|-------|
| Phase dots (clone → compare → apply) | ✅ Good | Compact, shows multi-phase without a full Stepper. 3 dots are scannable. |
| Phase labels ("Cloning repository", "Comparing directory tree", "Applying sync changes") | ⚠️ Mixed | "Cloning" and "Applying" are clear. "Comparing directory tree" is jargon. Suggest "Checking for changes". |
| Percentage display ("30% — 3/10 objects") | ✅ Good | Dual representation (percentage + count) serves both quick-scan and detail-oriented users. |
| Indeterminate state ("—" for percentage) | ⚠️ Weak | Shows "—" which is uninformative. Better: show elapsed time or bytes transferred. |
| Completed state ("Sync completed in 12s") | ✅ Good | Duration shown inline, checkmark icon, all phase dots green. Clear. |
| Error state ("Failed during compare: connection reset by peer") | ✅ Good | Error message is specific, red shake animation, active phase dot turns red. |
| 6px bar height vs. 3px theme default | ✅ Good | Design note explains the rationale. Visible in dense list rows. |

**New user understanding:** A new user would understand the progress bar and percentage. The phase dots might be confusing without labels — consider adding a tooltip on hover ("Step 1 of 3: Cloning").

#### A2: Batch Aggregate Progress (`batch-aggregate-progress.html`)

| Aspect | Rating | Notes |
|--------|--------|-------|
| "8/20 completed" summary | ✅ Good | Clear count, percentage in summary row. |
| Per-item status icons (✓/✕/●/○) | ✅ Good | Visual distinction between done/failed/active/pending is immediate. |
| Collapsible detail for 10+ items | ✅ Good | Prevents information overload for large batches. |
| Failure-only filter ("Show failures only") | ✅ Good | Practical for post-completion review. |
| Segmented progress bar (success/error gradient) | ✅ Excellent | Visually communicates success/failure ratio at a glance. |
| Auto-dismiss in 3s (State 3) | ⚠️ Risk | "Summary auto-dismisses in 3s" — too fast for 20-item batch results. User may not have time to read. |
| "Retry failed" action | ✅ Good | Actionable recovery path. |

**New user understanding:** Intuitive. The "8/20 completed" is immediately clear. The legend (Synced/Failed/Active/Pending) helps interpret icons.

#### A3: Migration Progress Dialog (`migration-progress-dialog.html`)

| Aspect | Rating | Notes |
|--------|--------|-------|
| Overall progress + per-item mini bars | ✅ Good | Two-level granularity: aggregate for overview, per-item for detail. |
| Live log section (dark terminal aesthetic) | ⚠️ Mixed | Good for technical users; may intimidate non-technical users. Consider collapsible by default. |
| Non-dismissable during migration | ✅ Good | Prevents users from accidentally interrupting a critical operation. |
| "Copying objects — 67%" per-item status | ✅ Good | Specific enough to know what's happening. |
| Error state with disk space detail | ✅ Excellent | "need 2.4GB, have 800MB" is actionable — user knows to free space. |
| "Retry failed item" action | ✅ Good | Granular retry, not all-or-nothing. |

**New user understanding:** The modal is clear but the live log may overwhelm. Recommend making the log collapsed by default with "Show log" toggle.

#### A6: Factory Reset Stepper (`factory-reset-stepper.html`)

| Aspect | Rating | Notes |
|--------|--------|-------|
| 4-step vertical stepper | ✅ Excellent | Matches user mental model of "reset = clean everything then restart". |
| Per-step progress ("3/5 tasks stopped", "9/12 repos deleted") | ✅ Good | Shows that even within a step, there's granular progress. |
| Non-dismissable during execution | ✅ Good | Factory reset is destructive — preventing dismissal is correct. |
| Server restart polling indicator | ✅ Good | "Polling for server availability (attempt 3/10)" sets expectations. |
| Confirmation state with warning | ✅ Good | "This action cannot be undone" is prominent. |
| "Get started" final button | ✅ Good | Positive framing after a destructive operation. |

**New user understanding:** Very intuitive. The stepper metaphor is universally understood. Step labels ("Stopping sync services", "Removing repository data", "Clearing configuration", "Restarting server") are plain English.

#### A7: ETA Countdown (`eta-countdown.html`)

| Aspect | Rating | Notes |
|--------|--------|-------|
| 4 variants (inline, circular, backoff bar, chip) | ✅ Good | Covers different placement contexts. |
| Precise vs. estimate distinction | ✅ Good | "23s remaining" (precise) vs. "~30s (estimated)" — honest about uncertainty. |
| Color transitions (accent → warning → success) | ✅ Good | Urgent (< 5s) turns warning yellow, ready turns green. |
| Backoff bar (depleting left-to-right) | ⚠️ Unconventional | Most progress bars fill left-to-right. A depleting bar may confuse. Consider filling instead. |
| Chip form ("⏳ 23s backoff") | ✅ Good | Compact, directly replaces current Chip in SyncItemRow. |
| Retry count display ("Retry 2/3") | ✅ Good | Sets expectations for maximum retries. |

**New user understanding:** The inline countdown is clear. The backoff bar direction is the main confusion point. The circular variant is good for dialog contexts.

#### A8: Result Summary (`result-summary.html`)

| Aspect | Rating | Notes |
|--------|--------|-------|
| Inline badge (Variant A, recommended) | ✅ Good | Persists in row, doesn't auto-dismiss. "Synced 20/20" is immediately clear. |
| Partial failure badge ("18/20 — 2 failed") | ✅ Good | Warning color + count communicates partial success. |
| Number animation (Variant B) | ⚠️ Risk | Count-up animation may be distracting on frequent syncs. Throttling guidance is correct. |
| Summary card (Variant C) with per-phase breakdown | ✅ Good | Detailed but only for batch operations — appropriate density. |
| Toast (Variant D, not recommended) | ✅ Correct rejection | Auto-dismissing toast loses history. Inline badge is better. |
| Animation throttling ("skip if < 1s since previous") | ✅ Good | Prevents animation fatigue. |

**New user understanding:** The inline badge "Synced 20/20 · 2.3s" is universally understood. The "+N files, ~M files, -K files" format from the spec (§字段利用) is **not shown in any mockup** — the mockups use "20/20" format instead. This is actually better, but the spec and mockups are inconsistent.

### Cross-Cutting Intuitiveness Questions

**Would a new user understand the sync progress bar?**
Yes — the percentage + phase label + progress bar is a universally understood pattern. The phase dots add multi-phase context without complexity.

**Are phase labels meaningful?**
Partially. "Cloning repository" and "Applying sync changes" are clear. "Comparing directory tree" uses technical jargon — "Checking for changes" would be more user-friendly.

**Is the ETA display useful or misleading?**
The ETA mockup correctly distinguishes precise ("23s") from estimated ("~30s (estimated)"). This is honest. However, ETAs are only shown for backoff waits, not for clone/download operations where they would be more valuable. **Recommendation:** Add ETA to slow operations (> 30s elapsed) with explicit "estimated" labeling.

**Is the result summary (+N files, ~M files, -K files) clear?**
The spec mentions `files_added`/`files_modified`/`files_deleted` fields, but the mockups use "20/20" format instead. The mockup approach is clearer. The `+N/~M/-K` format would require a legend and is less intuitive than "20/20 synced".

**Does the batch aggregate progress ("3/10 completed") make sense?**
Yes — immediately clear. The per-item status grid adds detail without overwhelming.

**Is the factory reset stepper intuitive?**
Yes — the 4-step vertical stepper with plain English labels is universally understood. The non-dismissable design during execution is correct for a destructive operation.

**Would users know where to find progress when they navigate away and come back?**
**No — this is a critical gap.** The spec identifies this as A9 (进度状态持久化, P3 priority). Currently, `useSyncItemOperations.ts:39-44` (`cleanupAllEventSources`) clears all EventSource connections and resets `taskProgress` on unmount. When the user navigates away and returns, all progress is lost. The spec plans to fix this by lifting `taskProgress` to Context level (E3), but this is P3 — it should be P1, because progress persistence is fundamental to the UX.

---

## Q3: Edge Cases and Anti-Patterns

### 1. Task Fails Mid-Progress

**Mockup coverage:** ✅ Covered in `sync-progress-bar.html` (Error State, lines 457-486) and `batch-aggregate-progress.html` (State 2, lines 264-308).

**Behavior:** Progress bar turns red, error icon with shake animation, specific error message shown ("Failed during compare: connection reset by peer"). Phase dots show which phase failed (active dot turns red, subsequent dots remain gray).

**Assessment:** Good. The error state is visually distinct and informative. However, the **current code** in `useSyncItemOperations.ts:79-88` (error callback) simply shows a toast and resets state to 'idle' — no error state is preserved in the UI. The planned SyncProgressBar component must render the error state inline, not just as a toast.

### 2. Multiple Tasks Running Simultaneously

**Mockup coverage:** ⚠️ Partially covered. Batch aggregate progress (`batch-aggregate-progress.html`) shows multiple items, but these are sequential batch items, not parallel tasks.

**Current code behavior:** `useSyncItemOperations.ts:24` uses `Map<string, TaskEvent>` keyed by `item.id`, so multiple concurrent tasks are tracked separately. Each row shows its own progress bar. This is correct.

**Risk:** If two sync items in the same list are syncing simultaneously, two progress bars render in adjacent rows. This is fine for 2-3 concurrent tasks but could be visually noisy with 5+. **Recommendation:** Consider a "minimize to aggregate" behavior when 3+ tasks are concurrent — show a single "3 tasks syncing..." banner with expandable detail.

### 3. Very Fast Task (< 1s)

**Mockup coverage:** ❌ Not covered.

**Risk:** As noted in Q1, a sub-second task will flash the progress bar (0% → 100% → completed badge) in under 1 second. This is visually jarring.

**Recommendation:** Implement a minimum display time of 500ms before showing the progress bar. If the task completes in < 500ms, skip the progress bar entirely and show only the result badge. The `result-summary.html` mockup's animation throttle ("skip if < 1s since previous") is the right pattern — extend it to the progress bar itself.

### 4. SSE Connection Drops

**Mockup coverage:** ❌ Not covered in any mockup.

**Current code behavior:** `useSyncItemOperations.ts:79-88` — the error callback closes the EventSource, resets state to 'idle', and shows a "syncFailed" toast. This means if the SSE connection drops mid-sync, the user sees "Sync failed" even though the backend task may still be running.

**Assessment:** This is a significant anti-pattern. A transient network blip should not be reported as "sync failed". **Recommendation:**
1. Show a "Connection lost — reconnecting..." state (not "failed")
2. Attempt SSE reconnection with backoff (3 retries)
3. After reconnection, query task status via REST API to resume progress
4. Only show "failed" if the task itself failed, not just the SSE connection

The spec mentions `ConnectionBanner.tsx` as a reusable component for SSE connection status — this should be integrated into the progress UI.

### 5. Page Refresh

**Mockup coverage:** ❌ Not covered.

**Current behavior:** On page refresh, all React state is lost. `taskProgress` Map is reset. EventSource connections are recreated only when the user triggers a new sync. There is no mechanism to discover in-progress tasks after refresh.

**Assessment:** Critical gap. The spec's E3 (P3) plans to lift `taskProgress` to Context level, but Context state is also lost on refresh. **Recommendation:**
1. On app initialization, query `/api/tasks?status=running` to discover in-progress tasks
2. Re-subscribe to SSE for each running task
3. Show a "Reconnecting to in-progress tasks..." state during recovery
4. This should be **P1**, not P3 — without it, every page refresh loses all progress

---

## Q4: Feedback vs. User Expectations Per Operation Type

### Git Clone — User expects download progress bar (like `git clone` output)

**Spec pattern:** F2 (phase dots) + F1 (determinate bar)
**Mockup:** `sync-progress-bar.html` shows "Cloning repository — 30% — 3/10 objects"

**Assessment:** ✅ Matches expectations. Users familiar with `git clone` expect to see object count progress. The "3/10 objects" format mirrors git's "Receiving objects: 30% (3/10)" output. The indeterminate fallback for unknown total is correct.

**Gap:** No bytes-transferred display. Git clone shows "Receiving objects: 30% (3/10), 450 MiB". The mockup shows "42.5 MB" in the row header but not as part of the progress display. **Recommendation:** Show bytes transferred alongside object count for large clones.

### File Operations (Move/Delete) — User expects quick feedback

**Spec pattern:** F1 (determinate bar) + F7 (result badge)
**Current code:** `useSyncItemOperations.ts:184-208` — blocking `await` with no progress

**Assessment:** ⚠️ Over-engineered for small operations. Users expect a delete to be near-instantaneous. A progress bar for deleting a 2-file sync item is unnecessary and may cause anxiety ("why does deleting take long enough to need a progress bar?").

**Recommendation:** Use the duration-adaptive approach from Q1: spinner for < 3s, progress bar for ≥ 3s. The 202+SSE conversion (C4/C5) is correct for preventing UI hangs, but the UI should not show a progress bar unless the operation actually takes time.

### Factory Reset — User expects step-by-step wizard

**Spec pattern:** F2 (stepper)
**Mockup:** `factory-reset-stepper.html` — 4-step vertical stepper

**Assessment:** ✅ Matches expectations perfectly. Users expect factory reset to be a multi-step process (clean → reset → restart). The stepper with per-step progress bars is exactly the right pattern. The confirmation state with warning is appropriate for a destructive operation.

### Storage Scan — User expects scanning animation

**Spec pattern:** F4 (aggregate per-dock)
**Current:** No mockup for storage scan specifically.

**Assessment:** ⚠️ Partially matches. Users expect a "scanning..." animation for disk/storage operations, similar to antivirus scan UIs. The F4 aggregate pattern (total progress + per-item status) is appropriate, but there's no mockup showing what this looks like for storage scanning specifically. **Recommendation:** Create a mockup for storage scan progress showing "Scanning 3/8 docks..." with per-dock status (scanning/done/error).

---

## Summary of Recommendations

### High Priority (should be P1)

| # | Recommendation | Rationale |
|---|---------------|-----------|
| R1 | **Duration-adaptive progress display** — spinner for < 3s, progress bar for ≥ 3s | Prevents "flash" anti-pattern on fast tasks |
| R2 | **SSE reconnection with task recovery** — don't show "failed" on transient connection drops | Current error callback is misleading |
| R3 | **Page refresh task recovery** — query running tasks on app init | Critical for progress persistence |
| R4 | **Progress state persistence** (upgrade E3 from P3 to P1) | Navigation away/return loses all progress |
| R5 | **ETA for slow operations** (> 30s elapsed) | Users need time expectations for long clones/downloads |

### Medium Priority

| # | Recommendation | Rationale |
|---|---------------|-----------|
| R6 | **Bytes transferred display** for large clones | Evidence of progress when total is unknown |
| R7 | **Friendlier phase labels** — "Checking for changes" instead of "Comparing directory tree" | Non-technical user comprehension |
| R8 | **Live log collapsed by default** in migration dialog | Reduces intimidation for non-technical users |
| R9 | **Minimum display time** (500ms) before showing progress bar | Prevents sub-second flash |
| R10 | **Concurrent task aggregation** for 3+ simultaneous syncs | Reduces visual noise |
| R11 | **Storage scan mockup** needed | No mockup exists for this operation type |

### Low Priority

| # | Recommendation | Rationale |
|---|---------------|-----------|
| R12 | **Backoff bar direction** — consider filling instead of depleting | Conventional progress bar direction |
| R13 | **Auto-dismiss timing** for batch results — increase from 3s to 5s | 3s is too fast for 20-item results |
| R14 | **Phase dot tooltips** — "Step 1 of 3: Cloning" on hover | Helps new users understand phase dots |
| R15 | **Consistent result format** — spec says "+N/~M/-K" but mockups use "20/20" | Align spec and mockups |

---

## Appendix: Current Code Gaps Identified

| Location | Issue | Spec Fix |
|----------|-------|----------|
| `useSyncItemOperations.ts:24` | `taskProgress` is component-level state, lost on navigation | E3: lift to Context |
| `useSyncItemOperations.ts:39-44` | `cleanupAllEventSources` clears all progress on unmount | E3: persist in Context |
| `useSyncItemOperations.ts:79-88` | SSE error callback shows "failed" for connection drops | R2: reconnection logic |
| `useSyncItemOperations.ts:184-195` | `handleDeleteSyncItem` — blocking await, no progress | C5: convert to 202+SSE |
| `useSyncItemOperations.ts:197-208` | `handleMoveItem` — blocking await, no progress | C4: convert to 202+SSE |
| `NotificationContext.tsx:10-22` | `sync_progress` not in `NotificationType` union — silently dropped | E2: add type + stop discarding |
| `NotificationContext.tsx:395` | `severityMap[nType]` check filters unregistered event types | E2: register sync_progress |
| No running-task recovery on app init | Page refresh loses all progress | R3: query `/api/tasks?status=running` |
