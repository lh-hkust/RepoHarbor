# v0.10.0 P1 UX 修复规格

> Capability: `ux-0-10-0`
> 35 项 P1 验收场景，按模块 M1-M6 组织

---

## M1 — 同步项管理（6 项）

### M1-P1-1: Drawer Tab full-width [ALREADY IMPLEMENTED]

**Behavior:**
- `RepositoryView.tsx` drawer Tabs component has `variant="fullWidth"`.
- Three tabs (sync items / task history / config snapshot) are evenly distributed across drawer width.
- **Verified**: Already implemented in current codebase. Skip in Build phase.

### Scenario: A1

When user opens repository drawer, drawer Tabs are evenly distributed across full width and Tabs component has variant="fullWidth".

### M1-P1-2: Drawer status uses StatusCell [ALREADY IMPLEMENTED]

**Behavior:**
- Drawer task list status column uses `StatusCell` component (icon + color).
- Consistent with standalone task page status display.
- No plain text Chip for status.
- **Verified**: Already implemented in current codebase. Skip in Build phase.

### Scenario: A2

When user views task history in drawer, status column uses StatusCell component (icon + color) and display is consistent with standalone task page.

### M1-P1-3: Status dot 6-color mapping

**Behavior:**
- All status dot locations use shared `StatusDot` component.
- 6-color mapping: success=green, failed=red, running=blue, pending=orange, cancelled=gray, interrupted=purple.
- No inline dots in `SyncItemTableRow.tsx:144` or `SyncItemRow`.
- `SyncItemTableRow.tsx:144` still has inline 3-color dot — must replace with StatusDot.
- StatusDot.tsx currently uses old status names (synced/syncing/error/pending/idle) — must update to new names (success/failed/running/pending/cancelled/interrupted).

### Scenario: A3

When sync item status is running, status dot shows blue (or spinning animation) distinct from not_synced (gray), cancelled shows gray, interrupted shows purple, and all status dot locations use shared StatusDot component.

### M1-P1-4: Batch operation progress

**Behavior:**
- Batch pause/resume uses `BatchProgressDialog` to display per-item progress.
- Uses `Promise.allSettled` instead of `Promise.all` for partial success.
- Failed items list and retry button shown on partial failure.
- Three-tier display strategy based on elapsed time:
  - < 2 seconds: Inline Snackbar with CircularProgress (24px), auto-dismiss on completion.
  - 2-10 seconds: Modal dialog with LinearProgress bar only (no per-item list).
  - > 10 seconds: Full modal with per-item list + progress bar.
- Start with Snackbar; if 2s elapse without completion, upgrade to modal.
- Cancel button in modal allows aborting remaining queued items (with confirmation).
- Retry button is primary (contained) action on partial failure; Close is secondary (outlined).
- Progress bar color: green at 100% completion (not orange). Alert below handles failure communication.

### Scenario: A4

When user batch pauses/resumes multiple sync items, BatchProgressDialog shows per-item progress for slow operations, uses Promise.allSettled for partial success, failed items list with retry button shown on partial failure, fast operations (<2s) use inline Snackbar, and Cancel button available to abort remaining items.

### M1-P1-5: AddSyncItemModal stepped form

**Behavior:**
- Form split into Stepper steps (not collapsible Sections).
- Steps adapt to item type: Source=3 steps (basic info -> filter config -> destination), Release=4 steps (basic info -> filter config -> advanced settings -> destination).
- Each step has validation before allowing "Next" (URL format, required fields).
- Stepper header: only completed steps (checkmark) and current step are clickable. Pending steps are non-interactive.
- "Back" button returns to previous step without data loss.
- "Cancel" button confirms before discarding if any data has been entered.
- Error state on step shows inline validation messages (red text below field, red border on input).
- No modal-in-modal nesting for destination selection.

### Scenario: A5

When user adds Release type sync item, form uses 4-step Stepper (basic info -> filter config -> advanced -> destination), each step validates before Next, pending steps non-clickable, Cancel confirms before discarding, and no single-page long form or modal-in-modal nesting.

### M1-P1-6: TaskHistoryView type column

**Behavior:**
- Independent "Type" column added to task history table.
- Type displayed via Chip component (sync/migrate/verify).
- Supports filtering by type.

### Scenario: A6

When user views standalone task history page, table has independent Type column with Chip and supports type filtering.

---

## M2 — 渡口管理与拖拽（5 项）

### M2-P1-1: Dock icons distinguishable

**Behavior:**
- `getDockIconText` uses first+last character combination (e.g., "myrepo" -> "my", "mytest" -> "mt").
- HSL color wheel for even color distribution based on full name hash.
- HSL hue range avoids clashing with status colors: skip red (0-15), green (95-145), blue (200-230), purple (260-280). Use hues 15-75 (warm), 165-195 (teal), 285-345 (magenta).
- Never falls back to generic icon — always shows text-based avatar with color.
- `DockBar` icons distinguishable for same-first-letter docks.
- Algorithm: (1) first+last char; (2) HSL color from name hash (safe hue range); (3) never fallback to generic icon.

### Scenario: A7

When two docks share same first character, icons use first+last char combo with HSL color differentiation (safe hue range avoiding status colors) and different docks always show different icons/colors.

### M2-P1-2: DragOverlay consistent

**Behavior:**
- `colorHash` and `getDockIconText` extracted as shared utility functions.
- DragOverlay uses same color/icon logic as DockBar.
- No hardcoded `primary.main` or `charAt(0)` in DragOverlay.

### Scenario: A8

When user drags dock block, DragOverlay uses same colorHash and getDockIconText as DockBar and no hardcoded primary.main or charAt(0).

### M2-P1-3: Drag conflict details

**Behavior:**
- Conflict dialog has two modes based on API response:
  - Mode A (API returns file list): Display path comparison table (source path vs target path) for each conflicting file.
  - Mode B (API returns no file list): Show generic conflict message with source and target dock paths only.
- Four options with clear, non-overlapping descriptions:
  - "Skip conflicting files" = move non-conflicting files, skip conflicting ones.
  - "Move config only" = move nothing, just update dock assignment (no files moved).
  - "Overwrite existing files" = replace all existing files in target (warning text + red Alert).
  - "Cancel" = abort the drag operation entirely.
- "Apply to all conflicts" checkbox when multiple items conflict.
- Default selection is "skip" instead of "overwrite".
- Overwrite option has MUI Alert severity="error" with 13px font size and warning icon.

### Scenario: A9

When drag conflict occurs, dialog shows conflict path comparison table (if API provides file list) or dock path summary, four non-overlapping options, overwrite has red Alert warning, "Apply to all" checkbox for batch conflicts, and default selection is skip.

### M2-P1-4: SortableDockList resolved

**Behavior:**
- Delete dead code `SortableDockList.tsx` (204 lines, never imported).
- Integrate path conflict detection (`detectPathOverlaps`) display into `DockListView`.
- `DockListView` shows conflict indicators inline when `detectPathOverlaps` returns results.

### Scenario: A10

When DockListView renders, SortableDockList dead code is deleted, detectPathOverlaps results visible inline in dock list, and no orphaned dead code files.

### M2-P1-5: Dock total size shown

**Behavior:**
- `SortableDockRow` ListItemText displays total storage size.
- Size from backend `total_size` field.

### Scenario: A11

When user views dock management page, dock cards show total storage size from backend total_size field.

---

## M3 — 仓库管理与身份策略（4 项）

### M3-P1-1: Cross-platform repo distinguishable

**Behavior:**
- Unified `RepoLabel` component (platform icon + owner/repo + optional hostname).
- All display locations use `RepoLabel` instead of plain `owner/repo`.

### Scenario: A12

When same owner/repo on different platforms, all display locations show platform identifier and uses unified RepoLabel component.

### M3-P1-2: URL validation enhanced

**Behavior:**
- URL structure validation (pathname at least 2 segments).
- Length limit (2048 characters).
- Hostname legitimacy check.
- Platform pre-detection on frontend.

### Scenario: A13

When user enters invalid URL (spaces, SSH, over 2048 chars, bad hostname), form shows validation error and URL structure validated before submit.

### M3-P1-3: Self-hosted GitLab config

**Behavior:**
- Settings page provides "self-hosted GitLab instances" configuration.
- Unknown platform host prompts "Add as self-hosted GitLab?".
- After adding, host correctly identified as GitLab platform.

### Scenario: A14

When user adds repo from unknown GitLab host, prompted to add as self-hosted GitLab and settings page provides GitLab instances config.

### M3-P1-4: InteractiveUrl truncation [ALREADY IMPLEMENTED]

**Behavior:**
- `InteractiveUrl` accepts `maxWidth` prop.
- URL text truncation (overflow hidden, textOverflow ellipsis, whiteSpace nowrap).
- Tooltip shows full URL.
- **Verified**: Already implemented in current codebase (`InteractiveUrl.tsx` has maxWidth/overflow/textOverflow/Tooltip). Skip in Build phase.

### Scenario: A15

When URL exceeds container width, text truncates with ellipsis, Tooltip shows full URL, and layout not broken.

---

## M4 — 布局、导航与主题（4 项）

### M4-P1-1: Page top spacing unified

**Behavior:**
- `PageContainer` sets `pt: { xs: 2, sm: 3 }, pb: { xs: 3, sm: 4 }` uniformly.
- Per-page `pt` settings removed.

### Scenario: A16

When user navigates between pages, top-to-content spacing is consistent, PageContainer sets uniform pt/pb, and no per-page pt overrides.

### M4-P1-2: Sidebar logical grouping

**Behavior:**
- Navigation items grouped with dividers.
- Order: Core (Overview -> Repository -> Sync Config -> Task History) -> Management (Dock) -> Analysis (Storage Stats) -> System (Settings).

### Scenario: A17

When sidebar renders, items grouped with dividers and order is Core then Management then Analysis then System.

### M4-P1-3: Theme save unified (instant visual + debounced API save)

**Behavior:**
- Theme mode and custom colors use same save mechanism: instant visual change + 300ms debounced API save.
- Visual color change is instant (on input/change event) — no debounce on visual.
- API save call is debounced at 300ms to prevent rapid calls during color picker dragging.
- On save failure mid-drag: do NOT rollback visual color. Show non-blocking error Snackbar with "Retry" action. Buffer the failed save.
- On save failure after drag release: rollback to last saved value + show error Snackbar.
- No manual Save button for theme settings.
- All theme colors use MUI theme palette tokens, not hardcoded hex values.

### Scenario: A18

When user toggles theme mode or changes custom colors, visual changes instantly, API save debounced at 300ms, mid-drag failure shows retry Snackbar without visual rollback, post-drag failure rolls back with error, and no manual Save button.

### M4-P1-4: ConnectionBanner robust

**Behavior:**
- ConnectionBanner uses non-fixed positioning (relative or flex natural).
- No hardcoded 48px height compensation.
- Content doesn't jump on banner show/hide.

### Scenario: A19

When ConnectionBanner shows or hides, uses non-fixed positioning, no hardcoded 48px compensation, and content does not jump.

---

## M5 — 安装器与桌面启动（8 项）

### M5-P1-1: Wizard follow-up guidance

**Behavior:**
- Completion step shows "View Quick Start" docs link.
- "Learn how to add repositories" guidance.
- Installation path display.

### Scenario: A20

When wizard completion step renders, shows quick start docs link, how-to-add-repos guidance, and installation path display.

### M5-P1-2: Linux .desktop no terminal

**Behavior:**
- `.desktop` file sets `Terminal=false`.

### Scenario: A21

When user launches via .desktop file, no terminal window opens and Terminal=false in .desktop.

### M5-P1-3: Tray auto-start toggle

**Behavior:**
- Tray menu includes "Auto-start on boot" checkbox.
- Toggling calls `autostart.rs` enable/disable interface.

### Scenario: A22

When user right-clicks tray icon, menu includes Auto-start on boot checkbox and toggling calls autostart enable/disable.

### M5-P1-4: First-launch notification localized

**Behavior:**
- Notification message selected based on settings `language` field.
- No hardcoded English.

### Scenario: A23

When first-launch notification appears with non-English setting, message uses user language setting and not hardcoded English.

### M5-P1-5: Installer language selection

**Behavior:**
- Inno Setup `[Languages]` section added.
- Supports at least Chinese and English.

### Scenario: A24

When user runs installer, language selection shown (Chinese and English) and installer UI uses selected language.

### M5-P1-6: Update shows changelog

**Behavior:**
- Detects update vs first install via HKCU registry key (not HKLM — per-user install).
- Update: "View Changelog" option; First install: "View README".
- CHANGELOG.md included in package.
- Inno Setup `[CustomMessages]` section for bilingual changelog/README labels.
- Changelog displayed in installer's post-install page via `TNewMemoRichEdit`.

### Scenario: A25

When updating existing installation (HKCU key exists), View Changelog option offered, first install shows View README, CHANGELOG.md included in package, and [CustomMessages] provides bilingual labels.

### M5-P1-7: Port conflict notification

**Behavior:**
- System notification sent when port binding fails.
- Two sub-scenarios:
  - Fallback port found: Notification says "Port 8427 in use, using port {fallback}".
  - All ports failed: Notification says "Cannot bind to any port, server not started" with troubleshooting hint.
- Notification includes suggested action per sub-scenario.

### Scenario: A26

When port 8427 binding fails, system notification sent to user. If fallback port found, notification says "using port {fallback}". If all ports failed, notification says "server not started" with troubleshooting hint.

### M5-P1-8: Tray failure fallback

**Behavior:**
- Browser auto-opens to app homepage (`http://localhost:8427`) when tray creation fails.
- Browser opens only after port binding succeeds (not before).
- 3-second delay with cancel notification before browser opens: "Tray unavailable — opening browser in 3s. Click to cancel."
- System notification informs user tray unavailable.
- Headless mode: browser open is skipped (no display available).
- Once-per-session: browser opens at most once even if tray retry fails.
- Setting in Settings → Desktop: "Open browser when tray fails" toggle (on by default).

### Scenario: A27

When tray creation fails, 3-second cancel notification shown, browser auto-opens to app homepage (after port binding success, non-headless, once per session) unless cancelled, and system notification informs user tray unavailable.

---

## M6 — 设置、缓存与通知（8 项）

### M6-P1-1: Cache cleanup transparent [PARTIALLY IMPLEMENTED]

**Behavior:**
- Storage Stats page (`/storage` route) shows "last cache cleanup time".
- `cache_ttl_days` help text explains cleanup timing.
- Background scheduled cleanup task already exists (`snapshot.rs:267-310`). **Verified implemented.**
- Remaining: Storage Stats page must display last cache cleanup time and cache_ttl_days help text.

### Scenario: A28

When user views storage stats page, last cache cleanup time displayed and cache_ttl_days has help text explaining cleanup timing.

### M6-P1-2: Webhook configured status [ALREADY IMPLEMENTED]

**Behavior:**
- When `webhook_configured` is true, placeholder shows "已配置（输入新 URL 覆盖）".
- New URL submission overwrites old value.
- **Verified**: Already implemented in `SettingsView.tsx:1718` (conditional placeholder). Skip in Build phase.

### Scenario: A29

When webhook configured and user opens settings, placeholder shows configured status and user can tell webhook is configured.

### M6-P1-3: LLM Key configured status

**Behavior:**
- When `llm_api_key_set` is true, placeholder shows "已设置（输入新值覆盖）".
- New value submission overwrites old value.
- "Remove" button next to configured badge to clear the stored value.
- `frontend/src/domain.ts` must add `llm_api_key_set: boolean` field (backend already returns it).
- `SettingsView.tsx:1684` LLM Key placeholder currently not conditional — must add conditional logic.

### Scenario: A30

When LLM API key set and user opens settings, placeholder shows key set status, user can tell key is set, and Remove button available to clear the key.

### M6-P1-4: Notification component deduplicated

**Behavior:**
- Shared `NotificationList` component extracted.
- `NotificationPage` and `NotificationDrawer` serve as container wrappers.
- No duplicated helper functions.

### Scenario: A31

When NotificationPage and NotificationDrawer render, both use shared NotificationList component and no duplicated helper functions.

### M6-P1-5: Notification grouping

**Behavior:**
- Notifications grouped by date (Today/Yesterday/Earlier).
- Date header (MUI ListSubheader or Divider + Typography) before each group.
- Type-filter uses filter chips in secondary row (multi-select, not single-select).
- "All Types" chip clears all other selections when activated.
- Active chips filled with primary color, inactive chips outlined.
- Unread dot has aria-label="Unread" for accessibility (not color-only).

### Scenario: A32

When notification list renders, grouped by date (Today/Yesterday/Earlier) with ListSubheader headers, multi-select type-filter chips available in secondary row with "All Types" chip, and unread indicators accessible to screen readers.

### M6-P1-6: Notification pagination

**Behavior:**
- "Load More" button at list bottom (not infinite scroll — explicit user action preferred).
- API `limit`/`offset` parameters for pagination.
- New items appended to list end.
- Button shows loading spinner while fetching.

### Scenario: A33

When user has over 50 notifications and scrolls to bottom, Load More button triggers next page load via API limit/offset, new items appended to list end with loading spinner.

### M6-P1-7: Clear All unread protection

**Behavior:**
- Unread count warning in confirmation dialog.
- Three action buttons (no redundant radio group): "Cancel" (text), "Keep unread, clear read (N)" (outlined), "Clear all (N)" (contained, color="error").
- "Clear all" only executes after clicking the danger button.
- Backend `delete_all_notifications` must support `read_only` query parameter (currently at `routes/notifications.rs:120-138` — does not support `read_only` filter). Backend change required.

### Scenario: A34

When user clicks Clear All with unread items, dialog shows unread count warning, three action buttons available (Cancel / Keep unread clear read / Clear all), and backend supports read_only filter for delete_all_notifications.

### M6-P1-8: max_concurrent_release_syncs UI

**Behavior:**
- Numeric input field in Sync Settings area.
- Displayed alongside `max_concurrent_syncs`.
- Validation 1-100.
- Save button disabled when validation errors exist.
- Explanatory text.
- `frontend/src/domain.ts` must add `max_concurrent_release_syncs: number` field (backend already returns it).

### Scenario: A35

When user opens sync settings, sees max_concurrent_release_syncs numeric input with validation 1-100, Save button disabled on invalid input, and domain.ts includes the field.
