# UX Audit: Color Consistency & Responsiveness

**Scope:** Progress Perception System mockups (A1–A8) vs. existing MUI theme (`frontend/src/theme/index.ts`)  
**Date:** 2026-10-09  
**Auditor:** Frontend UX Expert  

---

## Q1: Color System Consistency

### Color Audit Table

| Mockup | Colors Used | Matches Theme? | Issues |
|--------|-------------|----------------|--------|
| **index.html** | `--accent #5e6ad2`, `--success #4cb782`, `--error #e5484d`, `--warning #f5a623`, surfaces, text tiers | ✅ All match | Tag `.tag.review` uses `--warning-subtle` fallback `rgba(245,166,35,0.08)` — matches theme but defined as fallback, not via var() |
| **sync-progress-bar.html** | Same palette + `--success-subtle`, `--error-subtle`, `--warning-subtle` | ✅ All match | Error-state phase dot uses inline `style="background: var(--error)"` overriding `.phase-dot.active` (normally `--accent`). Intentional but creates a semantic ambiguity — "active" class implies accent. |
| **batch-aggregate-progress.html** | Same palette + segmented gradient `linear-gradient(90deg, var(--success) 0%…var(--error)…)` | ✅ Base colors match | ⚠️ Segmented gradient fill is an **ad-hoc pattern** not defined in theme. Not reusable via MUI `sx` or `styled()`. Will require custom CSS or a `LinearProgress` variant override. |
| **migration-progress-dialog.html** | Same palette + `#0d0e11` (log bg), `#c4c4c8` (log text), `#6b6b6b` (log ts), `#8b9adf` (log info) | ⚠️ **Log section breaks theme** | `#0d0e11` is NOT in theme — dark mode paper is `#0f0f10`, dark mode default is `#08090a`. Log text colors are hardcoded literals, not `theme.palette` references. In dark mode, the log section would clash with surrounding surfaces. |
| **migration-progress-dialog.html** (State 2) | Same segmented gradient as batch | ✅ Base colors match | Same ad-hoc gradient issue as batch-aggregate. |
| **factory-reset-stepper.html** | Same palette + `--warning-subtle` for restart indicator | ✅ All match | No issues. Restart pulse uses `--warning` correctly. |
| **eta-countdown.html** | Same palette + circular SVG with `var(--accent)`, `var(--warning)`, `var(--success)` strokes | ✅ All match | SVG `stroke-dasharray` values are hardcoded math (`125.6`, `37.7`, `100.5`) — correct for r=20 but not theme-tokenizable. Acceptable for SVG geometry. |
| **result-summary.html** | Same palette + `#1a1a1a` (snackbar bg), `#fff` (snackbar text) | ⚠️ **Snackbar breaks theme** | `#1a1a1a` is `text.primary` in light mode, used here as a dark background. In dark mode this would be invisible. Snackbar text `#fff` is hardcoded — should use `primary.contrastText` or `common.white`. |

### Progress Bar Color Consistency

| State | Expected Color | sync-progress-bar | batch-aggregate | migration-progress | factory-reset | eta-countdown |
|-------|---------------|-------------------|-----------------|-------------------|---------------|---------------|
| In-progress | `primary.main` (#5e6ad2) | ✅ `--accent` | ✅ `--accent` | ✅ `--accent` | ✅ `--accent` | ✅ `--accent` |
| Completed | `success.main` (#4cb782) | ✅ `--success` | ✅ `--success` | ✅ `--success` | ✅ `--success` | ✅ `--success` |
| Error | `error.main` (#e5484d) | ✅ `--error` | ✅ `--error` | ✅ `--error` | ✅ `--error` | N/A |
| Warning/backoff | `warning.main` (#f5a623) | ✅ `--warning` | N/A | N/A | ✅ `--warning` | ✅ `--warning` |

**Verdict:** Progress bar colors are **fully consistent** across all mockups and match the MUI theme palette exactly.

### Ad-Hoc Colors Not in Theme

| Color | Used In | Recommended Theme Token |
|-------|---------|------------------------|
| `#0d0e11` | migration log section background | Use `#0f0f10` (dark paper) or add `custom.logBackground` |
| `#c4c4c8` | migration log text | Add `custom.logText` or use `text.secondary` in dark mode |
| `#8b9adf` | migration log info lines | Add `custom.logInfo` or derive from `primary.light` |
| `#1a1a1a` | result snackbar background | Use `#0f0f10` (dark paper) or `text.primary` in dark mode |
| Segmented gradient | batch + migration completed-with-errors | Add a `SegmentedProgress` component or `linear-gradient` utility in theme |

---

## Q2: Responsiveness Audit

### Responsiveness Audit Table

| Mockup | Container | Breakpoints? | Narrow Screen (<600px) Behavior | Issues |
|--------|-----------|-------------|-------------------------------|--------|
| **index.html** | `max-width: 720px` | ❌ None | Cards stack vertically (flex block). Body padding `48px 24px` wastes space on mobile. | Excessive top padding on mobile. No `meta viewport` issues (viewport tag is correct). |
| **sync-progress-bar.html** | `max-width: 720px` | ✅ `@media (max-width: 700px)` collapses 2-col → 1-col | Sync-row header `justify-content: space-between` will cramp: chip + mono text on left, button on right. On <400px, button text may truncate or overflow. | ⚠️ No `flex-wrap` on `.sync-row-header`. No `overflow` handling on `.sync-row-right`. Buttons have `min-width: auto` but text could still overflow. |
| **batch-aggregate-progress.html** | `max-width: 560px` | ❌ None | Item rows use `gap: 10px` with mono font names — long repo names (`owner/very-long-repo-name`) will overflow horizontally. Dialog padding `24px` is excessive on mobile. | ⚠️ No `overflow-x: hidden` or `text-overflow: ellipsis` on `.item-name`. No mobile padding reduction. Collapse toggle is a `<div>` with `onclick` — not keyboard accessible, not a `<button>`. |
| **migration-progress-dialog.html** | `max-width: 640px` | ❌ None | Migration-item-header `justify-content: space-between` — status text and repo name will collide on narrow screens. Log lines `font-size: 11px` with `white-space` default — long log lines will overflow. | ⚠️ No `word-break` or `overflow-wrap` on log lines. No `flex-wrap` on item header. Log section `max-height: 120px` is fine but no `overscroll-behavior` for touch. |
| **factory-reset-stepper.html** | `max-width: 520px` | ❌ None | Vertical stepper layout is inherently mobile-friendly. Step icons (32px) + content gap (12px) = 44px min width — fits all screens. Step progress `flex: 1` adapts. | ✅ Best mockup for mobile. Only issue: `.countdown-text` at `24px` is large but only appears in confirmation state. |
| **eta-countdown.html** | `max-width: 520px` | ❌ None | `.row-label` has fixed `width: 120px` — wastes 30% of screen on a 400px viewport. Chip variant (Variant 4) uses `display: flex` without `flex-wrap: wrap` — chips will overflow. | ⚠️ Fixed-width label is wasteful on mobile. Chip row needs `flex-wrap: wrap`. Backoff progress track `flex: 1` adapts correctly. |
| **result-summary.html** | `max-width: 560px` | ❌ None | Summary-card-body uses `display: flex; gap: 16px` with 4 stat columns — on <400px, each column gets <80px, stat values (`18px` font) will be cramped. No `flex-wrap`. | ⚠️ Summary card stats will overflow or cramp on narrow screens. Snackbar `max-width: 400px` is fine. Sync-row badge layout is OK due to `flex: 1` on repo-name. |

### Progress Bar Width Behavior

| Mockup | Bar Width | Adaptive? | Issue |
|--------|----------|-----------|-------|
| sync-progress-bar | `width: 100%` | ✅ | None — full width of parent |
| batch-aggregate | `width: 100%` | ✅ | None |
| migration (overall) | `width: 100%` | ✅ | None |
| migration (mini per-item) | `width: 100%` | ✅ | None — adapts to item card width |
| factory-reset (step) | `flex: 1` | ✅ | None — flex grows to fill |
| eta-countdown (backoff) | `flex: 1` | ✅ | None |

### Dialog/Modal Sizing

| Mockup | Dialog Approach | maxWidth | fullWidth | Mobile? |
|--------|----------------|----------|-----------|---------|
| batch-aggregate | `.dialog-mock` (CSS div) | 560px | N/A (CSS) | ⚠️ No `fullWidth` — on mobile, 560px max with `24px` padding leaves little content area |
| migration-progress | `.dialog-mock` (CSS div) | 640px | N/A (CSS) | ⚠️ Same issue. Spec says "full-screen modal" but mockup is a fixed-width card |
| factory-reset | `.dialog-mock` (CSS div) | 520px | N/A (CSS) | ✅ Narrowest, best for mobile |
| eta-countdown | `.card` (CSS div) | 520px | N/A | ✅ OK |

**Note:** The existing `BatchProgressDialog.tsx` uses `<Dialog maxWidth="sm" fullWidth>` — this IS responsive (MUI Dialog `fullWidth` adapts to viewport). The mockups should match this pattern when implemented.

### Font Size Responsiveness

| Mockup | Font Approach | Responsive? | Issue |
|--------|--------------|-------------|-------|
| All mockups | Fixed `px` and `rem` values | ⚠️ Partial | Mockups use `0.8125rem`, `0.75rem` etc. — these scale with root font size. The **actual app** uses `clamp()` for root font size (`clamp(12px, 0.25vw + 9px, 14px)` for small mode). So rem values ARE responsive in production, but mockups don't demonstrate this. |
| sync-progress-bar | `font-size: 14px` on body | ❌ Fixed | Body font is `14px` not `0.875rem` — won't scale with root. |
| All others | `font-size: 13px` / `12px` / `11px` | ❌ Fixed px | Many font sizes are hardcoded `px`, not `rem`. Won't scale with user's font size preference. |

---

## Q3: MUI Best Practices

### Spacing Units (theme.spacing)

| Mockup | Uses theme.spacing? | Hardcoded Values | Issue |
|--------|--------------------|-----------------|-------|
| All mockups | ❌ No | `8px`, `10px`, `12px`, `14px`, `16px`, `20px`, `24px`, `32px`, `48px` | Theme spacing unit is **8px**. Hardcoded values like `10px`, `14px`, `20px` don't map to `spacing(1.25)`, `spacing(1.75)`, `spacing(2.5)` — non-standard. Should use `spacing(1)` = 8px, `spacing(1.5)` = 12px, `spacing(2)` = 16px, `spacing(3)` = 24px, `spacing(4)` = 32px. Values like `10px` and `14px` break the 8px grid. |

### Breakpoints

| Mockup | Uses Breakpoints? | Issue |
|--------|-------------------|-------|
| sync-progress-bar | ✅ One `@media (max-width: 700px)` | Should use MUI `theme.breakpoints.down('sm')` (600px) or `down('md')` (900px) in implementation. 700px doesn't match any standard MUI breakpoint. |
| All others | ❌ None | No responsive behavior defined. Implementation must add breakpoints. |

### Accessibility

| Issue | Affected Mockups | Severity | WCAG |
|-------|-----------------|----------|------|
| **No `role="progressbar"` on progress bars** | All | 🔴 Major | WCAG 1.1.1, 4.1.2 |
| **No `aria-valuenow`/`aria-valuemin`/`aria-valuemax`** | All determinate bars | 🔴 Major | WCAG 4.1.2 |
| **No `aria-label` on circular progress** | eta-countdown, batch-aggregate | 🟡 Moderate | WCAG 1.1.1 |
| **Collapse toggles are `<div onclick>`** | batch-aggregate, migration | 🔴 Major | WCAG 2.1.1 (keyboard), 4.1.2 |
| **No `aria-expanded`/`aria-controls`** on collapse | batch-aggregate | 🟡 Moderate | WCAG 4.1.2 |
| **No `aria-live="polite"` on dynamic regions** | All (progress updates, log, countdown) | 🔴 Major | WCAG 4.1.3 |
| **No `aria-current="step"` on active stepper step** | factory-reset | 🟡 Moderate | WCAG 1.3.1 |
| **Log section has no `aria-live="assertive"`** | migration | 🟡 Moderate | WCAG 4.1.3 |
| **No focus trap in dialogs** | batch, migration, factory-reset | 🟡 Moderate | WCAG 2.4.3 |
| **No keyboard ESC to close** (non-dismissable dialogs) | factory-reset (intentional) | ✅ Acceptable | Non-dismissable by design |
| **Color contrast**: `--text-tertiary #9b9b9b` on `--surface3 #e8e8ea` | All | 🟡 Moderate | Ratio ~2.8:1 — fails WCAG AA (4.5:1 for normal text). Used for labels/captions. |

---

## Q4: Visual Consistency Between Progress Patterns

### Design System Coherence

| Dimension | F1 (SyncProgressBar) | F2 (Factory Reset Stepper) | F4 (Batch Aggregate) | F3 (Migration Dialog) | Consistent? |
|-----------|----------------------|---------------------------|---------------------|----------------------|-------------|
| **Progress bar height** | 6px | 4px (step) | 6px | 6px (overall) + 4px (mini) | ⚠️ Two standards: 6px for primary, 4px for secondary. Theme default is 3px. |
| **Bar border-radius** | 99px | 99px | 99px | 99px | ✅ Consistent |
| **Bar transition** | `width 300ms ease-out` | `width 0.3s ease` | `width 0.3s ease` | `width 0.3s ease` | ✅ Consistent (300ms = 0.3s) |
| **Spinner** | N/A | 14px, 0.8s linear | 20px (SVG), 1.5s | 14px, 0.8s linear | ⚠️ Two spinner sizes (14px, 20px) and two durations (0.8s, 1.5s). The 1.5s SVG spinner in batch uses `stroke-dasharray` animation, not CSS border-spin. |
| **Pulse animation** | N/A | `1.5s ease-in-out` | N/A | N/A | ✅ Matches `StatusDot` (1.5s) |
| **Check icon** | 16px | 14px | 16px (item) / 20px (title) | 14px | ⚠️ Four different check icon sizes |
| **Error icon** | 16px | N/A | 16px (item) / 20px (title) | N/A | ✅ Consistent between F1 and F4 |
| **Color semantics** | accent=active, success=done, error=fail | Same | Same | Same | ✅ Fully consistent |
| **Chip style** | 99px radius, 2px 8px padding | N/A | N/A | N/A | ✅ Matches MuiChip override |
| **Button style** | 6px radius, 4px 10px padding | 6px radius, 6px 16px padding | 6px radius, 6px 16px padding | 6px radius, 6px 16px padding | ⚠️ F1 uses `4px 10px` (matches MuiButton override), others use `6px 16px` (larger). Inconsistent button padding. |
| **Card/dialog radius** | 6px | 6px | 6px | 6px | ✅ Consistent (matches theme) |
| **Shadow** | N/A | `0 4px 24px rgba(0,0,0,0.08)` | `0 4px 24px rgba(0,0,0,0.08)` | `0 4px 24px rgba(0,0,0,0.08)` | ✅ Consistent shadow on dialogs |

### Animation Consistency

| Animation | Duration | Easing | Used In | Spec Says |
|-----------|----------|--------|---------|-----------|
| Progress fill | 300ms | ease-out | All mockups | `transition: transform 0.3s ease-out` |
| Spinner | 800ms | linear | F2, F3 | Not specified |
| SVG spinner | 1.5s | linear (rotate) | F4 | Not specified |
| Pulse | 1.5s | ease-in-out | F2 (restart indicator) | Not specified |
| Shake | 400ms | ease | F1 (error) | Not specified |
| Badge-in | 400ms | ease | F8 (result) | Not specified |
| Count-up | 300ms | ease | F8 (result) | "1s animation" per spec |
| Indeterminate | 1.5s | ease-in-out | F1 | Not specified |
| Card hover | 120ms | ease | F1 (sync-row) | Not specified |

**Issues:**
1. ⚠️ Spec says `transition: transform 0.3s ease-out` but all mockups animate `width`, not `transform`. This is a **spec-mockup mismatch**. Animating `transform` is more performant (GPU-accelerated) but requires a different progress bar implementation (scaleX on a full-width fill).
2. ⚠️ CountUp animation: spec says "1s animation" but mockup uses `0.3s`. Mismatch.
3. ⚠️ Two different spinner implementations: CSS border-spin (14px, 0.8s) and SVG rotate (20px, 1.5s). Should standardize on one approach.
4. ✅ Progress fill transition is consistent across all mockups (300ms ease-out).

---

## Per-Mockup Recommendations

### 1. sync-progress-bar.html (A1)

- **Color:** Add `aria-label` to the progress bar: `role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}`.
- **Responsive:** Add `flex-wrap: wrap` to `.sync-row-header` and `.sync-row-right`. Add `overflow: hidden; text-overflow: ellipsis` to `.mono` for long branch names.
- **Spacing:** Replace `10px` gaps with `8px` (spacing(1)) or `12px` (spacing(1.5)). Replace `14px` icon with `16px`.
- **Animation:** The indeterminate keyframe animation has a bug — `100% { margin-left: 100% }` should be `100% { margin-left: 100% }` but the `50%` also sets `100%`, meaning the bar sits at the right edge for 50% of the cycle. Use MUI's built-in indeterminate animation instead.
- **Button padding:** Align with other mockups — use `6px 16px` or update all to `4px 10px` to match MuiButton override.

### 2. batch-aggregate-progress.html (A2)

- **Color:** The segmented gradient fill is creative but not reusable. Implement as a custom `LinearProgress` variant or a `SegmentedProgress` component in the theme.
- **Responsive:** Add `text-overflow: ellipsis; overflow: hidden; white-space: nowrap` to `.item-name`. Add `flex-wrap: wrap` to `.dialog-actions`.
- **Accessibility:** Convert `.collapse-toggle` from `<div onclick>` to `<button>` with `aria-expanded` and `aria-controls`. Add `role="progressbar"` to `.progress-track`.
- **Spacing:** `10px` gap → `8px` or `12px`. `24px` dialog padding → `spacing(3)`.

### 3. migration-progress-dialog.html (A3)

- **Color:** Replace `#0d0e11` log background with `#0f0f10` (dark paper) or a theme token. Replace hardcoded log text colors with theme palette references. In dark mode, the log section should use `background.default` not a hardcoded dark.
- **Responsive:** Add `word-break: break-all` or `overflow-wrap: break-word` to `.log-line`. Add `flex-wrap: wrap` to `.migration-item-header`. Reduce dialog padding on mobile: `@media (max-width: 600px) { .dialog-mock { padding: 16px; } }`.
- **Accessibility:** Add `aria-live="polite"` to the log section. Add `role="progressbar"` to both overall and mini progress tracks.
- **Spacing:** Standardize mini bar height — `4px` is fine but document it as a "secondary" variant vs the `6px` "primary" variant.

### 4. factory-reset-stepper.html (A6)

- **Color:** No issues — fully consistent.
- **Responsive:** Best mockup for mobile. Consider reducing step icon size to `28px` on mobile via breakpoint.
- **Accessibility:** Add `aria-current="step"` to the active step. Add `role="progressbar"` to `.step-progress-track`. Add `aria-label` to the spinner.
- **Spacing:** `20px` step padding-bottom → `spacing(2.5)` (non-standard) or `spacing(2)` = 16px. `32px` icon → keep (power of 2 × 4).

### 5. eta-countdown.html (A7)

- **Color:** No issues — fully consistent.
- **Responsive:** Remove fixed `width: 120px` on `.row-label` — use `min-width: 0` and `flex-shrink: 0` with `max-width`. Add `flex-wrap: wrap` to the chip variant container (Variant 4).
- **Accessibility:** Add `role="timer"` or `role="status"` with `aria-live="polite"` to countdown elements. Add `aria-label` to circular progress SVGs.
- **Spacing:** `14px` circular wrapper gap → `spacing(1.75)` (non-standard) or `16px` = spacing(2).

### 6. result-summary.html (A8)

- **Color:** Replace `#1a1a1a` snackbar background with `#0f0f10` (dark paper). Replace `#fff` with `common.white` or `primary.contrastText`.
- **Responsive:** Add `flex-wrap: wrap` to `.summary-card-body`. On narrow screens, stats should wrap to 2×2 grid. Add `@media (max-width: 400px)` to reduce stat font size.
- **Accessibility:** Add `role="status"` with `aria-live="polite"` to the result badge. The badge-in animation should respect `prefers-reduced-motion`.
- **Animation:** Count-up duration `0.3s` doesn't match spec's "1s". Align to spec or update spec.

### 7. index.html

- **Responsive:** Reduce body padding on mobile: `@media (max-width: 600px) { body { padding: 24px 16px; } }`.

---

## Summary of Design System Gaps

### Critical Gaps (Must Fix Before Implementation)

| # | Gap | Impact | Recommendation |
|---|-----|--------|----------------|
| 1 | **No accessibility attributes on any progress bar** | Screen readers cannot announce progress | Add `role="progressbar"`, `aria-valuenow/min/max` to all determinate bars. Add `aria-label` to indeterminate bars. |
| 2 | **No `aria-live` on dynamic regions** | Screen readers won't announce progress updates, log lines, or countdown changes | Add `aria-live="polite"` to progress text, log sections, and countdown displays. |
| 3 | **Collapse toggles are not keyboard-accessible** | Keyboard users cannot expand/collapse details | Convert `<div onclick>` to `<button>` with `aria-expanded`/`aria-controls`. |
| 4 | **Migration log section uses off-theme colors** | Dark mode inconsistency, maintenance burden | Replace `#0d0e11` with `#0f0f10`. Replace log text literals with theme tokens. |
| 5 | **Result snackbar uses off-theme background** | Dark mode invisibility | Replace `#1a1a1a` with `#0f0f10` or `background.default` (dark). |
| 6 | **Spec-mockup animation mismatch** | Implementation ambiguity | Spec says `transform 0.3s` but mockups use `width 0.3s`. Update spec to `width` (simpler) or update mockups to `transform` (more performant). Align CountUp duration (spec: 1s, mockup: 0.3s). |

### Moderate Gaps (Should Fix)

| # | Gap | Impact | Recommendation |
|---|-----|--------|----------------|
| 7 | **Progress bar height inconsistency** | Three heights: 3px (theme), 4px (mini/step), 6px (primary). No documented standard. | Define two variants in theme: `LinearProgress` default 3px (existing), `LinearProgress` "thick" 6px via `sx={{ height: 6 }}`. Document 4px as "mini" for per-item bars. |
| 8 | **Non-standard spacing values** | `10px`, `14px`, `20px` don't fit 8px grid | Map to nearest grid value: `10px→8px`, `14px→16px`, `20px→16px` or `24px`. |
| 9 | **No responsive breakpoints in 5 of 7 mockups** | Unknown mobile behavior | Add `theme.breakpoints.down('sm')` rules for: dialog padding, stat grid wrapping, label width, log word-break. |
| 10 | **Two spinner implementations** | Visual inconsistency, maintenance burden | Standardize on MUI `CircularProgress` component. Use `size={14}` for inline, `size={20}` for dialog titles. |
| 11 | **Button padding inconsistency** | F1 uses `4px 10px`, others use `6px 16px` | Align all to MuiButton override (`4px 10px`) or update override to `6px 16px`. The theme override says `4px 10px` — mockups should match. |
| 12 | **Check icon size inconsistency** | 14px, 16px, 20px — three sizes | Standardize: 16px for inline, 20px for dialog titles. Use MUI `CheckCircle`/`Check` icon with `fontSize="small"` (20px) or `fontSize="inherit"`. |
| 13 | **No `prefers-reduced-motion` support** | Accessibility issue for motion-sensitive users | Add `@media (prefers-reduced-motion: reduce)` to disable shake, pulse, badge-in, count-up, indeterminate animations. |
| 14 | **Text contrast: `--text-tertiary` on surfaces** | `#9b9b9b` on `#e8e8ea` = ~2.8:1 (fails WCAG AA 4.5:1) | Use `--text-secondary` (#6b6b6b, ~4.6:1 on surface3) for caption-level text, or darken `--text-tertiary` to `#8b8b8b` (~3.3:1, still fails — use `#7b7b7b` for ~4.0:1, or `--text-secondary`). |

### Low Priority Gaps (Nice to Have)

| # | Gap | Impact | Recommendation |
|---|-----|--------|----------------|
| 15 | **No dark mode mockups** | Dark mode behavior is untested | Create dark mode variants of at least sync-progress-bar and migration-progress-dialog. |
| 16 | **Segmented gradient not reusable** | Each implementation would hand-craft the gradient | Create a `SegmentedProgressBar` component or add a `variant="segmented"` to the theme's `LinearProgress` override. |
| 17 | **700px breakpoint doesn't match MUI** | Non-standard breakpoint | Use MUI's `sm` (600px) or `md` (900px) breakpoint instead. |
| 18 | **Font sizes in px not rem** | Won't scale with user font size preference | Convert `14px`→`0.875rem`, `13px`→`0.8125rem`, `12px`→`0.75rem`, `11px`→`0.6875rem` in implementation. |

---

## Existing Component Alignment

| Existing Component | Mockup Alignment | Gap |
|-------------------|-----------------|-----|
| **StatusDot** (`shared/StatusDot.tsx`) | ✅ Mockups use same color semantics: `synced=success`, `syncing=primary`, `error=error`, `pending=warning`, `idle=text.disabled`. Pulse animation `1.5s` matches. | None — fully aligned. |
| **BatchProgressDialog** (`BatchProgressDialog.tsx`) | ✅ Mockup A2 explicitly extends this component. Same `LinearProgress` + `completed/total` + failure list pattern. | Mockup adds per-item icons, collapsible details, segmented gradient — these are new features not in existing component. |
| **ConnectionBanner** (`ConnectionBanner.tsx`) | ✅ Uses `Alert` with `severity` prop — mockups use same severity semantics. `CircularProgress size={20}` matches batch-aggregate's 20px SVG spinner. | None — aligned. |
| **MuiLinearProgress** (theme override) | ⚠️ Theme sets `height: 3` but all mockups use `6px` or `4px`. | Either update theme default to `6px` or use `sx={{ height: 6 }}` per-instance. The 3px default is for disk usage bars; sync progress needs thicker bars. |
| **MuiDialog** (theme override) | ✅ Theme sets `maxWidth="sm" fullWidth` — matches `BatchProgressDialog` pattern. | Mockups use CSS `.dialog-mock` with fixed `max-width` — implementation should use `<Dialog fullWidth maxWidth="sm">` to match theme. |
| **MuiButton** (theme override) | ⚠️ Theme sets `padding: '4px 10px'` but most mockup buttons use `6px 16px`. | Align mockup button padding to `4px 10px` or update theme override. |

---

## Conclusion

The mockups demonstrate **strong color palette consistency** — all 7 mockups use identical CSS custom properties that map 1:1 to the MUI theme palette. This is excellent work. However, there are two color violations (migration log section, result snackbar) that introduce off-theme hardcoded colors.

The **responsiveness is the weakest area** — 5 of 7 mockups have no breakpoints, several have overflow risks on narrow screens, and font sizes are in `px` rather than `rem`. The factory-reset stepper is the only mockup that is inherently mobile-friendly due to its vertical layout.

**Accessibility is the most critical gap** — no `role="progressbar"`, no `aria-live` regions, and keyboard-inaccessible collapse toggles. These must be addressed in implementation.

The **animation system is mostly consistent** (300ms ease-out for progress fills, 1.5s for pulse) but has a spec-mockup mismatch on `transform` vs `width` and CountUp duration.

**Recommendation:** Fix all 6 critical gaps before implementation begins. Address moderate gaps during implementation. The existing components (StatusDot, BatchProgressDialog, ConnectionBanner) are well-aligned and serve as good reference patterns.
