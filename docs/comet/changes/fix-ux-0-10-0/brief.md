# fix-ux-0-10-0 — v0.10.0 P1 UX 审计修复

# Outcome

修复 UX 审计报告（v0.7.0）中标记为 v0.10.0 路标的全部 35 个 P1 项，覆盖 6 个模块：同步项管理 (M1)、渡口管理 (M2)、仓库管理 (M3)、布局与主题 (M4)、安装器与桌面 (M5)、设置与通知 (M6)。

# Scope

## Source coverage

Source: UX audit reports under `D:\GitRepo\l00511986\RepoHarbor-audit\docs\audit\`.

| Source document | Coverage |
|---|---|
| `ux-audit-v0.7.0-overview.zh-CN.md` | complete — milestone planning, issue statistics |
| `ux-audit-v0.7.0-m1-sync-items.zh-CN.md` | complete — all M1 P1 items |
| `ux-audit-v0.7.0-m2-dashboard.zh-CN.md` | complete — all M2 P1 items |
| `ux-audit-v0.7.0-m3-repository.zh-CN.md` | complete — all M3 P1 items |
| `ux-audit-v0.7.0-m4-dock.zh-CN.md` | complete — all M4 P1 items |
| `ux-audit-v0.7.0-m5-settings.zh-CN.md` | complete — all M5 P1 items |
| `ux-audit-v0.7.0-m6-global.zh-CN.md` | complete — all M6 P1 items |

### M1 Sync Items & Task History (6 items)

- **M1-P1-1**: Drawer Tab not full-width — `RepositoryView.tsx:541-547`
  - Tabs component lacks `variant="fullWidth"`, three tabs are left-aligned with uneven widths.
  - Fix: Add `variant="fullWidth"` to `<Tabs>`.
  - **Status: ALREADY IMPLEMENTED** — verified in current codebase. Skip in Build.

- **M1-P1-2**: Drawer task status display inconsistent — `RepositoryView.tsx:798` vs `StatusCell.tsx`
  - Drawer uses plain text Chips while standalone page uses StatusCell (icon + color).
  - Fix: Use StatusCell component in drawer task list.
  - **Status: ALREADY IMPLEMENTED** — verified in current codebase. Skip in Build.

- **M1-P1-3**: Status dot color coverage incomplete — `SyncItemTableRow.tsx:128`, `SyncItemRow.tsx:222`
  - Inline dots only map 3 states (success/failed/other). Running shows as gray, indistinguishable from not_synced.
  - Fix: Replace inline dots with shared StatusDot component (6-color mapping: success/failed/running/pending/cancelled/interrupted).
  - StatusDot.tsx uses old status names — must update to new names.

- **M1-P1-4**: Batch operations lack per-item progress — `SyncItemManagementView.tsx:140-158`, `SyncItemListView.tsx:132-150`
  - Uses `Promise.all` with only CircularProgress on button. BatchProgressDialog exists but unused.
  - Fix: (1) Introduce BatchProgressDialog; (2) Switch to `Promise.allSettled`; (3) Show failed items + retry.

- **M1-P1-5**: AddSyncItemModal form too long — `AddSyncItemModal.tsx:535-1080`
  - ~545 lines of JSX, flat layout, modal-in-modal for destination.
  - Fix: Split into Stepper steps (Source=3 steps, Release=4 steps), per-step validation, Back button without data loss.

- **M1-P1-6**: TaskHistoryView lacks task type column — `TaskHistoryView.tsx:206-215`
  - 8 columns but no independent type column. Type only in ConfigSnapshotCell concatenated with other data.
  - Fix: Add independent Type column with Chip, support type filtering.

### M2 Dock Management & Drag-and-Drop (5 items)

- **M2-P1-1**: Dock block icons indistinguishable — `DockBar.tsx:53-68`
  - `getDockIconText` falls back to same icon when first 2 chars match.
  - Fix: (1) Use first+last char combo; (2) HSL color wheel for contrast; (3) Never fallback to generic icon.

- **M2-P1-2**: DragOverlay dock block inconsistent — `App.tsx:260-271`
  - Hardcodes `primary.main` instead of `colorHash`; uses `charAt(0)` instead of `getDockIconText`.
  - Fix: Extract `colorHash` and `getDockIconText` as shared utilities.

- **M2-P1-3**: Drag conflict dialog lacks details — `App.tsx:299-340`
  - Only generic message + 4 radio options, no specific conflict paths.
  - Fix: (1) Two modes: API returns file list → path comparison table; API returns no list → dock path summary; (2) Warning on overwrite option; (3) Default to skip.

- **M2-P1-4**: SortableDockList unused dead code — `SortableDockList.tsx`, `DockListView.tsx:313-334`
  - Implemented but never imported. DockListView uses inline implementation without conflict detection.
  - Fix: Delete SortableDockList.tsx dead code, integrate detectPathOverlaps display into DockListView.

- **M2-P1-5**: DockListView missing total storage size — `DockListView.tsx:131-133`
  - Only shows name and repo count, not `total_size`.
  - Fix: Add storage size to SortableDockRow's ListItemText.

### M3 Repository Management & Identity (4 items)

- **M3-P1-1**: Same owner/repo cross-platform indistinguishable — `BatchDeleteConfirmModal.tsx:169`, `RepoDeleteModal.tsx:58`, `RepositoryView.tsx:530`
  - Only shows `owner/repo` without platform info outside repository table.
  - Fix: Encapsulate unified `RepoLabel` component (platform icon + owner/repo + optional hostname).

- **M3-P1-2**: URL validation too simple — `RepositoryModal.tsx:18-25`, `BatchAddReposModal.tsx:82-89`
  - Only checks non-empty, no spaces, not SSH, starts with http(s)://. Missing path/hostname/length validation.
  - Fix: (1) URL structure validation; (2) Length limit 2048; (3) Hostname check; (4) Platform pre-detection.

- **M3-P1-3**: Self-hosted GitLab no frontend config — `crates/core/src/platform/detection.rs`, `RepositoryModal.tsx:34-59`
  - Backend accepts `gitlab_instances` param but frontend has no config entry.
  - Fix: (1) Add self-hosted GitLab instances config in settings; (2) Prompt when unknown platform detected.

- **M3-P1-4**: InteractiveUrl no truncation — `InteractiveUrl.tsx:53-84`, `RepositoryView.tsx:532`
  - Full URL rendered with no maxWidth/overflow/textOverflow. Long URLs break layout.
  - Fix: (1) Add maxWidth prop; (2) Truncation attributes; (3) Tooltip shows full URL.
  - **Status: ALREADY IMPLEMENTED** — verified in current codebase. Skip in Build.

### M4 Layout, Navigation & Theme (4 items)

- **M4-P1-1**: Inconsistent page top spacing — `SettingsView.tsx:1112`, `DashboardView.tsx:271`, `StorageStatsView.tsx:1352`, `RepositoryView.tsx:474`
  - Mixed `pt: 2`, no `pt`, or implicit via PageHeader `mb: 3`.
  - Fix: Uniform `pt: { xs: 2, sm: 3 }, pb: { xs: 3, sm: 4 }` in PageContainer, remove per-page pt.

- **M4-P1-2**: Sidebar lacks logical grouping — `Sidebar.tsx:180-188`
  - No dividers, flat layout. Dock before Repository is counterintuitive.
  - Fix: Group with dividers: Core (Overview -> Repository -> Sync Config -> Task History) -> Management (Dock) -> Analysis (Storage Stats) -> System (Settings).

- **M4-P1-3**: Theme toggle save behavior inconsistent — `SettingsView.tsx:481-523`, `AppThemeProvider.tsx:8-13`
  - Mode toggle saves instantly, custom colors require Save button.
  - Fix: Unify to instant save with 300ms debounce + rollback on failure. No manual Save button.

- **M4-P1-4**: ConnectionBanner placeholder fragile — `App.tsx:216-220`, `ConnectionBanner.tsx:36-47`
  - Hardcoded 48px placeholder, but banner uses `position: fixed` (out of flow).
  - Fix: Use non-fixed positioning, remove manual height compensation.

### M5 Installer & Desktop Launch (8 items)

- **M5-P1-1**: Wizard completion lacks guidance — `SetupWizard.tsx:403-446`
  - Only "Get Started" button, no docs/next-step links.
  - Fix: Add quick start docs link, "how to add repos" guidance, installation path display.

- **M5-P1-2**: Linux .desktop Terminal=true — `scripts/linux/repoharbor.desktop:5`
  - Opens terminal window on launch.
  - Fix: Change to `Terminal=false`.

- **M5-P1-3**: Tray lacks auto-start toggle — `crates/server/src/tray.rs:124-148`
  - `autostart.rs` implemented but not exposed in tray menu.
  - Fix: Add "Auto-start on boot" checkbox menu item.

- **M5-P1-4**: First-launch notification hardcoded English — `crates/server/src/main.rs:509-513`
  - Windows notification not localized.
  - Fix: Select notification language based on settings `language` field.

- **M5-P1-5**: Installer lacks language selection — `scripts/installer/repoharbor.iss`
  - No `[Languages]` section, English-only interface.
  - Fix: Add `[Languages]` section supporting Chinese and English.

- **M5-P1-6**: Update install no changelog — `scripts/installer/repoharbor.iss:71-77`
  - Always offers "View README" regardless of install type.
  - Fix: (1) Detect update via HKCU registry key (not HKLM); (2) Show changelog for updates; (3) Include CHANGELOG.md; (4) Add [CustomMessages] for bilingual labels.

- **M5-P1-7**: Port conflict only logged — `crates/server/src/main.rs:475-489`
  - Tray set to Error, logged, but no user notification.
  - Fix: Send system notification when port binding fails. Two sub-scenarios: fallback port found ("using port {fallback}") vs all ports failed ("server not started" + troubleshooting hint).

- **M5-P1-8**: Tray creation failure silent — `crates/server/src/main.rs:242-250`
  - Only warn log, continues without tray icon.
  - Fix: (1) Auto-open browser as fallback (after port binding success, non-headless, once per session); (2) Send system notification.

### M6 Settings, Cache & Notifications (8 items)

- **M6-P1-1**: Cache cleanup timing opaque — `crates/core/src/sync.rs:36-37`, `snapshot.rs:325-329`, `SettingsView.tsx:1389`
  - No explicit cleanup scheduling, users can't perceive cleanup behavior.
  - Fix: (1) Help text on `cache_ttl_days`; (2) "Last cleanup time" in storage stats page (/storage route); (3) Background scheduled cleanup task already exists (snapshot.rs:267-310). **Partially implemented.**

- **M6-P1-2**: Webhook configured status not shown — `routes/settings.rs:57`, `SettingsView.tsx:1650-1652`
  - Backend returns `webhook_configured: bool`, frontend uses `settings.webhook_url` (always empty from API).
  - Fix: Show "Webhook configured (enter new URL to overwrite)" in placeholder when configured.
  - **Status: ALREADY IMPLEMENTED** — verified in SettingsView.tsx:1718. Skip in Build.

- **M6-P1-3**: LLM API Key configured status not shown — `routes/settings.rs:27`, `SettingsView.tsx:1617`
  - Same pattern as Webhook — `llm_api_key_set: bool`, frontend field always empty.
  - Fix: Show "Key set (enter new value to overwrite)" in placeholder when set. Add `llm_api_key_set` to domain.ts.

- **M6-P1-4**: NotificationPage and Drawer duplicated — `NotificationPage.tsx`, `NotificationDrawer.tsx`
  - Nearly identical files with duplicated helpers, filtering, rendering, settings.
  - Fix: Extract shared `NotificationList` component.

- **M6-P1-5**: Notifications no grouping — `NotificationPage.tsx:125-184`, `NotificationDrawer.tsx:140-199`
  - Pure linear list, no date/type/severity grouping.
  - Fix: (1) Group by date with headers (Today/Yesterday/Earlier); (2) Type-filter chips in secondary row (not Tabs — chips allow multi-select).

- **M6-P1-6**: Notifications no pagination — `NotificationContext.tsx:72`, `routes/notifications.rs:33-34`
  - Only fetches 50 items, no load-more or infinite scroll.
  - Fix: Add "Load More" button (not infinite scroll — explicit user action preferred).

- **M6-P1-7**: Clear All no unread protection — `NotificationPage.tsx:110-112`
  - Confirmation dialog doesn't distinguish read/unread.
  - Fix: (1) Unread count warning in dialog; (2) "Clear read only" option; (3) Backend `delete_all_notifications` must support `read_only` query param.

- **M6-P1-8**: max_concurrent_release_syncs no UI — `routes/settings.rs`, frontend missing
  - Backend API ready, frontend has no config entry.
  - Fix: Add numeric input in Sync Settings area, validate 1-100, with explanatory text. Add `max_concurrent_release_syncs` to domain.ts.

# Non-goals

- v0.9.0 milestone P0 items (already released)
- v0.11.0 milestone P2/P3 items
- Cross-module findings (X1-X3) without formal P1 item IDs
- New feature development — only fix audit-identified UX issues
- Architecture refactoring beyond what's needed for specific P1 fixes

# Acceptance examples

### Scenario: A1

When user opens repository drawer, drawer Tabs are evenly distributed across full width and Tabs component has variant="fullWidth".

### Scenario: A2

When user views task history in drawer, status column uses StatusCell component (icon + color) and display is consistent with standalone task page.

### Scenario: A3

When sync item status is running, status dot shows blue (or spinning animation) distinct from not_synced (gray), and all status dot locations use shared StatusDot component.

### Scenario: A4

When user batch pauses/resumes multiple sync items, BatchProgressDialog shows per-item progress, uses Promise.allSettled for partial success, and failed items list with retry button shown on partial failure.

### Scenario: A5

When user adds Release type sync item, form uses Stepper or collapsible Sections and no single-page long form or modal-in-modal nesting.

### Scenario: A6

When user views standalone task history page, table has independent Type column with Chip and supports type filtering.

### Scenario: A7

When two docks share same first character, icons use first+last char combo or HSL color differentiation and different docks show different icons.

### Scenario: A8

When user drags dock block, DragOverlay uses same colorHash and getDockIconText as DockBar and no hardcoded primary.main or charAt(0).

### Scenario: A9

When drag conflict occurs, dialog shows conflict path comparison table, overwrite option has warning text, and default selection is skip.

### Scenario: A10

When DockListView renders, uses SortableDockList with conflict detection or dead code is deleted, and detectPathOverlaps results visible.

### Scenario: A11

When user views dock management page, dock cards show total storage size from backend total_size field.

### Scenario: A12

When same owner/repo on different platforms, all display locations show platform identifier and uses unified RepoLabel component.

### Scenario: A13

When user enters invalid URL (spaces, SSH, over 2048 chars, bad hostname), form shows validation error and URL structure validated before submit.

### Scenario: A14

When user adds repo from unknown GitLab host, prompted to add as self-hosted GitLab and settings page provides GitLab instances config.

### Scenario: A15

When URL exceeds container width, text truncates with ellipsis, Tooltip shows full URL, and layout not broken.

### Scenario: A16

When user navigates between pages, top-to-content spacing is consistent, PageContainer sets uniform pt/pb, and no per-page pt overrides.

### Scenario: A17

When sidebar renders, items grouped with dividers and order is Core then Management then Analysis then System.

### Scenario: A18

When user toggles theme mode and custom colors, both use same save mechanism (instant or manual) and no mixed save patterns.

### Scenario: A19

When ConnectionBanner shows or hides, uses non-fixed positioning, no hardcoded 48px compensation, and content does not jump.

### Scenario: A20

When wizard completion step renders, shows quick start docs link, how-to-add-repos guidance, and installation path display.

### Scenario: A21

When user launches via .desktop file, no terminal window opens and Terminal=false in .desktop.

### Scenario: A22

When user right-clicks tray icon, menu includes Auto-start on boot checkbox and toggling calls autostart enable/disable.

### Scenario: A23

When first-launch notification appears with non-English setting, message uses user language setting and not hardcoded English.

### Scenario: A24

When user runs installer, language selection shown (Chinese and English) and installer UI uses selected language.

### Scenario: A25

When updating existing installation, View Changelog option offered, first install shows View README, and CHANGELOG.md included in package.

### Scenario: A26

When port 8427 binding fails, system notification sent to user and notification includes suggested action.

### Scenario: A27

When tray creation fails, browser auto-opens to app homepage and system notification informs user.

### Scenario: A28

When user views storage stats, last cache cleanup time displayed and cache_ttl_days has help text explaining cleanup timing.

### Scenario: A29

When webhook configured and user opens settings, placeholder shows configured status and user can tell webhook is configured.

### Scenario: A30

When LLM API key set and user opens settings, placeholder shows key set status and user can tell key is set.

### Scenario: A31

When NotificationPage and NotificationDrawer render, both use shared NotificationList component and no duplicated helper functions.

### Scenario: A32

When notification list renders, grouped by date (Today/Yesterday/Earlier) and type-filter Tabs available.

### Scenario: A33

When user has over 50 notifications and scrolls to bottom, Load More button or infinite scroll triggers and next page loads via API limit/offset.

### Scenario: A34

When user clicks Clear All with unread items, dialog shows unread count warning and Clear read only option available.

### Scenario: A35

When user opens sync settings, sees max_concurrent_release_syncs numeric input with validation 1-100 and explanatory text.

# Constraints and invariants

- Based on `feature/ux-optimization` branch, no direct commits to main
- Frontend uses React + MUI, no new UI framework
- Backend uses Rust, no new crate unless absolutely necessary
- All new user-facing text must be bilingual (en + zh-CN) via i18n `t()` calls
- Logging follows tracing structured field standard (lowercase past-tense, entity IDs)
- Commit messages: `<type>(<scope>): <subject>`, English only, imperative mood
- Default port: 8427
- All merges use Squash merge
- Fetch remote main and merge into common branch before pushing
- Do not modify `.comet/config.yaml`
- `charAt(0)` must not be used for user-generated strings — use `Array.from(name)[0]`
- URL parsing must strip credentials, query, fragment before extracting owner/repo
- Autostart registry paths must be quoted to handle spaces
- Cache cleanup must be skipped during active syncs

# Decisions

- D1: Supervisor Change with 6 children (m1 through m6), each covering one audit module; all children can run in parallel
- D2: Subagent-based development — current session orchestrates, subagents handle each child task
- D3: Shared components prioritized for cross-module issues (StatusDot, RepoLabel, NotificationList)
- D4: No new dependencies — use existing MUI components and React patterns
- D5: `getDockIconText` uses first+last char combo for distinguishability; HSL color wheel with safe hue range (avoid red/green/blue/purple status colors); never fallback to generic icon
- D6: `colorHash` and `getDockIconText` extracted as shared utility functions
- D7: BatchProgressDialog integrated with Promise.allSettled for partial success support; 3-tier display (Snackbar <2s, simple dialog 2-10s, full modal >10s); Cancel button to abort remaining items
- D8: AddSyncItemModal split into Stepper (Source=3 steps, Release=4 steps), per-step validation, Back button, Cancel confirms before discarding, pending steps non-clickable
- D9: ConnectionBanner changed to relative positioning, remove hardcoded height compensation
- D10: NotificationList extracted as shared component, NotificationPage/Drawer as container wrappers
- D11: Webhook/LLM Key placeholder shows configured status when boolean is true; domain.ts must add `llm_api_key_set` and `max_concurrent_release_syncs`; Remove button for configured webhook/LLM key
- D12: Installer [Languages] section for Chinese + English; changelog for update installs (HKCU detection); [CustomMessages] for bilingual labels
- D13: Tray auto-start toggle exposed (unchecked by default); port conflict and tray failure send system notifications with two sub-scenarios; browser auto-open has 3s cancel delay
- D14: First-launch notification localized via settings language field
- D15: max_concurrent_release_syncs numeric input in sync settings, validate 1-100, Save disabled on invalid
- D16: Theme save = instant visual + 300ms debounced API save; mid-drag failure shows retry Snackbar without visual rollback; post-drag failure rolls back with error
- D17: SortableDockList dead code deleted; detectPathOverlaps integrated into DockListView
- D18: Notification grouping uses multi-select filter chips (not Tabs) in secondary row with "All Types" chip; active=filled, inactive=outlined
- D19: Notification pagination uses explicit "Load More" button (not infinite scroll)
- D20: Backend delete_all_notifications must support `read_only` query param for clear-read-only feature
- D21: Items M1-P1-1, M1-P1-2, M3-P1-4, M6-P1-2 already implemented — skip in Build; M6-P1-1 partially implemented (cleanup task exists, UI display remaining)
- D22: All mockup colors must use MUI theme palette tokens (primary=#5e6ad2, success=#4cb782, error=#e5484d, warning=#f5a623), not hardcoded hex values; installer/wizard must use #5e6ad2 not #1976d2
- D23: Drag conflict dialog has 4 non-overlapping options (skip files / move config only / overwrite / cancel) + "Apply to all" checkbox; default=skip; overwrite has red Alert
- D24: Clear All dialog uses 3 action buttons (no redundant radios): Cancel / Keep unread clear read (N) / Clear all (N, danger)
- D25: All custom interactive elements must use MUI components for ARIA/keyboard support; secondary text uses text.secondary (#6b6b6b) not #888/#999/#aaa

# Open questions

- M3-P1-3: Need to confirm backend API readiness for `gitlab_instances` list read/write
- M5-P1-5: Need to confirm Inno Setup Chinese language file availability (ChineseSimplified.isl)
- M6-P1-1: Background scheduled cleanup task already exists (snapshot.rs:267-310) — only UI display remaining

# Verification expectations

- `cargo fmt --check` passes
- `cargo clippy -- -D warnings` passes
- `cargo test` passes
- `cd frontend && npm ci && npm run build` passes
- `cd frontend && npm test` passes
- All 35 acceptance scenarios pass (5 already implemented, 1 partially implemented)
- No hardcoded English strings in new UI text (all `t()` calls)
- No `charAt(0)` for user-generated strings
- No `position: fixed` for ConnectionBanner
- No duplicated notification helper functions
- `frontend/src/domain.ts` includes `llm_api_key_set` and `max_concurrent_release_syncs` fields
- `SortableDockList.tsx` deleted (no dead code)
- No inline status dots in `SyncItemTableRow` or `SyncItemRow`
