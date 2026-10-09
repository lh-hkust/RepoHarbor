# fix-ux-0-9-0 — RepoHarbor UX v0.9.0 P0 Fixes

# Outcome

Fix all 19 P0-level UX issues from the v0.7.0 audit reports (v0.9.0 milestone), covering modules M1-M6, to resolve severe usability problems in core workflows.

# Scope

## Source coverage

Source: UX audit reports under `D:\GitRepo\l00511986\RepoHarbor-audit\docs\audit\`.

| Source document | Coverage |
|---|---|
| `ux-audit-v0.7.0-overview.zh-CN.md` | complete — milestone planning, issue statistics, cross-module findings |
| `ux-audit-v0.7.0-m1-sync-items.zh-CN.md` | complete — all M1 P0 items |
| `ux-audit-v0.7.0-m2-docks-dnd.zh-CN.md` | complete — all M2 P0 items |
| `ux-audit-v0.7.0-m3-repositories.zh-CN.md` | complete — all M3 P0 items |
| `ux-audit-v0.7.0-m4-layout-theme.zh-CN.md` | complete — all M4 P0 items |
| `ux-audit-v0.7.0-m5-installer-desktop.zh-CN.md` | complete — all M5 P0 items |
| `ux-audit-v0.7.0-m6-settings-cache-notifications.zh-CN.md` | complete — all M6 P0 items |

### M1 Sync Items & Task History (3 items)

- **M1-P0-1**: Drawer task list — add type column, use StatusCell, fullWidth tabs
  - `RepositoryView.tsx:781-808`: drawer task list has only 3 columns (status/date/duration), status uses plain `<Chip variant="outlined">`.
  - Fix: (1) Replace status column with existing `StatusCell` component (icon+color); (2) Add "type" column, parse `item_type` from `runtime_config_snapshot`; (3) Add "error" column using existing `ErrorCell`; (4) Add `variant="fullWidth"` to Tabs.
  - Edge case: `runtime_config_snapshot` JSON parse failure must be handled gracefully (show fallback text, log warning with task_id).

- **M1-P0-2**: AdvancedFilterPanel status values aligned with global enum
  - `AdvancedFilterPanel.tsx:36`: `STATUS_OPTIONS = ['synced', 'syncing', 'error', 'pending', 'idle']`, global values are `['success', 'failed', 'running', 'pending', 'cancelled', 'interrupted']`.
  - Fix: Unify to global status enum values. Add i18n labels for new status values.
  - Edge case: `SyncItemState` (frontend) vs `SyncStatus` (backend) must not be confused — filter operates on task status, not item state.

- **M1-P0-3**: AdvancedFilterPanel full i18n coverage
  - `AdvancedFilterPanel.tsx:63,69,88,107,122,133,156,180,181`: hardcoded English strings.
  - Fix: Replace all with `t()` calls, add translation keys in i18n resource files (both `en.json` and `zh-CN.json`).

### M2 Docks & Drag-and-Drop (3 items)

- **M2-P0-1**: DragOverlay snap-to-cursor
  - `App.tsx:253-273`: `<DragOverlay>` has no custom modifier, drag content offset from cursor.
  - Fix: Add `snapCenterToCursor` modifier from `@dnd-kit/modifiers`.

- **M2-P0-2**: Unified DockIcon component
  - `DockListView.tsx:117-119`: gray `StorageOutlined`; `App.tsx:262-263`: hardcoded `primary.main` + `charAt(0)`; `DockList.tsx:108`: gray `StorageOutlined`.
  - Fix: Extract `DockIcon` shared component, encapsulate `getDockIconText` + `colorHash`, use everywhere.
  - Edge case: `charAt(0)` breaks emoji/surrogate pairs — use `Array.from(name)[0]` instead. `colorHash` must handle null/empty name (fallback to default color).

- **M2-P0-3**: Integrate DockDeleteConfirmModal
  - `DockListView.tsx:337-346`: inline Dialog, `DockDeleteConfirmModal` already implemented but never used.
  - Fix: Replace inline Dialog with `<DockDeleteConfirmModal>`.

### M3 Repositories & Identity Strategy (4 items)

- **M3-P0-1**: Unified repo identity parsing (backend)
  - Backend has 3 different parsing logics: `git_repo.rs:29-42` uses `splitn(3, '/')`; `releases.rs:68-79` uses `split('/')` taking last 2 segments; `releases.rs:824-833` only handles `github.com` prefix.
  - Fix: Unify to `parse_repo_identity(url, platform) -> (owner, repo, short_name)` function. Frontend gets short name via backend preview API.
  - Edge cases: SSH URLs (`git@host:owner/repo.git`), self-hosted GitLab subgroups (`/group/subgroup/repo`), URLs with credentials (`https://user:token@host/...`), query/fragment stripping must all be handled.

- **M3-P0-2**: Invalid URL truncation + Tooltip
  - `RepositoryModal.tsx:18-25`: `validateUrl` only checks `https://` prefix and no spaces; `BatchAddReposModal.tsx:66-80`: `parseRepoName` catch branch returns raw URL.
  - Fix: (1) Add URL structure validation (pathname at least 2 segments); (2) `parseRepoName` fallback truncates long URL (37 chars + "..."); (3) Preview table URL column adds `maxWidth` + `text-overflow: ellipsis`.

- **M3-P0-3**: Table column maxWidth + text truncation
  - `RepoTable.tsx:30-35`: fixed percentage widths, no maxWidth; `RepoRow.tsx:126-138`: repo name Typography has no overflow/textOverflow.
  - Fix: (1) Add maxWidth to column definitions; (2) Add truncation properties to text cells; (3) Use `InteractiveUrl` for expanded row URLs.

- **M3-P0-4**: Frontend parseRepoName aligned with backend
  - `BatchAddReposModal.tsx:66-80`: frontend uses `new URL()`, backend uses string `splitn`, results inconsistent.
  - Fix: Frontend calls backend preview API for accurate owner/repo. (Implemented together with M3-P0-1)

### M4 Layout & Theme (2 items)

- **M4-P0-1**: RepositoryView/StorageStatsView use PageContainer
  - `RepositoryView.tsx:472-474`: uses `<Box sx={{ px: 2, pt: 2 }}>` instead of PageContainer; `StorageStatsView.tsx:1351-1352`: bare `<Box>` without maxWidth.
  - Fix: (1) Wrap both with PageContainer; (2) Data-dense pages use larger maxWidth (e.g., `xl: 1600`).

- **M4-P0-2**: Custom color section uses Collapse
  - `SettingsView.tsx:1174-1204`: custom color area always visible, only `opacity: 0.5` to reduce visual weight.
  - Fix: Wrap with `Collapse`, expand only when `settings.theme === 'custom'`.

### M5 Installer & Desktop Launch (5 items)

- **M5-P0-1**: Wizard language selection / auto-detect system language
  - `SetupWizard.tsx:110-112`: 4 steps, no language selection; `ConfigContext.tsx:144-148`: default language is `'en'`.
  - Fix: (1) Add language selection dropdown on welcome page; (2) Language choice applies to both wizard UI and runtime language.

- **M5-P0-2**: Fix CMD black window (shortcut points to exe directly)
  - `repoharbor.iss:50,52`: shortcut points to `start.bat`; `build-release.ps1:324-335`: portable `start.bat` contains `pause`.
  - Fix: (1) Installer shortcut directly points to `repoharbor-server.exe`; (2) Portable version removes `pause`, uses `start /b`.
  - Edge case: Windows console subsystem — directly launching exe may still flash CMD window if not compiled as `windows_subsystem = "windows"`. Verify build profile.

- **M5-P0-3**: Fix autostart registry pointing to start.bat
  - `repoharbor.iss:66`: autostart registry value points to `start.bat`.
  - Fix: Registry value directly points to `repoharbor-server.exe`.
  - Edge case: `autostart.rs:29` path quoting bug — exe path with spaces breaks autostart. Must quote path in registry value: `"C:\path\to\exe.exe"`.

- **M5-P0-4**: Tray menu i18n
  - `tray.rs:131-136` (menu items), `77-84` (tooltip), `89-98` (status lines), `101-108` (pause/resume text): all hardcoded Chinese.
  - Fix: Extract tray text to i18n resources, pass language preference via settings `language` field to tray thread.
  - Edge case: Rust backend has no i18n infrastructure. Need to create `tray_i18n` module with `TrayMessages` struct. Add `TrayCommand::UpdateLanguage` for runtime language switching. 'auto' must resolve to system language in Rust (via `GetUserDefaultLocaleName` on Windows).

- **M5-P0-5**: Default language changed to 'auto'
  - `ConfigContext.tsx:144-148`: `lang` initial value defaults to `'en'`, `detectSystemLang()` only called when `lang === 'auto'`.
  - Fix: Change default to `'auto'`. (Implemented together with M5-P0-1)

### M6 Settings & Cache (2 items)

- **M6-P0-1**: Configurable cache directory
  - `state.rs:194`: `cache_dir` hardcoded to `data_dir.join("cache")`; `paths.rs:96-103`: `resolve_cache_dir` based on `db_path`; settings page has no config item.
  - Fix: (1) Add `cache_dir_path` field to `ConfigSettings` and `UpdateSettingsBody`; (2) Add cache directory setting in Settings "Advanced" tab; (3) `resolve_cache_dir` prioritizes user-set path.
  - Edge case: `TaskManager.cache_dir` is `PathBuf` behind `Arc` (immutable). Runtime update requires refactoring to `Arc<RwLock<PathBuf>>`. Need DB migration for existing settings.

- **M6-P0-2**: Cache cleanup strategy + "Clear cache now" button
  - `SettingsView.tsx:1389-1391`: only `cache_ttl_days`, no cleanup strategy UI, no "clear now" button.
  - Fix: (1) Add auto-cleanup interval dropdown (daily/weekly/monthly/never); (2) Add "Clear cache now" button; (3) Toast notification on cleanup completion; (4) Storage stats show cache size and last cleanup time.
  - Edge case: TTL cleanup vs "clear now" race condition — must use mutex/lock. Active sync cleanup may corrupt sync — must skip cleanup during active syncs. Need background periodic cleanup task.

# Non-goals

- v0.10.0 milestone P1 issues are out of scope
- v0.11.0 milestone P2/P3 issues are out of scope
- No overall architecture refactor — only fix specific P0 issues from audit
- Do not modify v0.8.0 sync performance optimization features

# Acceptance examples

### Scenario: A1 — M1-P0-1 Drawer task list enhancement

WHEN user opens repository drawer on repository page
THEN drawer task list shows at least 5 columns (status/type/date/duration/error)
AND status column uses StatusCell component (with icon + color coding)
AND type column shows source/release (via i18n translation)
AND Tabs component uses variant="fullWidth"
AND runtime_config_snapshot parse failure shows fallback text without crash

### Scenario: A2 — M1-P0-2 Filter status values unified

WHEN user opens AdvancedFilterPanel status filter
THEN status options are success/failed/running/pending/cancelled/interrupted
AND selecting a status filters results consistent with TaskHistoryView status definitions

### Scenario: A3 — M1-P0-3 AdvancedFilterPanel i18n

WHEN system language is Chinese and user opens AdvancedFilterPanel
THEN all UI text displays as Chinese translations
AND no hardcoded English strings remain

### Scenario: A4 — M2-P0-1 DragOverlay centered

WHEN user initiates repository drag from drag handle
THEN floating card is centered on cursor position
AND no leftward offset

### Scenario: A5 — M2-P0-2 Dock icon unified

WHEN user views dock management page, DockBar, DragOverlay, and sidebar
THEN all dock icon locations use unified DockIcon component
AND icon color uses colorHash instead of hardcoded primary.main
AND icon text uses getDockIconText (Array.from) instead of charAt(0)
AND empty/null dock name falls back to default icon color

### Scenario: A6 — M2-P0-3 Delete confirmation modal

WHEN user clicks delete dock on dock management page
THEN DockDeleteConfirmModal appears instead of simple inline Dialog
AND modal shows sync item count, task record count, path overlap warning
AND modal provides "delete files" option

### Scenario: A7 — M3-P0-1 Short name parsing unified

WHEN backend parses any Git platform URL
THEN uses unified parse_repo_identity function
AND GitHub/Gitee/Gitea/Bitbucket returns owner/repo two segments
AND self-hosted GitLab multi-level paths correctly truncated
AND SSH URLs (git@host:owner/repo.git) handled correctly
AND URLs with credentials stripped before parsing
AND query/fragment stripped from URL before parsing

### Scenario: A8 — M3-P0-2 Invalid URL truncation

WHEN user enters invalid URL in batch add repositories
THEN parseRepoName fallback truncates long URL (37 chars + "...")
AND preview table URL column has maxWidth + text-overflow: ellipsis
AND Tooltip shows full URL

### Scenario: A9 — M3-P0-3 Table column width limits

WHEN repository table displays long repository names
THEN column widths have maxWidth limits
AND text cells have overflow: hidden + textOverflow: ellipsis + whiteSpace: nowrap
AND Tooltip shows full information

### Scenario: A10 — M3-P0-4 Frontend short name consistent with backend

WHEN user sees short name in batch add preview
THEN short name matches backend's actual stored owner/repo
AND frontend obtains short name via backend API, not self-parsing

### Scenario: A11 — M4-P0-1 PageContainer unified

WHEN user navigates from overview to repository management or storage stats page
THEN page content width is consistent with pages using PageContainer
AND RepositoryView and StorageStatsView are wrapped by PageContainer
AND data-dense pages may use larger maxWidth (e.g., xl: 1600)

### Scenario: A12 — M4-P0-2 Custom color Collapse

WHEN user selects non-"custom" theme on settings page
THEN custom color editing area collapses and hides
AND only expands when "custom" theme is selected

### Scenario: A13 — M5-P0-1 Wizard language selection

WHEN first-time user opens installation wizard
THEN wizard welcome page shows language selection dropdown
AND language choice applies to both wizard UI and runtime language

### Scenario: A14 — M5-P0-2 No CMD black window

WHEN user launches RepoHarbor via installer shortcut
THEN no CMD window appears
AND shortcut directly points to repoharbor-server.exe

### Scenario: A15 — M5-P0-3 Autostart no CMD

WHEN system boots and autostarts RepoHarbor
THEN no CMD window appears
AND registry value directly points to repoharbor-server.exe
AND exe path is properly quoted in registry (handles spaces)

### Scenario: A16 — M5-P0-4 Tray menu i18n

WHEN system language is English and user views tray menu
THEN menu items, tooltip, and status lines display in English
AND when system language is Chinese, they display in Chinese
AND runtime language switch updates tray without restart

### Scenario: A17 — M5-P0-5 Default language auto-detect

WHEN first-time user launches RepoHarbor (no language set)
THEN default language is 'auto'
AND system auto-detects and uses system language

### Scenario: A18 — M6-P0-1 Configurable cache directory

WHEN user sets cache directory path in Settings "Advanced" tab
THEN cache directory path is saved to configuration
AND resolve_cache_dir prioritizes user-set path
AND cache operations use the new directory path
AND TaskManager cache_dir update does not require restart

### Scenario: A19 — M6-P0-2 Cache cleanup strategy

WHEN user views cache settings on settings page
THEN can select auto-cleanup interval (daily/weekly/monthly/never)
AND can click "Clear cache now" button
AND Toast notification shows cleaned space on completion
AND cleanup is skipped during active syncs (race condition handled)
AND storage stats page shows cache size and last cleanup time

# Constraints and invariants

- Do not break v0.8.0 sync performance optimization features
- Frontend uses MUI component library, follows existing code style
- Backend uses Rust, follows tracing logging standard (structured fields, lowercase past-tense, entity IDs)
- All new UI text must go through i18n `t()` calls — both `en.json` and `zh-CN.json`
- Commit messages follow conventional commits format, English only, no CJK
- No direct commits to main branch
- All merges use Squash merge
- Fetch remote main updates and merge into common branch before pushing
- `runtime_config_snapshot` JSON parse failures must be handled gracefully (fallback text, warning log with task_id)
- `charAt(0)` must not be used for user-generated strings — use `Array.from(name)[0]` for emoji/surrogate pair safety
- URL parsing must strip credentials, query, and fragment before extracting owner/repo
- Autostart registry paths must be quoted to handle spaces in exe path
- Cache cleanup must be skipped during active syncs to prevent corruption
- TaskManager cache_dir must support runtime update (refactor to `Arc<RwLock<PathBuf>>`)
- Rust tray i18n must support runtime language switching without restart

# Decisions

- D1: Adopt audit report recommendation — backend unified `parse_repo_identity` function, frontend gets short name via backend API
- D2: Wizard language selection placed on welcome page (no new step), keeping 4-step wizard
- D3: Tray i18n via settings `language` field passed to tray thread; create `tray_i18n` module with `TrayMessages` struct
- D4: Cache directory config in Settings "Advanced" tab, interaction similar to `db_path`
- D5: Cache cleanup API adds `POST /api/settings/cache/clear` endpoint
- D6: Portable `start.bat` removes `pause`, uses `start /b` to launch
- D7: `runtime_config_snapshot` parse failures show fallback text ("unknown") and log `warn!` with task_id — no crash
- D8: `getDockIconText` uses `Array.from(name)[0]` instead of `charAt(0)` for emoji/surrogate pair safety; `colorHash` handles null/empty name with default color fallback
- D9: `parse_repo_identity` strips credentials (`user:token@`), query (`?`), and fragment (`#`) from URL before parsing; handles SSH format (`git@host:owner/repo.git`)
- D10: Autostart registry value must be quoted: `"C:\path\to\repoharbor-server.exe"` to handle spaces in path
- D11: Rust tray i18n creates `tray_i18n` module; adds `TrayCommand::UpdateLanguage`; 'auto' resolves via `GetUserDefaultLocaleName` on Windows
- D12: `TaskManager.cache_dir` refactored to `Arc<RwLock<PathBuf>>` to support runtime update without restart; DB migration adds `cache_dir_path` column to settings table
- D13: Cache cleanup uses mutex lock; cleanup skipped when active syncs are running; background periodic cleanup task scheduled via tokio
- D14: Verify `windows_subsystem = "windows"` in Cargo.toml for `repoharbor-server` to prevent CMD window flash on direct exe launch
- D15: Supervisor Change with 6 children (child-m1 through child-m6), each covering one audit module; all children can run in parallel (no inter-dependencies); `children.yaml` defines acceptance_index A1-A19 and covers mapping
- D16: Multi-session coordination (option A) — current session orchestrates, subagents handle each child task in parallel; user explicitly requested subagent-based development

# Open questions

(none — all questions resolved during shape clarification and edge case review)

# Verification expectations

- `cargo build --release -p repoharbor-server` compiles successfully
- `cargo clippy -- -D warnings` no warnings
- `cd frontend && npm run build` builds successfully
- `cargo test` tests pass
- Frontend: no hardcoded English strings in AdvancedFilterPanel (all `t()` calls)
- Backend: short name parsing unified to single `parse_repo_identity` function
- Installer shortcut and autostart registry point to exe, not bat
- Tray menu text displays according to language setting
- Cache directory is configurable with "clear now" button
- `Array.from` used instead of `charAt(0)` for dock icon text
- Autostart registry path properly quoted
- `runtime_config_snapshot` parse failure handled gracefully
- Cache cleanup skipped during active syncs
