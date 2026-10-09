# Frontend UX Review: Progress Perception System

> Reviewer: Senior Frontend UX Reviewer
> Date: 2026-10-09
> Scope: Acceptance criteria A1-A9, A15

---

## Executive Summary

The progress perception system addresses a critical UX gap: RepoHarbor has SSE progress data but renders it only as text Chips, leaving users without visual progress feedback during long operations. The proposed acceptance criteria are generally sound and well-prioritized. However, several criteria need refinement around edge cases, information density, and visual consistency with RepoHarbor's existing design language (Inter font, `#5e6ad2` accent, 6px border radius, 3px LinearProgress).

**Key findings:**
- A1 (SyncProgressBar) is the highest-impact change but needs phase stepper integration, not just a bare progress bar
- A2 (Batch aggregate) can leverage the existing `BatchProgressDialog` component with extensions
- A7 (ETA countdown) has a semantic issue: "total" field represents retry count, not seconds — ETA derivation needs clarification
- A8 (Result summary) animation timing risks being too brief on fast operations and too annoying on frequent syncs
- A9 (State persistence) is architecturally critical but invisible to users — needs a "returning to in-progress task" indicator

---

## Per-Criterion Assessment

### A1: SyncProgressBar — LinearProgress with phase label + percentage + current/total

**Rationality: PASS**

Replacing the current Chip text ("Preview 3/10") with a visual LinearProgress is the single highest-ROI change. The current `SyncItemRow.tsx:97` renders `Chip` with `${phaseLabel} ${taskProgress.current}/${taskProgress.total}` — adding a progress bar below or beside this Chip is a natural evolution.

**Intuitiveness: PASS with recommendation**

Users will immediately understand a progress bar. However, the brief mentions only "LinearProgress + phase label + percentage + current/total" without specifying a phase stepper for multi-phase operations (clone → compare → apply). A bare progress bar that resets to 0 between phases (e.g., clone finishes at 100%, then compare starts at 0%) can confuse users into thinking the operation restarted.

**Recommendation:** Use a compact phase indicator (dots or mini-stepper) above the LinearProgress to show which phase is active. This matches the F2 (Stepper) pattern from the analysis document without the full complexity of an MUI `<Stepper>`.

**Aesthetics: PASS with notes**

RepoHarbor's theme uses 3px-height LinearProgress (`theme/index.ts:362`). For sync progress, this is too thin — users won't notice it in a dense list row. Recommend using 6px height for sync progress bars (matching `DiskUsageBar.tsx:33` which uses 8px). The accent color `#5e6ad2` is appropriate.

**Edge cases:**
- **Error state**: Progress bar should turn `error.main` (`#e5484d`) with a shake animation on the phase label
- **Cancellation**: Progress bar should freeze at current position with a "Cancelled" label, then fade out after 2s
- **Very short operations** (<1s): Progress bar may flash briefly — consider a 300ms minimum display time before allowing completion state
- **Phase with unknown total**: If `total` is 0 or missing, fall back to `indeterminate` variant

**Information density: GOOD**

Phase label + percentage + current/total in a compact row is appropriate. Example: `Clone 45% — 9/20 objects`

---

### A2: Batch sync aggregate progress — "N/M" with per-item status icons

**Rationality: PASS**

Batch sync currently has zero aggregate feedback in `DockCenterView`. The proposed "已完成 N/M" with per-item status icons directly addresses this.

**Intuitiveness: PASS**

The CircularProgress → CheckCircle transition for each item is a well-established pattern. Users intuitively understand "3 of 10 done."

**Aesthetics: PASS with recommendation**

The existing `BatchProgressDialog.tsx` already has a `LinearProgress` + "completed/total" + failure list pattern. A2 should extend this component rather than create a new one. The per-item status icons (CircularProgress → CheckCircle) should be rendered as a compact grid, not a list, to save vertical space when there are many items.

**Recommendation:** For 10+ items, show a compact icon grid (8px-12px icons in a wrapping flex row) rather than a full list. For fewer items, a list with item names is fine.

**Edge cases:**
- **Partial failure**: Some items succeed, some fail — the aggregate should show "5/10 completed, 2 failed" with distinct error icons
- **Item retry**: If a failed item is retried, its icon should transition back to CircularProgress
- **Very large batches** (50+ items): Icon grid becomes unwieldy — consider a summary "45/50 completed" with a scrollable detail section

**Information density: GOOD**

---

### A3: Migration progress dialog with per-item progress

**Rationality: PASS**

Dock migration currently causes UI hang (`docks.rs:456-541` is synchronous HTTP). Converting to 202+SSE with a progress dialog is the correct solution.

**Intuitiveness: PASS**

A modal dialog communicates "this operation needs your attention" appropriately for migration, which is a destructive, high-impact operation.

**Aesthetics: PASS with notes**

The dialog should follow RepoHarbor's dialog style: `maxWidth="sm"`, `fullWidth`, 6px border radius (from theme). Per-item progress within the dialog should use mini LinearProgress bars (3px height is fine here since they're in a focused dialog context).

**Edge cases:**
- **Migration failure mid-way**: Dialog should show which items were already migrated and offer a "rollback" or "retry failed" action
- **User closes dialog**: Migration continues in background — need a way to reopen the dialog (notification badge or toast)
- **Very large migrations** (100+ files): Dialog should show aggregate progress prominently with a collapsible detail section

**Information density: WATCH**

Per-item progress for migration could be very dense. Recommend: aggregate progress bar at top, then a scrollable list of items with mini progress bars, capped at 200px height.

---

### A4: Move/delete progress indicator

**Rationality: PASS**

Move and delete operations currently block the UI. Any progress indicator is a vast improvement.

**Intuitiveness: PASS with recommendation**

For delete operations, users primarily want confirmation that it's happening, not detailed progress. A simple indeterminate LinearProgress or CircularProgress with "Deleting..." text is sufficient. For move operations (which involve file copying), a determinate progress bar is appropriate.

**Recommendation:** Differentiate feedback by operation type:
- **Delete**: Indeterminate progress + "Deleting repository..." text (delete is usually fast, I/O bound)
- **Move with files**: Determinate progress bar with "Moving files... 45%"
- **Move item-only**: Near-instant, use a brief 300ms CircularProgress on the button

**Aesthetics: PASS**

For inline operations (move/delete from a row), use a small inline indicator rather than a full dialog. For bulk operations, use the existing BatchProgressDialog pattern.

**Edge cases:**
- **Delete of very large repository** (GBs of data): Could take minutes — upgrade from indeterminate to determinate if backend provides progress
- **Move interrupted**: Partial move should be detected and cleaned up on next operation

**Information density: GOOD**

---

### A5: Storage snapshot scanning progress bar (per-dock)

**Rationality: PASS**

Storage snapshot scanning is fire-and-forget with no feedback. Adding per-dock progress is appropriate.

**Intuitiveness: PASS**

Per-dock progress bars in the existing `DockCard` component (from `StorageStatsView.tsx`) would feel natural — each dock card already shows disk usage bars; adding a scanning progress bar below is consistent.

**Aesthetics: PASS**

The `DockCard` component uses a 6px colored bar at the top (`StorageStatsView.tsx:92`). The scanning progress could use the same visual position with a different color (accent vs. the static divider color).

**Edge cases:**
- **Scan error for one dock**: Show error state on that dock's card without blocking other docks
- **Re-scan**: If user triggers re-scan while one is in progress, queue or replace — don't show two progress bars
- **Very fast scan** (<1s): Skip progress bar, just refresh data

**Information density: GOOD**

---

### A6: Factory reset step-by-step progress dialog

**Rationality: PASS**

Factory reset is currently a spinner with no step indication (`SettingsView.tsx:745-801`). A step-by-step dialog is a significant improvement for this high-stakes operation.

**Intuitiveness: PASS**

Users need to know what's happening during a factory reset — it's destructive and anxiety-inducing. Showing "Clearing cache → Resetting config → Restarting" with per-step progress is exactly right.

**Aesthetics: PASS with recommendation**

Use MUI `<Stepper>` with vertical orientation for the steps, each step showing:
- Step label (e.g., "Clearing cache...")
- Per-step LinearProgress (indeterminate for fast steps, determinate if backend provides progress)
- CheckCircle when step completes, Error if step fails

**Recommendation:** Add a "backup created at: /path/to/backup" info line after the backup step, since `handleFactoryReset` already creates a backup (`SettingsView.tsx:749`). Users need to know where their data was backed up.

**Edge cases:**
- **Reset failure**: If "reset config" fails, user is in a dangerous state — dialog must not close, must show error with manual recovery instructions
- **Restart step**: The restart step involves server going down — the dialog should transition to a "Server restarting..." state with polling (existing `pollForRestart` pattern at `SettingsView.tsx:352`)
- **User closes dialog during reset**: MUST be prevented — disable close button during active steps, only allow after completion or error

**Information density: GOOD**

Three steps with per-step progress is the right amount of detail.

---

### A7: ETA countdown during backoff wait

**Rationality: PASS with concern**

Showing an ETA during backoff wait addresses a real pain point — users currently see "backoff" as a Chip label with no indication of how long to wait.

**Intuitiveness: PASS with concern**

A countdown timer with CircularProgress is intuitive. However, the analysis document notes that the `total` field in `phase_change` events during backoff represents the retry attempt number, not seconds. The ETA must be derived from the backoff algorithm (exponential with jitter), which may not produce a clean countdown.

**Recommendation:** If the backend can send a `wait_secs` field in the `phase_change` event during backoff, use that directly. Otherwise, derive ETA from the retry count and known backoff formula, but display it as an estimate ("~30s") rather than a precise countdown, to avoid misleading users when jitter is involved.

**Aesthetics: PASS**

A CircularProgress with a countdown number in the center is a clean, compact pattern that fits in a Chip-sized area.

**Edge cases:**
- **Very long backoff** (3600s): CircularProgress with a 60-minute countdown is fine, but consider showing minutes:seconds format
- **Backoff interrupted**: If sync is cancelled during backoff, the countdown should stop immediately
- **Multiple items in backoff**: Each row should show its own countdown independently

**Information density: GOOD**

---

### A8: Sync result summary badge with number animation

**Rationality: PASS**

The `task_completed` event has `files_added`, `files_modified`, `files_deleted`, and `duration_secs` fields that are currently completely discarded. Showing a result summary is valuable.

**Intuitiveness: PASS**

"+5 files, ~3 files, -2 files, 12s" is immediately understandable.

**Aesthetics: PASS with concern**

The CountUp animation (0 → target value over 1s) is a nice touch but risks being annoying for frequent syncs. If a user has 20 sync items and they all complete within a few seconds, 20 CountUp animations firing simultaneously would be visually chaotic.

**Recommendation:**
- Only animate CountUp for the first result summary visible on screen; subsequent completions in the same view session should show final values immediately
- Alternatively, only animate when the summary is shown as a prominent toast/snackbar, not for inline row summaries
- Auto-dismiss after 5s with a fade-out, but allow click to persist

**Edge cases:**
- **Zero changes** (no files added/modified/deleted): Show "No changes — 2s" rather than "+0 ~0 -0"
- **Very large numbers** (1000+ files): CountUp over 1s would count too fast to read — cap animation at 500ms for large numbers
- **Error result**: Show error icon + error message, not file counts

**Information density: GOOD**

The compact badge format is appropriate. Use color coding: green for added, amber for modified, red for deleted.

---

### A9: Progress state persistence across page switches

**Rationality: PASS**

Currently, leaving a page closes the EventSource and loses all progress state (`useSyncItemOperations.ts:39-44` cleanup). This is a significant UX issue.

**Intuitiveness: PASS with recommendation**

Users expect that switching tabs and coming back will show the same progress. However, there's a subtlety: if a user switches away for 30 seconds and comes back, the progress bar should jump to the current position, not animate from the old position. 

**Recommendation:** When returning to a page with an in-progress task, snap the progress bar to the current value without animation, then resume smooth animation for subsequent updates.

**Aesthetics: N/A** (architectural change, no visual impact beyond "progress is still there")

**Edge cases:**
- **Task completes while user is away**: When returning, show the completion state (result summary) briefly, then transition to idle
- **Task fails while user is away**: Show error state with a "failed while you were away" indicator
- **Multiple tasks in progress**: All should be restored, not just the most recent

**Information density: GOOD**

---

### A15: DockCenterView using unified SSE hook

**Rationality: PASS**

DockCenterView has 670+ lines of duplicated SSE logic that should use `useSyncItemOperations`. This is a code quality improvement, not a UX change.

**Intuitiveness: N/A** (refactoring, no user-visible change)

**Aesthetics: N/A** (refactoring)

**Edge cases:**
- **Behavior parity**: Must verify that all existing DockCenterView SSE behaviors (batch sync, single sync, cancel, checksum mismatch handling) work identically after refactoring
- **Performance**: The unified hook must handle the same number of concurrent EventSources without degradation

**Recommendation:** Add a comprehensive integration test before and after refactoring to verify behavioral parity.

---

## Cross-Cutting Concerns

### Animation Consistency

The analysis document specifies animation principles (F1-F7) including:
- Progress bar smooth growth: `transition: transform 0.3s ease-out`
- Phase switch: Slide transition
- Completion: CheckCircle scale-in
- Failure: shake animation
- Result numbers: CountUp

**Recommendation:** Create a shared `ProgressAnimations` utility or CSS module to ensure consistent animation timing across all progress components. Currently, RepoHarbor uses MUI's `<Fade>` and `<Slide>` transitions (see `SettingsView.tsx:32`) — extend this pattern rather than introducing custom CSS animations.

### Color Semantics

RepoHarbor's theme defines:
- Primary/Accent: `#5e6ad2` — for active progress
- Success: `#4cb782` — for completed
- Error: `#e5484d` — for failed
- Warning: `#f5a623` — for caution states

**Recommendation:** Use these consistently:
- Active progress bar: primary (`#5e6ad2`)
- Completed: success (`#4cb782`)
- Failed: error (`#e5484d`)
- Backoff/wait: warning (`#f5a623`)
- Indeterminate: primary at 30% opacity

### Responsive Considerations

RepoHarbor uses `useMediaQuery(theme.breakpoints.down('sm'))` for narrow screens (see `SyncItemRow.tsx:63`). Progress UI must work on narrow screens:
- SyncProgressBar: Full width, phase label above progress bar on narrow screens
- Batch aggregate: Icon grid wraps naturally
- Dialogs: Already responsive via MUI Dialog `fullWidth`
- ETA countdown: Compact enough for inline display

---

## Issues Requiring User Decisions

### Issue 1: Phase Stepper vs. Single Progress Bar (A1)

**Question:** Should A1 show a multi-phase stepper (clone → compare → apply) with per-phase progress, or a single progress bar that represents the overall sync?

**Recommendation:** Compact phase dots + single progress bar. Full MUI Stepper is too heavy for inline row display.

### Issue 2: Result Summary Display Location (A8)

**Question:** Should the sync result summary appear as:
(a) A toast/snackbar that auto-dismisses
(b) An inline badge in the sync item row that persists until next sync
(c) A temporary overlay that fades out

**Recommendation:** (b) inline badge — it persists and provides history without requiring user action.

### Issue 3: ETA Display Precision (A7)

**Question:** Should the backoff ETA show a precise countdown ("23s") or an estimate ("~30s")?

**Recommendation:** Precise countdown if backend provides `wait_secs`; estimate if derived from retry count.

### Issue 4: Factory Reset Dialog Dismissal (A6)

**Question:** Should the factory reset dialog be dismissible during the "restart" step (when the server is down)?

**Recommendation:** No — keep dialog open with a "Server restarting..." state and polling indicator. User should not be able to close until the server is back or timeout occurs.

### Issue 5: Batch Sync Per-Item Display (A2)

**Question:** For batch sync with many items (20+), should all items be shown or a summary?

**Recommendation:** Show summary ("8/20 completed") with a collapsible detail section. Default collapsed for 10+ items.

---

## Overall Assessment

| Criterion | Rationality | Intuitiveness | Aesthetics | Edge Cases | Verdict |
|-----------|-------------|---------------|------------|------------|---------|
| A1 | PASS | PASS+ | PASS+ | Needs work | Approve with phase dots |
| A2 | PASS | PASS | PASS | Good | Approve |
| A3 | PASS | PASS | PASS | Good | Approve |
| A4 | PASS | PASS+ | PASS | Good | Approve |
| A5 | PASS | PASS | PASS | Good | Approve |
| A6 | PASS | PASS | PASS+ | Critical | Approve with no-dismiss constraint |
| A7 | PASS+ | PASS+ | PASS | Concern | Approve with ETA precision caveat |
| A8 | PASS | PASS | PASS+ | Concern | Approve with animation throttle |
| A9 | PASS | PASS+ | N/A | Good | Approve |
| A15 | PASS | N/A | N/A | Good | Approve |

**Overall:** The acceptance criteria are well-conceived and address real user pain points. The proposed feedback patterns are appropriate for their respective operations. With the recommended refinements (phase dots for A1, animation throttling for A8, ETA precision for A7, no-dismiss for A6), the system will provide a significant UX improvement.

The mockups in the `mockups/` directory demonstrate the recommended visual patterns using RepoHarbor's actual design tokens (Inter font, `#5e6ad2` accent, 6px border radius, 3px/6px progress bars).
