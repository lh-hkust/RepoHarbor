# UX Audit Sprint Summary

This document reorganizes all changes from Sprint 1–4 by category (Defect Fixes vs Requirement Enhancements) and by module.

## Overview

| Sprint | Source | Changes | Defects Fixed | Enhancements Added |
| --- | --- | --- | --- | --- |
| Sprint 1 | UX Audit Report v0.6.0 | 4 Changes, 27 acceptance items | 15 | 12 |
| Sprint 2 | UX Audit Report v0.6.0 | 5 Changes, 34 acceptance items | 14 | 20 |
| Sprint 3 | Verification Audit | 9 subagents, 24 defects | 22 | 2 |
| Sprint 4 | User feedback round 2 | 5 subagents, 8 issues | 6 | 2 |
| **Total** | | **23 changes** | **57 defects** | **36 enhancements** |

---

## Category A: Defect Fixes (缺陷修复)

### A1. Layout & Visual Consistency

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S1-A1~A4 | Sprint 1 | Settings page double maxWidth (800+600), layout fragmentation, double padding | SettingsView.tsx, PageContainer.tsx |
| S1-A7 | Sprint 1 | Theme Card hover effect causing form jitter in SettingsView | SettingsView.tsx |
| S1-A8~A11 | Sprint 1 | Dock form always expanded, SortableDockList borderBottom style, typography hierarchy h5→h6, visual spacing | SettingsView.tsx, SortableDockList.tsx |
| S3-P3-1 | Sprint 3 | SetupWizard workflow step gap too small (0.5→2) | SetupWizard.tsx |
| S3-P3-3 | Sprint 3 | SetupWizard dock subfolder indentation inconsistent (ml:2.5→pl:20px) | SetupWizard.tsx |
| S3-P3-9 | Sprint 3 | DockCenterView sync item list spacing insufficient | DockCenterView.tsx |
| S3-P3-12 | Sprint 3 | SettingsView TabPanel no transition animation (added Fade) | SettingsView.tsx |
| S3-P3-14 | Sprint 3 | EmptyState illustration color incorrect (added text.secondary) | EmptyState.tsx |

### A2. Missing Entry Points & Navigation

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S1-A14~A16 | Sprint 1 | /docks no add button, empty state navigates to settings instead of inline modal | DockListView.tsx, DockFormModal.tsx |
| S1-A17 | Sprint 1 | Sidebar DockList missing add button in section header | Sidebar.tsx |
| S1-A18~A19 | Sprint 1 | /sync-items no add button, empty state no action | SyncItemManagementView.tsx |
| S2-A22 | Sprint 2 | TaskHistoryView repo_name not clickable | TaskHistoryView.tsx |
| S2-A24 | Sprint 2 | RepositoryView dock_names not clickable | RepositoryView.tsx |
| S2-A26 | Sprint 2 | StorageStatsView missing "manage dock" link | StorageStatsView.tsx |
| S2-A27 | Sprint 2 | DockCenterView back button uses navigate(-1), non-deterministic | DockCenterView.tsx |
| S3-P2-11 | Sprint 3 | RepoRow dock_names still not clickable (Sprint 2 fix incomplete) | RepoRow.tsx |
| S4-Issue-2-3 | Sprint 4 | Batch add repos entry point missing from RepoToolbar | RepoToolbar.tsx, RepositoryView.tsx |

### A3. Empty State & User Guidance

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S1-A21~A26 | Sprint 1 | EmptyState component enhancement, multiple views missing empty state actions | EmptyState.tsx, SyncItemManagementView.tsx, TaskHistoryView.tsx, RepoTable.tsx, DockCenterView.tsx |
| S3-P3-4 | Sprint 3 | DashboardView Getting Started checklist not persisted to localStorage | DashboardView.tsx |

### A4. Form & Input Issues

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S2-A1~A3 | Sprint 2 | AddSyncItemModal missing warehouse selector, dock selector hidden in some modes, item type not editable | AddSyncItemModal.tsx |
| S2-A8~A9 | Sprint 2 | Sync frequency no presets, priority scale inconsistent (1-5 vs 0-3) | AddSyncItemModal.tsx, BatchEditPropertiesModal.tsx |
| S3-P1-9 | Sprint 3 | AddSyncItemModal buildPatch not sending item_type diff | AddSyncItemModal.tsx, domain.ts |
| S3-P2-12 | Sprint 3 | AddSyncItemModal sync_timeout_seconds validation inconsistent | AddSyncItemModal.tsx |
| S3-P3-8 | Sprint 3 | DockFormModal validation messages using Typography instead of FormHelperText | DockFormModal.tsx |
| S4-Issue-2-4 | Sprint 4 | Repository URL input no validation (allows newlines, invalid formats) | RepositoryModal.tsx |
| S4-Issue-3 | Sprint 4 | Sync item URL display issues (invalid URLs causing layout deformation) | SyncItemTableRow.tsx, BatchAddReposModal.tsx, AddSyncItemModal.tsx |

### A5. Interaction & Confirmation Missing

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S3-P1-10 | Sprint 3 | Scheduler toggle no confirmation when running tasks exist | DashboardView.tsx, SettingsView.tsx |
| S3-P1-11 | Sprint 3 | "Stop All" button no confirmation dialog | DockCenterView.tsx |
| S3-P2-10 | Sprint 3 | Batch delete/move no confirmation dialogs | DockCenterView.tsx |
| S3-P3-10 | Sprint 3 | Sidebar collapsed Tooltip no enter delay | Sidebar.tsx |

### A6. Backend & API Issues

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S3-P0-5 | Sprint 3 | export_test.rs 3 tests failing: missing serde defaults, missing MergeMode::Skip, missing "docks" in valid_groups | config.rs, routes/config.rs |
| S4-Issue-1 | Sprint 4 | Root path uniqueness constraint preventing docks with same root path | routes/docks.rs |
| S4-Issue-2-1 | Sprint 4 | Delete repository returns 403 (missing X-Confirm-Delete header) | api.ts |
| S4-Issue-2-2 | Sprint 4 | Remove from dock not working (using URL param instead of repo.dock_ids) | RepoRow.tsx |

### A7. Visual Polish & Accessibility

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S3-P2-9 | Sprint 3 | DashboardView/StorageStatsView using wrong i18n key `settingsDocks` instead of `docks` | DashboardView.tsx, StorageStatsView.tsx |
| S3-P2-15 | Sprint 3 | DockBar colorHash not handling undefined preset name | DockBar.tsx |
| S3-P3-2 | Sprint 3 | SetupWizard toast timeout too short (1500ms→3000ms) | SetupWizard.tsx |
| S3-P3-5 | Sprint 3 | FolderPickerModal list items no hover feedback | FolderPickerModal.tsx |
| S3-P3-6 | Sprint 3 | FolderPickerModal breadcrumb last segment not distinguishable | FolderPickerModal.tsx |
| S3-P3-7 | Sprint 3 | DockListView drag handle no visual feedback | DockListView.tsx |
| S3-P3-11 | Sprint 3 | RepositoryView label text overflow (no whiteSpace nowrap) | RepositoryView.tsx |
| S3-P3-13 | Sprint 3 | DockBar preset color text contrast insufficient | DockBar.tsx |
| S3-P2-13 | Sprint 3 | ESLint 3 errors + 56 warnings (reduced to 0 errors + 6 warnings) | Multiple files |

### A8. Component Visibility & UX Issues

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S4-Issue-4 | Sprint 4 | Sidebar scheduler toggle not visible (conditional rendering hiding it when unloaded) | Sidebar.tsx |
| S4-Issue-5 | Sprint 4 | DockBar not centered, showing globally, overlapping sidebar (fixed→sticky, moved to main content) | DockBar.tsx, App.tsx |

---

## Category B: Requirement Enhancements (需求增强)

### B1. Shared Components & Architecture

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S1-A1 | Sprint 1 | Created PageContainer shared component (responsive maxWidth, unified padding, mx auto) | PageContainer.tsx |
| S1-A21 | Sprint 1 | Enhanced EmptyState with illustration prop, maxWidth prop, spacing optimization | EmptyState.tsx |
| S1-A15 | Sprint 1 | Created DockFormModal inline creation component | DockFormModal.tsx |
| S2-A29~A34 | Sprint 2 | Dock management architecture unification: Settings > Docks config-only, DockListView as CRUD center, DockCenterView editing | SettingsView.tsx, DockListView.tsx, DockCenterView.tsx |

### B2. AddSyncItemModal Enhancement

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S2-A4~A7 | Sprint 2 | Added per-item proxy, exclude_patterns (chip input), mirror mode checkbox, custom local path override | AddSyncItemModal.tsx, domain.ts |
| S2-A10 | Sprint 2 | Extended ItemPatch type with mirror and local_path_override fields | domain.ts |
| S2-A11 | Sprint 2 | AddSyncItemModal opens from /sync-items with independent warehouse and dock selection | AddSyncItemModal.tsx, SyncItemManagementView.tsx |

### B3. FolderPickerModal & Backend API

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S2-A12 | Sprint 2 | FolderPickerModal removed native showDirectoryPicker(), pure custom modal | FolderPickerModal.tsx |
| S2-A13~A14 | Sprint 2 | Backend GET /api/fs/drives endpoint, FolderPickerModal uses real drive list | routes/fs.rs, FolderPickerModal.tsx |
| S2-A15 | Sprint 2 | system-browse API allows browsing any path in settings/wizard context | routes/fs.rs |
| S2-A16 | Sprint 2 | SetupWizard path separator using navigator.platform detection | SetupWizard.tsx |

### B4. Sidebar & Navigation Enhancement

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S2-A17~A18 | Sprint 2 | Sidebar collapse toggle for all screen sizes, localStorage persistence | Sidebar.tsx |
| S2-A19~A21 | Sprint 2 | Collapsed sidebar: icon+Tooltip buttons, language switch retains text, scheduler status dot | Sidebar.tsx |
| S2-A23 | Sprint 2 | TaskHistoryView reads URL filter params for Dashboard "view failed" button | TaskHistoryView.tsx |
| S2-A25 | Sprint 2 | RepositoryView Tasks tab task rows clickable | RepositoryView.tsx |
| S2-A28 | Sprint 2 | DockCenterView "view all repositories" link | DockCenterView.tsx |
| S2-A32 | Sprint 2 | Scheduler toggle unified: global in sidebar, per-dock in DockListView | Sidebar.tsx, DockListView.tsx |

### B5. Settings & Configuration Enhancement

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S1-A5 | Sprint 1 | SettingsView Advanced tab save/restart button row spans full width | SettingsView.tsx |
| S1-A6 | Sprint 1 | DashboardView maxWidth 1200 replaced with PageContainer | DashboardView.tsx |
| S1-A13 | Sprint 1 | Dock form expand/collapse state consistent within session | SettingsView.tsx |
| S2-A33 | Sprint 2 | Settings tab "Docks" renamed to config-oriented name | SettingsView.tsx |

### B6. Batch Operations & Validation

| ID | Sprint | Description | Files |
| --- | --- | --- | --- |
| S4-Issue-2-3 | Sprint 4 | Batch add repos modal with dock selection | RepoToolbar.tsx, BatchAddReposModal.tsx |
| S4-Issue-2-4 | Sprint 4 | Repository URL input validation (rejects newlines, invalid prefixes) | RepositoryModal.tsx |
| S4-Issue-3 | Sprint 4 | SyncItemTableRow URL truncation with ellipsis, actions nowrap | SyncItemTableRow.tsx |

---

## Sprint Archive Index

| Sprint | Archive Location | Commit | Status |
| --- | --- | --- | --- |
| Sprint 1 | `docs/comet/archive/2026-09-28-ux-sprint1/` | Multiple (squash merged) | Archived |
| Sprint 2 | `docs/comet/archive/2026-09-24-ux-sprint2/` | Multiple (squash merged) | Archived |
| Sprint 3 | `docs/comet/archive/2026-09-28-ux-sprint3/` | `81890ac` (squash merged) | Archived |
| Sprint 4 | `docs/comet/archive/2026-09-28-ux-sprint4/` | `ad9d02e` (squash merged) | Archived |

## Spec Locations

Shared specs are in `docs/comet/specs/`:
- `add-entry-points/` — Sprint 1 Change 3
- `empty-state-guidance/` — Sprint 1 Change 4
- `settings-docks-visual/` — Sprint 1 Change 2
- `settings-width-layout/` — Sprint 1 Change 1
- `add-sync-item-modal/` — Sprint 2 Change 5 (in archive)
- `cross-entity-nav/` — Sprint 2 Change 8 (in archive)
- `dock-mgmt-unification/` — Sprint 2 Change 9 (in archive)
- `folder-picker-modal/` — Sprint 2 Change 6 (in archive)
- `sidebar-collapse/` — Sprint 2 Change 7 (in archive)

Sprint 3 and Sprint 4 did not create separate spec files — their changes are documented in their respective archive `brief.md` files.
