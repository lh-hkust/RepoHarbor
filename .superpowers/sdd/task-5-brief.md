# Task 5: Database Schema and Repository Traits

## Context
This task creates the SQLite schema (7 tables) and repository trait definitions. The traits define the data access contract that will be implemented by SqliteRepository in Task 6.

## Files
- Create: `crates/core/migrations/001_initial.sql`
- Create: `crates/core/src/repository.rs`

## Interfaces
- Produces: 7-table SQLite schema (root_directories, folder_groups, sync_items, destinations, schedules, run_logs, settings)
- Produces: `RootDirectoryRepository`, `FolderGroupRepository`, `SyncItemRepository`, `DestinationRepository`, `SettingsRepository`, `ConfigRepository`, `DatabaseRepository` traits

## TDD Notes
This task defines traits (interfaces) and SQL schema — no runtime behavior to test. TDD verification is compilation: `cargo build` must succeed after adding the new module.

## Step 1: Write migration SQL

Create `crates/core/migrations/001_initial.sql`:

```sql
-- crates/core/migrations/001_initial.sql

CREATE TABLE IF NOT EXISTS root_directories (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS folder_groups (
    id TEXT PRIMARY KEY,
    root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    UNIQUE(root_id, path),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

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
    last_status TEXT,
    last_synced_at TEXT,
    last_commit TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS destinations (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
    root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
    folder_group TEXT NOT NULL DEFAULT '',
    destination_name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'direct',
    UNIQUE(item_id, root_id, folder_group, destination_name),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS schedules (
    item_id TEXT PRIMARY KEY REFERENCES sync_items(id) ON DELETE CASCADE,
    cron TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS run_logs (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    commit TEXT,
    files_added INTEGER NOT NULL DEFAULT 0,
    files_modified INTEGER NOT NULL DEFAULT 0,
    files_deleted INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('cache_ttl_days', '7');
INSERT OR IGNORE INTO settings (key, value) VALUES ('pause_timeout_hours', '24');
INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'light');
```

## Step 2: Write repository traits

Create `crates/core/src/repository.rs`:

```rust
use async_trait::async_trait;
use std::collections::HashMap;
use crate::error::DbError;
use crate::models::*;
use crate::config::Config;

#[async_trait]
pub trait RootDirectoryRepository: Send + Sync {
    async fn create(&self, path: &str) -> Result<RootDirectory, DbError>;
    async fn delete(&self, id: &str) -> Result<(), DbError>;
    async fn list(&self) -> Result<Vec<RootDirectory>, DbError>;
    async fn get(&self, id: &str) -> Result<Option<RootDirectory>, DbError>;
}

#[async_trait]
pub trait FolderGroupRepository: Send + Sync {
    async fn create(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn delete(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn list_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError>;
}

#[async_trait]
pub trait SyncItemRepository: Send + Sync {
    async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError>;
    async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError>;
    async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError>;
    async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError>;
    async fn delete(&self, id: &str) -> Result<(), DbError>;
    async fn move_item(&self, id: &str, root_id: &str, folder_group: &str, move_files: bool) -> Result<(), DbError>;
    async fn update_status(&self, id: &str, status: &str, commit: Option<&str>) -> Result<(), DbError>;
}

#[async_trait]
pub trait DestinationRepository: Send + Sync {
    async fn create(&self, item_id: &str, dest: NewDestination) -> Result<Destination, DbError>;
    async fn update(&self, dest_id: &str, patch: DestinationPatch) -> Result<Destination, DbError>;
    async fn delete(&self, dest_id: &str) -> Result<(), DbError>;
    async fn list_by_item(&self, item_id: &str) -> Result<Vec<Destination>, DbError>;
    async fn count_direct(&self, item_id: &str) -> Result<i64, DbError>;
}

#[async_trait]
pub trait SettingsRepository: Send + Sync {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError>;
    async fn set(&self, key: &str, value: &str) -> Result<(), DbError>;
    async fn get_all(&self) -> Result<HashMap<String, String>, DbError>;
}

#[async_trait]
pub trait ConfigRepository: Send + Sync {
    async fn export_config(&self) -> Result<Config, DbError>;
    async fn import_config(&self, config: &Config) -> Result<(), DbError>;
}

#[async_trait]
pub trait DatabaseRepository:
    RootDirectoryRepository + FolderGroupRepository + SyncItemRepository
    + DestinationRepository + SettingsRepository + ConfigRepository + Send + Sync
{}
```

**Important:** Ensure `pub mod repository;` is declared in `crates/core/src/lib.rs`. It should already be there from Task 1 scaffolding, but verify.

## Step 3: Verify compilation

Run: `cargo build`
Expected: Compiles successfully (no errors)

Also run: `cargo test -p repomirror-core`
Expected: All existing tests still pass (32 tests)

## Step 4: Commit

```bash
git add crates/core/migrations/ crates/core/src/repository.rs
git commit -m "feat: add SQLite schema and repository traits"
```

## Risk Signals to Self-Report
After completing, report whether any of these apply:
- Cross-module changes (changes files outside migrations/ and repository.rs)
- Security-sensitive surface (API keys, credentials, auth)
- Concurrency/lock/shared mutable state
- Data/schema migration
- Public API contract change (new public types/functions)
- Single-task diff > 200 lines

## Constraints
- Do not modify existing files unless necessary (lib.rs module declaration may already exist)
- Ensure `cargo build` and `cargo test -p repomirror-core` pass before committing
- The migration SQL uses `IF NOT EXISTS` for idempotency
- The `DatabaseRepository` trait is a super-trait combining all individual repository traits
- `async_trait` is already in workspace dependencies
