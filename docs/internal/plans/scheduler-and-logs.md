# Implementation Plan: scheduler-and-logs

## Change Overview

Address Phase 3 gaps: sync scheduler, enhanced running logs, log cleanup, and first-time setup wizard.

## Scope

### Feature A: Sync Scheduler Engine
- Parse `sync_frequency` field (interval format: "1d", "12h", "30m"; cron format: "0 */6 * * *")
- Background tokio task: every 60s check items with sync_frequency set, auto-execute due items
- Concurrency control: skip items currently syncing
- API: GET /api/scheduler/status, POST /api/scheduler/toggle
- Frontend: sync_frequency field in AddSyncItemModal, scheduler toggle in Settings → Program

### Feature B: Enhanced Running Logs
- Backend: TaskFilter (item_id, dock_id, repo_id, status, date_from, date_to), TaskSort, pagination
- Add `error_category` column to sync_tasks table
- API: Extended GET /api/sync-tasks with filter/sort/pagination params
- Frontend: Enhanced TaskHistoryView with filters, sorting, pagination, fault classification

### Feature C: Log Cleanup Strategy
- Add `log_retention_days` (default 30) and `log_retention_count` (default 1000) to Settings
- Add `cleanup_old_tasks` to SyncTaskRepository
- API: POST /api/logs/cleanup, GET /api/logs/stats
- Scheduler runs cleanup daily
- Frontend: retention settings in Settings → Program, manual cleanup button

### Feature D: First-Time Setup Wizard
- Detect first run (no docks + no sync items)
- Wizard modal: Welcome → Default storage path → Create first dock → (optional) Add repo
- Store `wizard_completed` flag in settings

## Implementation Tasks

### Task 1: Backend - Scheduler Engine (core/scheduler.rs + server changes)
Files to modify/create:
- NEW: crates/core/src/scheduler.rs (parse_frequency, should_sync_now, SchedulerState)
- MODIFY: crates/core/src/lib.rs (add pub mod scheduler)
- MODIFY: crates/core/src/repository.rs (add SyncItemRepository::list_due_for_sync)
- MODIFY: crates/core/src/db.rs (implement list_due_for_sync)
- MODIFY: crates/server/src/state.rs (add scheduler state: enabled, handle)
- MODIFY: crates/server/src/main.rs (spawn scheduler loop)
- NEW: crates/server/src/routes/scheduler.rs (status, toggle endpoints)
- MODIFY: crates/server/src/routes/mod.rs (add scheduler routes)
- MODIFY: Cargo.toml (add cron dependency)

### Task 2: Backend - Enhanced Task Queries + Log Cleanup
Files to modify/create:
- MODIFY: crates/core/src/models.rs (add TaskFilter, TaskSort, TaskListResponse, error_category to SyncTask/NewSyncTask)
- MODIFY: crates/core/src/repository.rs (extend SyncTaskRepository with list_filtered, count_filtered, cleanup_old)
- MODIFY: crates/core/src/db.rs (implement new methods, add error_category column via migration)
- NEW: crates/core/migrations/004_scheduler_and_logs.sql (add error_category, index on started_at)
- MODIFY: crates/server/src/routes/tasks.rs (extended query params, pagination response)
- MODIFY: crates/server/src/routes/sync.rs (populate error_category on failure)
- MODIFY: crates/core/src/models.rs (add log_retention_days, log_retention_count, wizard_completed to Settings)
- MODIFY: crates/server/src/routes/settings.rs (new settings fields)

### Task 3: Frontend - Scheduler UI + Enhanced Logs + Wizard
Files to modify/create:
- MODIFY: frontend/src/domain.ts (add scheduler types, TaskFilter, TaskListResponse)
- MODIFY: frontend/src/api.ts (add scheduler, enhanced task, cleanup APIs)
- MODIFY: frontend/src/context/ConfigContext.tsx (add scheduler state)
- MODIFY: frontend/src/components/Sidebar.tsx (scheduler status indicator)
- MODIFY: frontend/src/components/AddSyncItemModal.tsx (add sync_frequency field)
- MODIFY: frontend/src/components/SettingsView.tsx (scheduler toggle, retention settings)
- MODIFY: frontend/src/components/TaskHistoryView.tsx (enhanced filters, sorting, pagination)
- NEW: frontend/src/components/SetupWizard.tsx (first-time wizard)
- MODIFY: frontend/src/App.tsx (wizard trigger on first run)
- MODIFY: frontend/src/i18n.ts (new translation keys)

### Task 4: Integration Build Verification
- cargo build --release
- npm run build
- cargo test
- npx tsc --noEmit

## Execution Order

1. Task 1 + Task 2 (backend, can run in parallel via subagents)
2. Task 3 (frontend, depends on backend API)
3. Task 4 (build verification)

## Conventions

- No comments in code unless asked
- Follow existing code style (Rust: snake_case, TypeScript: camelCase)
- Use existing patterns (trait-based repository, Arc<dyn> in AppState)
- Settings stored as key-value in SQLite settings table
- Frontend uses i18n for all user-visible strings