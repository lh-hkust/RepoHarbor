# UX Visibility Audit — Progress Perception System

**Auditor:** Frontend UX Expert  
**Date:** 2026-10-09  
**Scope:** All 6 HTML mockups in `reviews/mockups/` assessed against spec `specs/progress-perception/spec.md` and current frontend code.

---

## Summary Table

| Mockup | AC | Context | Visibility | Density | Verdict |
|--------|-----|---------|------------|---------|---------|
| SyncProgressBar | A1 | Inline in SyncItemRow | Appropriate (slightly heavy) | Medium-High | **Appropriate** with minor concerns |
| Batch Aggregate Progress | A2 | Modal dialog (DockCenterView) | Appropriate | High | **Appropriate** — well-calibrated |
| Migration Progress Dialog | A3 | Full-screen modal | **Too prominent** in log section | Very High | **Too prominent** — log section overwhelms |
| Factory Reset Stepper | A6 | Modal dialog (SettingsView) | Appropriate | Medium | **Appropriate** — matches operation severity |
| ETA Countdown | A7 | Inline in SyncItemRow / dialog | **Too subtle** in chip form | Low | **Mixed** — chip variant too subtle, circular too large |
| Result Summary | A8 | Inline badge in SyncItemRow | Appropriate | Low-Medium | **Appropriate** — well-balanced |

---

## Q1: Which Progress Indicators Are TOO PROMINENT / Distracting?

### Migration Progress Dialog (A3) — `migration-progress-dialog.html`

**Verdict: Too prominent in the live log section.**

The mockup stacks four visual layers inside a single modal:

1. **Overall progress section** (gray background `--surface2`, 6px progress bar, label + percentage) — appropriate.
2. **Per-item cards** (5 cards, each with name, status icon, 4px mini progress bar) — appropriate but dense.
3. **Live log section** with dark background (`#0d0e11`, monospace 11px text, colored log levels) — **too prominent**.
4. **Dialog actions** at the bottom.

The dark log section (`background: #0d0e11`) creates an extremely high-contrast visual block inside an otherwise light-themed dialog. In a predominantly white/light-gray UI (all other mockups use `--bg: #ffffff`), this dark block acts as a visual black hole that draws the eye away from the progress bars and item status. The log uses 5 different colors (`#c4c4c8`, `#6b6b6b`, `#8b9adf`, `#4cb782`, `#e5484d`) creating additional visual noise.

**Concrete example:** In State 1, the user sees 5 item cards with progress bars, an overall progress section, AND a 5-line colored log — all in one dialog viewport. The eye is drawn to the dark log block rather than the progress indicators.

**Recommendation:** Make the log section collapsible and default to collapsed. Use a light background (`--surface2`) instead of dark. Alternatively, show only the last 2 log lines in a muted style, with an expand option for the full log.

### SyncProgressBar (A1) — Minor concern: triple-layer density

**Verdict: Borderline too prominent in dense lists.**

Each syncing row adds three information layers below the existing row content:

1. **Phase dots** — 3 circles (6px each) showing clone → compare → apply phases.
2. **Phase label + icon + percentage + current/total** — e.g., "Cloning repository" + "30% — 3/10 objects".
3. **Progress bar** — 6px height linear bar.

The existing SyncItemRow (`SyncItemRow.tsx:82-107`) already shows a Chip with phase + current/total (e.g., "Previewing 3/10"). The mockup retains this Chip (`chip chip-info` with "Clone 3/10") AND adds the full SyncProgressBar below. This means the same information (phase + current/total) appears twice — once as a Chip and once in the progress bar header.

**Concrete example:** In the "Clone Phase" state, the row shows:
- Chip: `Clone 3/10` (line 317)
- Phase dots: 1 active, 2 pending (lines 322-326)
- Text: "Cloning repository" + "30% — 3/10 objects" (lines 328-334)
- Progress bar: 30% fill (lines 336-338)

The "3/10" value appears twice (Chip + stats text). The "clone" phase appears three times (Chip, phase dot active state, phase label text).

**Recommendation:** When SyncProgressBar is active, replace the Chip's phase/current/total text with a simpler status label (e.g., just "Syncing"). The progress bar's header already conveys the detailed information. Keep the Chip only for the item type badge (`source`/`release`).

### Factory Reset Stepper (A6) — Restart pulse animation

**Verdict: Appropriate but the pulsing indicator adds unnecessary animation.**

The restart indicator uses a pulsing dot (`animation: pulse 1.5s ease-in-out infinite`) with scale 1 → 1.3 and opacity 1 → 0.5. Combined with the spinner in the active step icon, there are two concurrent animations. For a non-dismissable dialog where the user is already waiting, two animations create mild distraction.

**Recommendation:** Remove the pulse animation from the restart indicator. The spinner in the step icon and the "Polling for server availability (attempt 3/10)" text are sufficient. The pulse adds attention-grabbing motion without adding information.

---

## Q2: Which Progress Indicators Are TOO SUBTLE / Effectively Invisible?

### ETA Countdown — Chip Form Variant (A7)

**Verdict: Too subtle.**

The chip form (`eta-countdown.html:342-347`) uses 11px font with `⏳` emoji prefix:

```html
<span class="chip warning">⏳ 23s backoff</span>
<span class="chip accent">⏳ ~30s ETA</span>
```

At 11px, this chip is smaller than the existing status Chips in `SyncItemRow.tsx:97` (which use MUI `Chip size="small"` at ~13px). The `⏳` emoji renders differently across platforms and may not convey urgency. The warning background (`--warning-subtle: rgba(245, 166, 35, 0.08)`) is only 8% opacity — barely distinguishable from the white row background.

**Concrete example:** A user looking at a sync row during rate-limit backoff would see a tiny 11px chip with 8% opacity background. In a list of 10 sync items, this chip would be effectively invisible — the user would see "Syncing" text and assume active progress, not realizing the item is actually waiting in backoff.

**Recommendation:** Do not use the chip form as the sole ETA indicator. Use the inline countdown variant (Variant 1) or the backoff progress bar (Variant 3) instead. If a chip is needed for space constraints, increase the background opacity to at least 15% and use a proper SVG clock icon instead of an emoji.

### Migration Per-Item Mini Progress Bars (A3)

**Verdict: Too subtle for pending items.**

The mini progress bars are 4px height (`mini-progress-track` in `migration-progress-dialog.html:87-93`). For pending items, the fill is `width: 0%; background: var(--surface3)` — meaning the entire 4px bar is the same color as the track background. This makes pending items look identical to "no progress bar at all."

**Concrete example:** In State 1, `owner/repo-delta` shows "Pending" text and a 4px bar that is entirely `--surface3` (#e8e8ea). On a white card background, this 4px gray line is nearly invisible. The user cannot distinguish "pending" from "not yet started" or "failed silently."

**Recommendation:** For pending items, show a faint striped or dashed pattern in the progress bar to indicate "queued" state. Alternatively, use a different visual (e.g., a small clock icon or "—" placeholder) instead of an empty progress bar.

### SyncProgressBar Phase Dots (A1)

**Verdict: Too subtle — may be invisible at 6px.**

The phase dots are 6px × 6px circles (`phase-dot` in `sync-progress-bar.html:192-205`). Three states:

| State | Background | Size |
|-------|-----------|------|
| Pending | `--surface3` (#e8e8ea) | 6px |
| Active | `--accent` (#5e6ad2), scale(1.3) → ~8px | 6px |
| Done | `--success` (#4cb782) | 6px |

At 6px, the difference between pending (#e8e8ea) and the white row background is minimal. The active dot at scale(1.3) is only ~8px — still very small. The "done" green dot at 6px may be indistinguishable from the active purple dot for users with color vision deficiencies (deuteranopia affects ~5% of males).

**Concrete example:** A user glancing at a sync row would need to focus on three 6px dots to understand which phase is active. The phase label text ("Cloning repository") already conveys this information more clearly.

**Recommendation:** Increase phase dots to at least 10px. Add a connecting line between dots (like a stepper track) to make the phase progression more visible. Consider replacing dots with numbered labels (1, 2, 3) for accessibility.

### Result Summary Badge Animation (A8)

**Verdict: Animation too subtle / easily missed.**

The badge-in animation (`result-summary.html:71-76`) lasts only 0.4s:

```css
@keyframes badge-in {
  0% { opacity: 0; transform: scale(0.8); }
  50% { transform: scale(1.05); }
  100% { opacity: 1; transform: scale(1); }
}
```

If a user is not looking at the exact row when sync completes, they will miss the animation entirely. The badge then appears as a static element with no indication that it just changed.

**Recommendation:** The animation is acceptable since the badge persists (per the design note). However, consider adding a brief background flash (e.g., 200ms yellow highlight on the parent row) to draw attention to the newly completed item, similar to how IDEs highlight changed lines.

---

## Q3: Is the Information Density Appropriate for Each Context?

### Repo Row (10 repos in a table)

**Current state:** `RepoRow.tsx` shows no progress indicator. The only active-task signal is the Stop button replacing the Sync button (`RepoRow.tsx:209-217`). An 8px status dot shows aggregated status (synced/partial/failed/not_synced).

**Spec plan:** A4 — "RepoRow 添加行内进度指示" (add inline progress indicator when active tasks exist).

**Assessment:** For a table of 10 repos, a full SyncProgressBar (A1) per row would be too dense — 10 rows × ~60px additional height = 600px of progress UI. Instead, a **mini inline indicator** is appropriate:

- A 3px progress bar at the bottom edge of the row (similar to GitHub's notification bar), OR
- A pulsing status dot (existing 8px dot with pulse animation when syncing), OR
- A thin progress strip within the status cell.

**Recommendation:** Use a 3px progress bar attached to the bottom border of the TableRow. This is visible but doesn't increase row height. Show percentage only on hover (Tooltip). This matches the pattern used by download managers in file explorer UIs.

### Sync Item Page (per-row progress)

**Current state:** `SyncItemRow.tsx:82-107` shows a Chip with phase text and current/total. No progress bar.

**Spec plan:** A3 — SyncItemRow uses SyncProgressBar to replace Chip.

**Assessment:** The A1 mockup's SyncProgressBar is appropriate for this context. Sync items are displayed as cards (not table rows), so the additional ~50px height per syncing item is acceptable. With 10 sync items, typically only 1-2 are syncing simultaneously (due to `max_concurrent_syncs` default of 2), so the total added height is ~100px — manageable.

**Recommendation:** Appropriate as designed. Apply the Chip deduplication recommendation from Q1 (don't repeat phase/current/total in both Chip and progress bar header).

### Dock Center (batch operations)

**Current state:** `DockCenterView.tsx` has a `BatchProgressDialog` component (line 25, imported from `BatchProgressDialog.tsx`). The spec says it has 106 lines with LinearProgress + completed/total + failure list.

**Spec plan:** A6 — batch aggregate progress with per-item status icons, collapsible detail, failure-only filter.

**Assessment:** The A2 mockup is well-calibrated for this context:

- **Aggregate progress** (summary + percentage + 6px bar) is always visible — appropriate for understanding overall batch status.
- **Per-item detail** is collapsible, with auto-collapse for 10+ items — appropriate for managing density.
- **Failure-only filter** in State 2 — excellent pattern for focusing on actionable items.
- **Modal dialog** blocks interaction during batch sync — appropriate since batch sync is a deliberate action.

The segmented progress fill in State 2 (`linear-gradient(90deg, var(--success) 0%, var(--success) 80%, var(--error) 80%, var(--error) 100%)`) is an excellent visual — it shows success/failure ratio at a glance without reading numbers.

**Recommendation:** Appropriate as designed. The auto-dismiss in 3s for all-completed state (State 3) may be too fast — increase to 5s or require explicit "Done" click.

### Settings Page (factory reset)

**Current state:** `SettingsView.tsx:745-801` shows a simple loading state with a restart countdown (5s fixed timer → poll for restart).

**Spec plan:** D5 — factory reset stepper with 4 steps.

**Assessment:** The A6 mockup's vertical stepper is appropriate for this context:

- Factory reset is destructive and irreversible — a modal dialog with clear steps is the right pattern.
- The 4-step stepper (stop services → remove data → clear config → restart) provides transparency about what's happening.
- Non-dismissable during execution — correct for irreversible operations.
- Per-step progress bars (4px) show sub-step progress (e.g., "3/5 tasks stopped").

The stepper replaces the current opaque loading state with meaningful progress. The density is medium — 4 steps with labels and descriptions fit in a ~400px tall dialog.

**Recommendation:** Appropriate as designed. The per-step progress text (e.g., "9/12 repos deleted") is the most valuable information — ensure it updates in real-time via SSE.

### Storage Stats Page (snapshot scanning)

**Current state:** `StorageStatsView.tsx` uses `CircularProgress` for loading (line 189) and `LinearProgress` for disk usage bars (line 144). No progress for snapshot collection.

**Spec plan:** D3 — scanning progress with per-dock progress bar.

**Assessment:** The spec mentions F4 (aggregate progress) for storage snapshots. This page already has multiple `LinearProgress` bars for disk usage (8px height, colored by threshold). Adding scan progress should use the same visual language.

**Recommendation:** Use an inline `LinearProgress variant="indeterminate"` (4px height) at the top of the dock list during scanning, with text "Scanning dock X of Y...". Do not use a modal — the user should be able to view existing stats while a rescan runs. Match the existing disk-usage bar style (6-8px height, `--accent` color).

---

## Patterns to Avoid

| # | Anti-Pattern | Found In | Why It's Bad |
|---|-------------|----------|-------------|
| 1 | **Duplicate information in Chip + progress bar** | A1 mockup | Same phase/current/total shown twice in the same row — wastes vertical space and creates visual redundancy |
| 2 | **Dark-themed log section in light-themed dialog** | A3 mockup | High-contrast dark block (#0d0e11) in a white dialog creates a visual black hole that draws attention away from progress indicators |
| 3 | **Progress bars for pending/zero-progress items** | A3 mockup (mini bars), A1 mockup (phase dots) | A 0% progress bar is indistinguishable from "no progress bar" — use a different visual (icon, dashed pattern) for pending state |
| 4 | **Animations shorter than 500ms** | A8 mockup (badge-in 0.4s) | Users not looking at the exact moment will miss the animation entirely; the element appears to have always been there |
| 5 | **Progress indicators smaller than 10px** | A1 mockup (6px phase dots), A7 mockup (11px chip text) | Below 10px, progress state changes are imperceptible without focused attention; violates WCAG 2.1 minimum target size guidance |
| 6 | **Multiple concurrent animations in one dialog** | A6 mockup (spinner + pulse) | Two simultaneous animations create visual competition without adding information |
| 7 | **Emoji as status icons** | A7 mockup (⏳ in chip) | Emoji render inconsistently across platforms/browsers; use SVG icons for reliability |

## Patterns to Follow

| # | Good Pattern | Found In | Why It Works |
|---|-------------|----------|-------------|
| 1 | **Segmented progress fill** | A2 mockup (State 2) | `linear-gradient` showing success/failure ratio in a single bar — conveys two metrics in the space of one |
| 2 | **Auto-collapse for 10+ items** | A2 mockup (State 4) | Prevents dialog from becoming a scrolling list; summary + percentage is sufficient for overview |
| 3 | **Failure-only filter** | A2 mockup (State 2) | After batch completion, showing only failures focuses user attention on actionable items |
| 4 | **Persistent inline badge** | A8 mockup (Variant A) | Result stays visible until next sync — provides history without requiring user action; superior to auto-dismissing toasts |
| 5 | **Non-dismissable dialog for irreversible operations** | A6 mockup | Prevents users from accidentally dismissing a factory reset dialog mid-operation |
| 6 | **Per-step progress text** | A6 mockup ("9/12 repos deleted") | Concrete numbers are more reassuring than a percentage bar alone — tells the user exactly what's happening |
| 7 | **Collapsible detail section** | A2 mockup, A8 mockup (Variant C) | Default to summary view, expand for details — serves both casual and power users |
| 8 | **Color-coded threshold bars** | StorageStatsView.tsx (existing) | `--primary` → `--warning` → `--error` color transitions for disk usage are already familiar to users; reuse for progress states |
| 9 | **Animation throttling** | A8 mockup (design note) | Skip animation if sync completes within 1s of previous — prevents animation fatigue on frequent syncs |
| 10 | **Retry-failed action** | A2 mockup, A3 mockup | After partial failure, offer a direct "Retry failed" button — reduces user friction for recovery |

---

## Context-Specific Recommendations Summary

| Context | Recommended Approach | Rationale |
|---------|---------------------|-----------|
| Repo row (10 repos) | 3px bottom-border progress strip + pulse on status dot | Minimal height impact; visible at a glance |
| Sync item page | A1 SyncProgressBar (inline, 6px bar) | Card layout has room; only 1-2 items sync simultaneously |
| Dock center (batch) | A2 BatchProgressDialog (modal, collapsible) | Blocking operation; aggregate + per-item detail |
| Migration | A3 modal WITHOUT dark log section | Blocking operation; log should be collapsible/light-themed |
| Factory reset | A6 vertical stepper (modal, non-dismissable) | Destructive operation; step-by-step transparency |
| ETA / backoff | A7 inline countdown (Variant 1) or backoff bar (Variant 3) | Avoid chip form; needs to be visible in dense lists |
| Result summary | A8 inline badge (Variant A) | Persistent; provides history; animation throttled |
| Storage stats scan | Inline indeterminate LinearProgress (4px) at top of dock list | Non-blocking; matches existing disk-usage bar style |
