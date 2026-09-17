# Changelog

All notable changes to RepoHarbor will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Repository detail fields (license, description, default_branch) with database migration m20260916
- Scheduler named-schedule format support (hourly, daily:HH:MM, weekly:D:HH:MM) alongside duration format
- Extended settings: custom theme colors, sync performance tuning (max concurrent syncs, timeout, retry), notification preferences (sync events, disk warnings, auth events, email digest)
- Sync item search bar and multi-filter (by status and type) in SyncItemListView
- Notification settings synchronization to backend API with debounced save
- Repository detail panel showing license, default branch, and description
- SIT API test script for Sprint 3 integration testing

### Changed

- SettingsView loads custom colors, performance, and data lifecycle settings from API on mount
- NotificationContext persists notification preferences to backend settings API
- RepositoryView fetches and displays RepositoryDetail (license, description, default_branch)
- SyncItemListView enhanced with search query, status filter, and type filter

### Fixed

- Sidebar useMemo hook violation causing white screen in browser (React Rules of Hooks)
- Repository detail endpoint now returns persisted license/description/default_branch instead of None
- SettingsView removed unsafe type casting workaround for settings update

## [0.3.0] - 2026-09-17

### Added

- Core sync engine with multi-destination support (sync to multiple local paths per source)
- Async task manager with real-time progress tracking and cancellation
- Release filter with checksum protection for GitHub/GitLab release assets
- Scheduler engine with per-dock toggle and configurable intervals
- Storage dashboard with usage statistics, trend charts, and platform breakdown
- Containerized deployment support (Dockerfile with multi-stage build)
- Background daemon/tray mode for Windows desktop integration
- Inno Setup installer for Windows (portable + installer variants)
- CI/CD pipeline with multi-OS testing (Ubuntu + Windows, Rust + frontend)
- Bilingual documentation (English + Chinese) following Diátaxis framework
- Runtime config snapshot system for task history audit trail
- Rule-based error classification with exclusion patterns
- Disk space protection with threshold-based sync blocking
- Git platform abstraction layer (GitHub + GitLab + self-hosted GitLab)
- Platform quota tracking and rate-limit awareness
- URL-driven routing with react-router-dom (HashRouter)
- Interactive URL/path components with click-to-open support
- Delete-preview endpoint with cascade impact visualization
- Settings API for default landing page, font size, and theme preferences

### Changed

- Migrated frontend UI from Radix UI to Material UI (MUI) v6 design system
- Replaced CSS variable theme system with MUIThemeProvider and CssBaseline
- Unified all rectangular elements to consistent border radius
- Replaced recharts ResponsiveContainer with custom useContainerWidth hook
- Refactored StorageStatsView, RepositoryView, SettingsView, and TaskHistoryView into MUI components
- Merged 4-tab layout into 2-tab layout with 6-section overview
- Config schema migrated from v3 to v4 with multi-destination support

### Fixed

- Sparse-checkout path normalization on Windows
- SQLite multi-alter migration compatibility
- Stats routes returning zeros on empty cache
- formatSize negative value crash
- Emotion insertionPoint NotFoundError white screen
- react-is v19 incompatibility with React 18
- Inno Setup PChar type errors and LoadStringFromFile type mismatches
- CSRF origin validation and URL scheme guard hardening
- Path::starts_with security validation for filesystem access

### Security

- Redacted credentials from git stderr output
- Added path validation and CSRF protection on POST /api/fs/open endpoint
- Parameterized sea-orm queries to prevent SQL injection in platform management

## [0.2.0] - 2026-08-20

### Added

- Storage space analysis feature (disk usage endpoint, DiskUsageBar component)
- Storage stats page with donut chart, stat cards, and dock details
- Source/release breakdown in storage statistics
- Size sort and filter on list endpoints
- Disk space threshold setting in Settings Program tab
- Storage snapshot collection with tiered architecture
- Frontend interaction foundation (DashboardView, InteractiveUrl, InteractivePath)
- Repository list UX redesign with five-column aggregated table
- Hover action buttons (sync/stop, pause/resume, delete)
- Cascade delete with file-level impact preview
- SyncItem `paused` field and scheduler skip logic
- TaskHistoryView with sub-components, pagination, and error states
- StatusCell, FileChangesCell, ErrorCell, SortableHeader, ConfigSnapshotCell components
- RuntimeConfigSnapshot model for task audit trail
- POST /api/fs/open endpoint with path validation
- GET /api/dashboard/summary aggregation endpoint
- URL query parameter support for filter and task_id

### Changed

- Replaced conditional rendering with Routes and HashRouter
- Refactored Sidebar to use NavLink for URL-driven navigation
- Decomposed RepositoryView into focused sub-components
- Removed app-layer sort in favor of SQL ORDER BY

### Fixed

- Dock editing and file migration with path overlap detection
- Dock-level scheduler toggle and task cancellation
- Release cleanup confirmation with two-phase sync and manifest exclusion
- Sync item modify/delete guidance with move_files parameter
- Naming strategy validation with path separator normalization

## [0.1.0] - 2026-08-14

### Added

- Three-crate Rust workspace (core, server, desktop) with Vite frontend
- Error types and domain models for core crate
- Path resolution and license type identification
- Config model with v3 to v4 migration and validation
- SQLite schema and repository traits
- SqliteRepository with full CRUD operations
- Git CLI wrapper with shallow clone and sparse checkout support
- Sync engine with compare_trees, apply_sync, and exception detection
- Axum HTTP server with state management and CLI entry point
- Repository design document and Git conventions guide
- OpenSpec change workflow for core sync engine

[Unreleased]: https://github.com/l00511986/RepoHarbor/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/l00511986/RepoHarbor/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/l00511986/RepoHarbor/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/l00511986/RepoHarbor/releases/tag/v0.1.0
