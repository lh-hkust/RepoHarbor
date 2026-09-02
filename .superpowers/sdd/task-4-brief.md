# Task 4: 创建 sea-orm-migration baseline

## Task Description

创建 sea-orm-migration baseline 迁移文件，包含全部 11 张表的 CREATE TABLE IF NOT EXISTS、外键、索引和默认数据。设置 Migrator 结构体。验证迁移可对空数据库执行。

**重要纠正：** 计划文档中的迁移代码有误（settings 表使用了 `BigInteger("id")` 主键，但实际 schema 使用 `key TEXT PRIMARY KEY`）。以下提供完整的正确 schema。

## Files

- Create: `crates/core/src/db/migration/m20250902_initial.rs`
- Modify: `crates/core/src/db/migration/mod.rs`

## Interfaces

- Consumes: Task 2 的 migration 模块
- Produces: `migration::Migrator` 结构体，可对空数据库执行全部建表

## Complete Database Schema (11 tables)

### Table 1: root_directories
```sql
CREATE TABLE IF NOT EXISTS root_directories (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(path)
);
```

### Table 2: folder_groups
```sql
CREATE TABLE IF NOT EXISTS folder_groups (
    id TEXT PRIMARY KEY,
    root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(root_id, path)
);
```

### Table 3: sync_items
```sql
CREATE TABLE IF NOT EXISTS sync_items (
    id TEXT PRIMARY KEY,
    source_url TEXT NOT NULL,
    repo_url TEXT NOT NULL,
    branch TEXT NOT NULL DEFAULT '',
    source_path TEXT NOT NULL DEFAULT '',
    item_type TEXT NOT NULL DEFAULT 'repo',
    mirror INTEGER NOT NULL DEFAULT 0,
    proxy TEXT,
    exclude_patterns TEXT NOT NULL DEFAULT '[]',
    release_filter TEXT,
    last_status TEXT,
    last_synced_at TEXT,
    last_commit TEXT,
    dock_id TEXT,
    repo_id TEXT,
    local_path_override TEXT,
    sync_frequency TEXT,
    updated_at TEXT,
    current_state TEXT NOT NULL DEFAULT 'idle',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```
Note: Columns `release_filter`, `dock_id`, `repo_id`, `local_path_override`, `sync_frequency`, `updated_at`, `current_state` were added by data migrations v2, v3, v5. They must be in the baseline.

### Table 4: destinations
```sql
CREATE TABLE IF NOT EXISTS destinations (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
    root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
    folder_group TEXT NOT NULL DEFAULT '',
    destination_name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'direct',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(item_id, root_id, folder_group, destination_name)
);
```

### Table 5: schedules
```sql
CREATE TABLE IF NOT EXISTS schedules (
    item_id TEXT PRIMARY KEY REFERENCES sync_items(id) ON DELETE CASCADE,
    cron TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

### Table 6: run_logs
```sql
CREATE TABLE IF NOT EXISTS run_logs (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    "commit" TEXT,
    files_added INTEGER NOT NULL DEFAULT 0,
    files_modified INTEGER NOT NULL DEFAULT 0,
    files_deleted INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```
Note: `"commit"` is a SQL keyword, must be quoted in SQL. In sea-orm-migration, `DeriveIden` with variant `Commit` should produce `commit` (lowercase), and sea-orm should handle quoting automatically.

### Table 7: settings
```sql
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```
Note: Primary key is `key TEXT`, NOT `id`.

### Table 8: git_repositories
```sql
CREATE TABLE IF NOT EXISTS git_repositories (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    protocol TEXT NOT NULL DEFAULT 'https',
    platform TEXT NOT NULL DEFAULT 'github',
    owner TEXT NOT NULL,
    repo TEXT NOT NULL,
    repo_created_at TEXT,
    repo_updated_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

### Table 9: docks
```sql
CREATE TABLE IF NOT EXISTS docks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root_path TEXT NOT NULL,
    naming_strategy TEXT NOT NULL DEFAULT '{owner}/{repo}',
    default_proxy TEXT,
    default_sync_frequency TEXT,
    scheduler_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(root_path)
);
```

### Table 10: dock_repositories
```sql
CREATE TABLE IF NOT EXISTS dock_repositories (
    dock_id TEXT NOT NULL REFERENCES docks(id) ON DELETE CASCADE,
    repo_id TEXT NOT NULL REFERENCES git_repositories(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (dock_id, repo_id)
);
```
Note: Composite primary key (dock_id, repo_id).

### Table 11: sync_tasks
```sql
CREATE TABLE IF NOT EXISTS sync_tasks (
    id TEXT PRIMARY KEY,
    sync_item_id TEXT NOT NULL,
    dock_id TEXT,
    status TEXT NOT NULL,
    "commit" TEXT,
    files_added INTEGER NOT NULL DEFAULT 0,
    files_modified INTEGER NOT NULL DEFAULT 0,
    files_deleted INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    source TEXT NOT NULL DEFAULT 'manual',
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    progress_phase TEXT,
    progress_current INTEGER NOT NULL DEFAULT 0,
    progress_total INTEGER NOT NULL DEFAULT 0,
    error_category TEXT,
    dock_snapshot TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```
Note: Columns `source`, `cancel_requested`, `progress_phase`, `progress_current`, `progress_total`, `error_category` from v5. Column `dock_snapshot` from v6.

### Indexes (from data migration v5)
```sql
CREATE INDEX IF NOT EXISTS idx_sync_tasks_started_at ON sync_tasks(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_tasks_dock_id ON sync_tasks(dock_id);
CREATE INDEX IF NOT EXISTS idx_sync_tasks_status ON sync_tasks(status);
CREATE INDEX IF NOT EXISTS idx_sync_tasks_source ON sync_tasks(source);
CREATE INDEX IF NOT EXISTS idx_sync_tasks_cancel_requested ON sync_tasks(cancel_requested);
```

### Default Settings Data
```sql
INSERT OR IGNORE INTO settings (key, value) VALUES ('cache_ttl_days', '7');
INSERT OR IGNORE INTO settings (key, value) VALUES ('pause_timeout_hours', '24');
INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'light');
```

## Step 1: 创建 baseline 迁移

创建 `crates/core/src/db/migration/m20250902_initial.rs`:

Use `sea_orm_migration::prelude::*` and the `DeriveIden` macro for table/column name enums. The migration should:

1. Create all 11 tables using `manager.create_table(Table::create()...)` with `.if_not_exists()`
2. Create all 5 indexes using `manager.create_index(Index::create()...)` with `.if_not_exists()`
3. Insert default settings data using `manager.get_connection().execute_unprepared(...)` or equivalent
4. `down()` method should be a no-op (`Ok(())`) — we don't want to drop tables on rollback

Key sea-orm-migration API patterns:
```rust
// Table creation
manager.create_table(
    Table::create()
        .table(TableName::Table)
        .if_not_exists()
        .col(ColumnDef::new(TableName::Id).text().not_null().primary_key())
        .col(ColumnDef::new(TableName::Name).text().not_null())
        .col(ColumnDef::new(TableName::CreatedAt).text().not_null().default("CURRENT_TIMESTAMP"))
        .to_owned()
).await?;

// Foreign key
ForeignKey::create()
    .from(ChildTable::Table, ChildTable::ParentId)
    .to(ParentTable::Table, ParentTable::Id)
    .on_delete(ForeignKeyAction::Cascade)
    .to_owned()

// Unique constraint
Index::create()
    .table(TableName::Table)
    .col(TableName::UniqueCol)
    .unique()
    .to_owned()

// Index
manager.create_index(
    Index::create()
        .table(SyncTasks::Table)
        .col(SyncTasks::StartedAt)
        .name("idx_sync_tasks_started_at")
        .to_owned()
).await?;

// Default data
manager.get_connection().execute_unprepared(
    "INSERT OR IGNORE INTO settings (key, value) VALUES ('cache_ttl_days', '7')"
).await?;
```

DeriveIden pattern:
```rust
#[derive(DeriveIden)]
enum Settings {
    Table,
    Key,
    Value,
    UpdatedAt,
}
```

## Step 2: 设置 Migrator

修改 `crates/core/src/db/migration/mod.rs`:
```rust
pub mod m20250902_initial;

pub use m20250902_initial::M20250902Initial;

use sea_orm_migration::prelude::*;

pub struct Migrator;

impl MigratorTrait for Migrator {
    fn migrations() -> Vec<Box<dyn MigrationTrait>> {
        vec![Box::new(M20250902Initial)]
    }
}
```

## Step 3: 编译验证

Run: `cargo build -p repoharbor-core`
Expected: PASS

## Step 4: 提交

```bash
git add -A
git commit -m "feat: add sea-orm-migration baseline with all 11 tables"
```

## Global Constraints

- Language: zh-CN (code comments in English)
- All tables use `CREATE TABLE IF NOT EXISTS` (idempotent)
- All indexes use `CREATE INDEX IF NOT EXISTS` (idempotent)
- `down()` method is a no-op — do NOT drop tables
- `"commit"` column name is a SQL keyword — sea-orm-migration should handle quoting automatically
- `dock_repositories` has composite primary key (dock_id, repo_id)
- `schedules` has `item_id` as primary key (not `id`)
- `settings` has `key` as primary key (not `id`)
- Do NOT modify any existing migration files or `migrate.rs`
- Do NOT modify any repository trait or implementation
- Follow sea-orm-migration 2.0 API conventions

## TDD Note

This is a structural task. TDD evidence:
- RED: `cargo build` fails because `m20250902_initial.rs` doesn't exist and `mod.rs` doesn't declare it
- GREEN: After creating the migration and Migrator, `cargo build` passes

## Self-Check

After completing all steps, verify:
1. `crates/core/src/db/migration/m20250902_initial.rs` exists with all 11 tables
2. `crates/core/src/db/migration/mod.rs` has Migrator struct
3. `cargo build -p repoharbor-core` passes
4. Commit message: `feat: add sea-orm-migration baseline with all 11 tables`
5. All 11 tables are present: root_directories, folder_groups, sync_items, destinations, schedules, run_logs, settings, git_repositories, docks, dock_repositories, sync_tasks
6. All 5 indexes on sync_tasks are present
7. Default settings data is inserted
8. Foreign keys are defined correctly