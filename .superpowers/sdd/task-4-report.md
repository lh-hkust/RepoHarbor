# Task 4 Report: 创建 sea-orm-migration baseline

## Files Created/Modified

1. **Created:** `crates/core/src/db/migration/m20250902_initial.rs` — Baseline migration with all 11 tables, 5 indexes, and default settings data
2. **Modified:** `crates/core/src/db/migration/mod.rs` — Added `Migrator` struct with `MigratorTrait` implementation

## Commit Hash

`79f6d89`

## TDD Evidence

### RED

After adding `pub mod m20250902_initial;` and `Migrator` to `mod.rs` but before creating the migration file:

```
error[E0583]: file not found for module `m20250902_initial`
 --> crates\core\src\db\migration\mod.rs:3:1
  |
3 | pub mod m20250902_initial;
  | ^^^^^^^^^^^^^^^^^^^^^^^^^^
  |
  = help: to create the module `m20250902_initial`, create file "crates\core\src\db\migration\m20250902_initial.rs"
error: could not compile `repoharbor-core` (lib) due to 1 previous error
```

### GREEN

After creating `m20250902_initial.rs` with all tables:

```
warning: `repoharbor-core` (lib) generated 3 warnings
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 7.24s
```

(3 warnings are pre-existing dead_code warnings unrelated to this change)

## All 11 Tables Created

1. `root_directories` — id TEXT PK, path TEXT NOT NULL UNIQUE, created_at
2. `folder_groups` — id TEXT PK, root_id FK→root_directories, path, UNIQUE(root_id, path)
3. `sync_items` — id TEXT PK, source_url, repo_url, branch, source_path, item_type, mirror, proxy, exclude_patterns, release_filter, last_status, last_synced_at, last_commit, dock_id, repo_id, local_path_override, sync_frequency, updated_at, current_state, created_at
4. `destinations` — id TEXT PK, item_id FK→sync_items, root_id FK→root_directories, folder_group, destination_name, mode, UNIQUE(item_id, root_id, folder_group, destination_name)
5. `schedules` — item_id TEXT PK FK→sync_items, cron, enabled, created_at
6. `run_logs` — id TEXT PK, item_id FK→sync_items, status, commit, files_added/modified/deleted, error_message, started_at, finished_at, created_at
7. `settings` — key TEXT PK, value, updated_at
8. `git_repositories` — id TEXT PK, url TEXT NOT NULL UNIQUE, protocol, platform, owner, repo, repo_created_at, repo_updated_at, created_at
9. `docks` — id TEXT PK, name, root_path UNIQUE, naming_strategy, default_proxy, default_sync_frequency, scheduler_enabled, created_at
10. `dock_repositories` — dock_id + repo_id composite PK, dock_id FK→docks, repo_id FK→git_repositories, added_at
11. `sync_tasks` — id TEXT PK, sync_item_id, dock_id, status, commit, files_added/modified/deleted, error_message, started_at, finished_at, source, cancel_requested, progress_phase/current/total, error_category, dock_snapshot, created_at

## Indexes (5 on sync_tasks)

1. `idx_sync_tasks_started_at` ON sync_tasks(started_at)
2. `idx_sync_tasks_dock_id` ON sync_tasks(dock_id)
3. `idx_sync_tasks_status` ON sync_tasks(status)
4. `idx_sync_tasks_source` ON sync_tasks(source)
5. `idx_sync_tasks_cancel_requested` ON sync_tasks(cancel_requested)

## Default Settings Data

- `cache_ttl_days` = '7'
- `pause_timeout_hours` = '24'
- `theme` = 'light'

## Notes

- sea-query 1.0.2 API: `foreign_key()` takes `&mut ForeignKeyCreateStatement` (not owned), so `.to_owned()` must NOT be called on foreign key chains inside `Table::create()`
- `ColumnDef::unique()` does not exist; use `.unique_key()` instead
- `down()` is a no-op as specified (no table drops on rollback)
- All tables use `IF NOT EXISTS` for idempotency