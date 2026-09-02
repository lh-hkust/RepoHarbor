# Task 4 Review Package: 创建 sea-orm-migration baseline

## Change: repository-orm-refactoring
## Task: 4 (创建 sea-orm-migration baseline)
## Base: 1457ae2
## Head: 79f6d89
## Review Mode: thorough

## Task Brief

Read: `.superpowers/sdd/task-4-brief.md`

## Implementer Report

Read: `.superpowers/sdd/task-4-report.md`

## Code Changes

- **Created:** `crates/core/src/db/migration/m20250902_initial.rs` (764 lines)
- **Modified:** `crates/core/src/db/migration/mod.rs` (15 lines)

## Review Focus Areas

1. **Schema completeness:** All 11 tables present with correct columns?
2. **Primary keys:** Settings uses `key` (not `id`), Schedules uses `item_id`, DockRepositories has composite PK?
3. **Foreign keys:** All FK constraints defined with correct ON DELETE CASCADE?
4. **Unique constraints:** root_directories(path), folder_groups(root_id, path), destinations(item_id, root_id, folder_group, destination_name), git_repositories(url), docks(root_path)?
5. **Indexes:** 5 indexes on sync_tasks?
6. **Default data:** 3 settings rows inserted?
7. **Idempotency:** All tables use IF NOT EXISTS, indexes use IF NOT EXISTS?
8. **Data migration columns:** sync_items includes release_filter, dock_id, repo_id, local_path_override, sync_frequency, updated_at, current_state? sync_tasks includes source, cancel_requested, progress_phase/current/total, error_category, dock_snapshot?
9. **down() method:** Is it a no-op?
10. **Migrator struct:** Correctly set up with MigratorTrait?

## Known Minor Issue

The `idx_sync_tasks_started_at` index doesn't specify DESC ordering. Original SQL was:
```sql
CREATE INDEX IF NOT EXISTS idx_sync_tasks_started_at ON sync_tasks(started_at DESC);
```
But the migration code just uses `.col(SyncTasks::StartedAt)` without `.desc()`. This is a minor optimization issue, not a correctness issue.

## Spec Requirements

From `openspec/changes/repository-orm-refactoring/specs/orm-data-layer/spec.md`:
- "系统 SHALL 使用 sea-orm-migration 作为唯一的数据库迁移系统"
- "所有现有 schema 变更 SHALL 合并为 sea-orm-migration 格式的单一迁移序列"
- "迁移 MUST 保持幂等性——对已有数据库执行时不得报错或重复执行已完成的变更"

## Risk Signals

Check for:
- Missing tables or columns (compare with SQL schema + data migrations)
- Incorrect column types (TEXT vs INTEGER)
- Missing foreign keys
- Missing unique constraints
- Non-idempotent operations (missing IF NOT EXISTS)