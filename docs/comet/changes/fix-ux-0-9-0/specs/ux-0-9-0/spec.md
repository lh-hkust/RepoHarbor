# UX v0.9.0 P0 Fixes — Complete Specification

## Capability: ux-0-9-0

This specification describes the complete behavior of RepoHarbor after all v0.9.0 P0 UX fixes are applied.

---

## M1: Sync Items & Task History

### M1-P0-1: Drawer Task List Enhancement

**Behavior:**
- Repository drawer task list displays at least 5 columns: status, type, date, duration, error.
- Status column uses `StatusCell` component (icon + color coding) instead of plain `<Chip>`.
- Type column parses `item_type` from `runtime_config_snapshot` JSON field and displays via i18n translation (`source` / `release`).
- Error column uses existing `ErrorCell` component.
- Tabs component uses `variant="fullWidth"` for equal-width tabs.

**Edge cases:**
- `runtime_config_snapshot` JSON parse failure: show fallback text "unknown", log `warn!` with `task_id` as structured field. No crash.
- Missing `item_type` field in JSON: show empty cell, not an error.

### Scenario: A1

When user opens repository drawer on repository page, the drawer task list shows at least 5 columns (status/type/date/duration/error), status column uses StatusCell component with icon and color coding, type column shows source/release via i18n translation, Tabs component uses variant="fullWidth", and runtime_config_snapshot parse failure shows fallback text without crash.

### M1-P0-2: AdvancedFilterPanel Status Values Unified

**Behavior:**
- `STATUS_OPTIONS` in `AdvancedFilterPanel.tsx` uses global status enum: `['success', 'failed', 'running', 'pending', 'cancelled', 'interrupted']`.
- Selecting a status filters results consistent with `TaskHistoryView` status definitions.
- i18n labels added for each status value in both `en.json` and `zh-CN.json`.

**Edge cases:**
- Filter operates on task status (not `SyncItemState`). `SyncItemState` and `SyncStatus` must not be confused.

### Scenario: A2

When user opens AdvancedFilterPanel status filter, the status options are success/failed/running/pending/cancelled/interrupted, and selecting a status filters results consistent with TaskHistoryView status definitions.

### M1-P0-3: AdvancedFilterPanel Full i18n

**Behavior:**
- All hardcoded English strings in `AdvancedFilterPanel.tsx` replaced with `t()` calls.
- Translation keys added to both `en.json` and `zh-CN.json`.
- No hardcoded English UI text remains in the component.

### Scenario: A3

When system language is Chinese and user opens AdvancedFilterPanel, all UI text displays as Chinese translations and no hardcoded English strings remain.

---

## M2: Docks & Drag-and-Drop

### M2-P0-1: DragOverlay Snap-to-Cursor

**Behavior:**
- `<DragOverlay>` in `App.tsx` includes `snapCenterToCursor` modifier from `@dnd-kit/modifiers`.
- Dragged content is centered on cursor position during drag operations.
- No leftward offset visible.

### Scenario: A4

When user initiates repository drag from drag handle, the floating card is centered on cursor position with no leftward offset.

### M2-P0-2: Unified DockIcon Component

**Behavior:**
- `DockIcon` shared component extracted, encapsulating `getDockIconText(name)` using `Array.from(name)[0]` (emoji/surrogate pair safe) and `colorHash(name)` returning consistent color from palette.
- All dock icon locations use `DockIcon`: `DockListView.tsx`, `App.tsx` DragOverlay, `DockList.tsx`.

**Edge cases:**
- Empty/null dock name: `getDockIconText` returns empty string, `colorHash` returns default color.
- Emoji names: `Array.from(name)[0]` correctly handles surrogate pairs.

### Scenario: A5

When user views dock management page, DockBar, DragOverlay, and sidebar, all dock icon locations use unified DockIcon component, icon color uses colorHash instead of hardcoded primary.main, icon text uses getDockIconText with Array.from instead of charAt(0), and empty/null dock name falls back to default icon color.

### M2-P0-3: DockDeleteConfirmModal Integration

**Behavior:**
- `DockListView.tsx` inline Dialog replaced with `<DockDeleteConfirmModal>` component.
- Modal shows: sync item count, task record count, path overlap warning.
- Modal provides "delete files" option.

### Scenario: A6

When user clicks delete dock on dock management page, DockDeleteConfirmModal appears instead of simple inline Dialog, modal shows sync item count, task record count, path overlap warning, and modal provides "delete files" option.

---

## M3: Repositories & Identity Strategy

### M3-P0-1: Unified Repo Identity Parsing

**Behavior:**
- Backend unified `parse_repo_identity(url, platform) -> (owner, repo, short_name)` function.
- Replaces 3 separate parsing logics in `git_repo.rs`, `releases.rs`.
- Frontend obtains short name via backend preview API, not self-parsing.

**Edge cases:**
- SSH URLs (`git@host:owner/repo.git`): parsed by extracting `owner/repo` from path after colon.
- Self-hosted GitLab subgroups (`/group/subgroup/repo`): takes last 2 segments as `owner/repo`.
- URLs with credentials (`https://user:token@host/...`): credentials stripped before parsing.
- Query/fragment (`?query#fragment`): stripped from URL before parsing.
- Trailing `.git`: stripped from repo name.

### Scenario: A7

When backend parses any Git platform URL, it uses unified parse_repo_identity function, GitHub/Gitee/Gitea/Bitbucket returns owner/repo two segments, self-hosted GitLab multi-level paths correctly truncated, SSH URLs handled correctly, URLs with credentials stripped before parsing, and query/fragment stripped from URL before parsing.

### M3-P0-2: Invalid URL Truncation + Tooltip

**Behavior:**
- `validateUrl` in `RepositoryModal.tsx` validates URL structure (pathname at least 2 segments).
- `parseRepoName` fallback in `BatchAddReposModal.tsx` truncates long URLs (37 chars + "...").
- Preview table URL column has `maxWidth` + `text-overflow: ellipsis`.
- Tooltip shows full URL on hover.

### Scenario: A8

When user enters invalid URL in batch add repositories, parseRepoName fallback truncates long URL (37 chars + "..."), preview table URL column has maxWidth + text-overflow: ellipsis, and Tooltip shows full URL.

### M3-P0-3: Table Column Width + Text Truncation

**Behavior:**
- `RepoTable.tsx` column definitions include `maxWidth`.
- `RepoRow.tsx` text cells have `overflow: hidden`, `textOverflow: ellipsis`, `whiteSpace: nowrap`.
- Expanded row URLs use `InteractiveUrl` component.

### Scenario: A9

When repository table displays long repository names, column widths have maxWidth limits, text cells have overflow: hidden + textOverflow: ellipsis + whiteSpace: nowrap, and Tooltip shows full information.

### M3-P0-4: Frontend Short Name via Backend API

**Behavior:**
- `BatchAddReposModal.tsx` calls backend preview API to get accurate `owner/repo`.
- Frontend no longer self-parses short name with `new URL()`.
- Short name in preview matches backend's actual stored `owner/repo`.

### Scenario: A10

When user sees short name in batch add preview, the short name matches backend's actual stored owner/repo, and frontend obtains short name via backend API, not self-parsing.

---

## M4: Layout & Theme

### M4-P0-1: PageContainer for RepositoryView and StorageStatsView

**Behavior:**
- `RepositoryView.tsx` wrapped with `PageContainer` (replaces `<Box sx={{ px: 2, pt: 2 }}>`).
- `StorageStatsView.tsx` wrapped with `PageContainer` (replaces bare `<Box>`).
- Data-dense pages (StorageStatsView) use larger maxWidth (e.g., `xl: 1600`).
- Page content width consistent with other pages using `PageContainer`.

### Scenario: A11

When user navigates from overview to repository management or storage stats page, page content width is consistent with pages using PageContainer, RepositoryView and StorageStatsView are wrapped by PageContainer, and data-dense pages may use larger maxWidth (e.g., xl: 1600).

### M4-P0-2: Custom Color Section Collapse

**Behavior:**
- Custom color editing area in `SettingsView.tsx` wrapped with `Collapse` component.
- Area collapses (hidden) when `settings.theme !== 'custom'`.
- Area expands only when `settings.theme === 'custom'`.
- Replaces `opacity: 0.5` visual suppression.

### Scenario: A12

When user selects non-"custom" theme on settings page, custom color editing area collapses and hides, and only expands when "custom" theme is selected.

---

## M5: Installer & Desktop Launch

### M5-P0-1: Wizard Language Selection

**Behavior:**
- `SetupWizard.tsx` welcome page includes language selection dropdown.
- Language choice applies to both wizard UI and runtime language.
- Default language is `'auto'` (detects system language).
- 4-step wizard structure maintained (no new step added).

### Scenario: A13

When first-time user opens installation wizard, wizard welcome page shows language selection dropdown, and language choice applies to both wizard UI and runtime language.

### M5-P0-2: No CMD Black Window

**Behavior:**
- Installer shortcut (`repoharbor.iss` line 50, 52) directly points to `repoharbor-server.exe`.
- Portable `start.bat` removes `pause`, uses `start /b` to launch.
- No CMD window appears when launching via installer shortcut.
- Build profile uses `windows_subsystem = "windows"` to prevent console window flash.

### Scenario: A14

When user launches RepoHarbor via installer shortcut, no CMD window appears, and shortcut directly points to repoharbor-server.exe.

### M5-P0-3: Autostart Registry Points to exe

**Behavior:**
- Autostart registry value (`repoharbor.iss` line 66) directly points to `repoharbor-server.exe`.
- Registry value path is properly quoted: `"C:\path\to\repoharbor-server.exe"` (handles spaces).
- `autostart.rs` path quoting bug fixed (line 29).
- No CMD window appears on system boot autostart.

### Scenario: A15

When system boots and autostarts RepoHarbor, no CMD window appears, registry value directly points to repoharbor-server.exe, and exe path is properly quoted in registry to handle spaces.

### M5-P0-4: Tray Menu i18n

**Behavior:**
- `tray.rs` all hardcoded Chinese text replaced with i18n resources.
- `tray_i18n` module created with `TrayMessages` struct.
- Language preference passed via settings `language` field to tray thread.
- `TrayCommand::UpdateLanguage` added for runtime language switching.
- 'auto' language resolves via `GetUserDefaultLocaleName` on Windows in Rust.
- Tray menu items, tooltip, status lines, and pause/resume text all display according to language setting.
- Runtime language switch updates tray without restart.

### Scenario: A16

When system language is English and user views tray menu, menu items, tooltip, and status lines display in English; when system language is Chinese, they display in Chinese; and runtime language switch updates tray without restart.

### M5-P0-5: Default Language 'auto'

**Behavior:**
- `ConfigContext.tsx` default `lang` value changed from `'en'` to `'auto'`.
- `detectSystemLang()` called on first launch.
- First-time users see system language automatically.

### Scenario: A17

When first-time user launches RepoHarbor with no language set, default language is 'auto', and system auto-detects and uses system language.

---

## M6: Settings & Cache

### M6-P0-1: Configurable Cache Directory

**Behavior:**
- `ConfigSettings` and `UpdateSettingsBody` include `cache_dir_path` field.
- Settings page "Advanced" tab includes cache directory setting (interaction similar to `db_path`).
- `resolve_cache_dir` prioritizes user-set `cache_dir_path` over default `data_dir.join("cache")`.
- `TaskManager.cache_dir` refactored to `Arc<RwLock<PathBuf>>` for runtime update without restart.
- DB migration adds `cache_dir_path` column to settings table.

**Edge cases:**
- Invalid path: validation error returned to user.
- Path change during active sync: new path takes effect for new syncs, existing syncs continue with old path.

### Scenario: A18

When user sets cache directory path in Settings "Advanced" tab, cache directory path is saved to configuration, resolve_cache_dir prioritizes user-set path, cache operations use the new directory path, and TaskManager cache_dir update does not require restart.

### M6-P0-2: Cache Cleanup Strategy + Clear Now Button

**Behavior:**
- Settings page includes auto-cleanup interval dropdown: daily / weekly / monthly / never.
- "Clear cache now" button triggers `POST /api/settings/cache/clear`.
- Toast notification shows cleaned space on completion.
- Storage stats page shows cache size and last cleanup time.
- Background periodic cleanup task scheduled via tokio.

**Edge cases:**
- TTL cleanup vs "clear now" race condition: mutex lock prevents concurrent cleanup.
- Active sync cleanup: cleanup is skipped when active syncs are running to prevent corruption.
- Cleanup failure: error logged with structured fields, user notified via Toast.

### Scenario: A19

When user views cache settings on settings page, can select auto-cleanup interval (daily/weekly/monthly/never), can click "Clear cache now" button, Toast notification shows cleaned space on completion, cleanup is skipped during active syncs, and storage stats page shows cache size and last cleanup time.

---

## Cross-cutting Constraints

- Frontend: MUI component library, existing code style, `t()` for all UI text.
- Backend: Rust, tracing logging standard (structured fields, lowercase past-tense, entity IDs).
- i18n: both `en.json` and `zh-CN.json` updated for all new translation keys.
- Commits: conventional commits format, English only, no CJK.
- Merges: Squash merge only, no direct commits to main.
