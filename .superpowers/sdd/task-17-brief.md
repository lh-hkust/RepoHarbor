# Task 17: 适配核心测试 (tasks.md 8.1)

## Goal
Adapt `crates/core/tests/` files to the new sea-orm repository structure. Replace all references to deleted types (`SqliteRepository`, `DatabaseRepository`, `RootDirectoryRepository`, `FolderGroupRepository`) and convert static trait method calls to instance method calls.

## Files to Modify

### 1. `crates/core/tests/common.rs` (CRITICAL)
**Current state:** Returns `SqliteRepository` (deleted type).

**Required changes:**
- Remove `use repoharbor_core::db::SqliteRepository;`
- Add imports: `sea_orm::{Database, DatabaseConnection, ConnectionTrait}`, `sea_orm_migration::MigratorTrait`, `repoharbor_core::db::migration::Migrator`, and all 7 repo structs from `repoharbor_core::db::repository`
- Create a `TestDb` struct holding all 7 repo instances:
```rust
pub struct TestDb {
    pub dock_repo: DockRepo,
    pub git_repo: GitRepoRepo,
    pub sync_item_repo: SyncItemRepo,
    pub sync_task_repo: SyncTaskRepo,
    pub config_repo: ConfigRepo,
    pub destination_repo: DestinationRepo,
    pub settings_repo: SettingsRepo,
}
```
- `setup_test_db()` returns `TestDb`:
  - Create temp file, get path
  - `Database::connect(format!("sqlite://{}?mode=rwc", path))` 
  - `db_conn.execute_unprepared("PRAGMA journal_mode=WAL")`
  - `Migrator::up(&db_conn, None)`
  - Create 7 repos with `db_conn.clone()` each
  - Return `TestDb { ... }`
- Keep `create_test_git_repo()` and `commit_file()` unchanged (no DB dependency)

### 2. `crates/core/tests/db_test.rs` (MAJOR)
**Current state:** 17 test functions using old static trait method pattern: `Trait::method(&db, args)`.

**Required changes:**
- Remove `use repoharbor_core::db::SqliteRepository;`
- Change `use repoharbor_core::repository::*;` to specific imports of trait + model types
- Add `use repoharbor_core::db::repository::*;` for concrete repo structs (already in TestDb)
- All `DockRepository::create(&db, ...)` → `db.dock_repo.create(...)`
- All `GitRepoRepository::create(&db, ...)` → `db.git_repo.create(...)`
- All `SyncItemRepository::create(&db, ...)` → `db.sync_item_repo.create(...)` (note: new API takes `NewSyncItem` by value, not `&db` + `NewSyncItem`)
- All `SyncItemRepository::get(&db, ...)` → `db.sync_item_repo.get(...)`
- All `SyncItemRepository::update(&db, ...)` → `db.sync_item_repo.update(...)`
- All `SyncItemRepository::delete(&db, ...)` → `db.sync_item_repo.delete(...)`
- All `SyncItemRepository::update_current_state(&db, ...)` → `db.sync_item_repo.update_current_state(...)`
- All `SyncTaskRepository::create(&db, ...)` → `db.sync_task_repo.create(...)` (takes `NewSyncTask` by value)
- All `SyncTaskRepository::list_by_item(&db, ...)` → `db.sync_task_repo.list_by_item(...)`
- All `SyncTaskRepository::set_cancel_requested(&db, ...)` → `db.sync_task_repo.set_cancel_requested(...)`
- All `SyncTaskRepository::find_orphaned(&db)` → `db.sync_task_repo.find_orphaned()`
- All `SyncTaskRepository::mark_interrupted(&db, ...)` → `db.sync_task_repo.mark_interrupted(...)`
- All `SyncTaskRepository::update_task_status(&db, ...)` → `db.sync_task_repo.update_task_status(...)` (note: new API takes `Option<&str>` not `Option<String>`)
- All `SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter)` → `db.sync_task_repo.cleanup_tasks_with_filter(&filter)`
- All `SyncTaskRepository::cleanup_tasks_preview(&db, &filter)` → `db.sync_task_repo.cleanup_tasks_preview(&filter)`
- All `DestinationRepository::create(&db, ...)` → `db.destination_repo.create(...)` (note: new API takes `item_id: &str, dest: NewDestination`)
- All `DestinationRepository::count_direct(&db, ...)` → `db.destination_repo.count_direct(...)`
- All `SettingsRepository::set(&db, ...)` → `db.settings_repo.set(...)`
- All `SettingsRepository::get(&db, ...)` → `db.settings_repo.get(...)`
- All `RootDirectoryRepository::create(&db, ...)` → `db.config_repo.create_root_directory(...)`
- All `RootDirectoryRepository::list(&db)` → `db.config_repo.list_root_directories()`
- All `RootDirectoryRepository::delete(&db, ...)` → `db.config_repo.delete_root_directory(...)`
- All `FolderGroupRepository::create(&db, ...)` → `db.config_repo.create_folder_group(...)`
- All `FolderGroupRepository::list_by_root(&db, ...)` → `db.config_repo.list_folder_groups_by_root(...)`
- `setup_item` helper: change signature from `db: &SqliteRepository` to `db: &TestDb`, use `db.dock_repo.create(...)`, `db.git_repo.create(...)`, `db.sync_item_repo.create(...)`

**API signature changes to watch for:**
- Old `SyncItemRepository::create(&db, NewSyncItem{...})` → New `db.sync_item_repo.create(NewSyncItem{...})` (no `&db` first arg)
- Old `SyncTaskRepository::create(&db, NewSyncTask{...})` → New `db.sync_task_repo.create(NewSyncTask{...})` (no `&db` first arg)
- Old `SyncTaskRepository::update_task_status(&db, &task.id, "completed", Some("..."), Some(5), ...)` → New `db.sync_task_repo.update_task_status(&task.id, "completed", Some("..."), Some(5), ...)` (no `&db` first arg, `Option<&str>` instead of `Option<String>`)
- Old `DestinationRepository::create(&db, &item.id, NewDestination{...})` → New `db.destination_repo.create(&item.id, NewDestination{...})` (no `&db` first arg)
- Old `SyncItemRepository::list(&db, filter)` → New `db.sync_item_repo.list(filter)` (no `&db` first arg)

### 3. `crates/core/tests/task_manager_test.rs` (MODERATE)
**Current state:** Uses `DatabaseRepository` (deleted trait) and passes `Arc<dyn DatabaseRepository>` to `InMemoryTaskManager::new()`.

**Required changes:**
- Remove `use repoharbor_core::repository::DatabaseRepository;`
- Add imports for 4 repo traits: `DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository`
- Add imports for 4 concrete repo structs from `repoharbor_core::db::repository`
- `setup_manager` function:
  - Call `setup_test_db()` to get `TestDb`
  - Create `Arc<dyn>` for each of the 4 repos: `Arc::new(db.dock_repo)` etc.
    - NOTE: `TestDb` fields are concrete structs, not `Arc<dyn>`. Need to either:
      - Option A: Wrap in Arc when passing: `Arc::new(db.dock_repo)` — but this moves db.dock_repo, and other fields are also needed
      - Option B: Clone the DatabaseConnection and create new repo instances
    - Best approach: Have `TestDb` implement `Clone` (all fields are Clone since DatabaseConnection is Clone), then clone the TestDb and take the fields
    - OR: Change `setup_test_db` to also return the `DatabaseConnection` so tests can create additional repos
    - SIMPLEST: Make `TestDb` fields all `Arc<dyn Trait>` instead of concrete structs, then `Arc::clone()` to share
  - Pass 4 `Arc<dyn>` repos + `cache_dir`, `settings`, `preview_cache`, `max_concurrent`, `dock_migration_locks` to `InMemoryTaskManager::new()`

**RECOMMENDED TestDb design (Arc<dyn> fields):**
```rust
use std::sync::Arc;
use repoharbor_core::repository::*;

pub struct TestDb {
    pub dock_repo: Arc<dyn DockRepository>,
    pub git_repo: Arc<dyn GitRepoRepository>,
    pub sync_item_repo: Arc<dyn SyncItemRepository>,
    pub sync_task_repo: Arc<dyn SyncTaskRepository>,
    pub config_repo: Arc<dyn ConfigRepository>,
    pub destination_repo: Arc<dyn DestinationRepository>,
    pub settings_repo: Arc<dyn SettingsRepository>,
}
```
This way:
- `db_test.rs` calls `db.dock_repo.create(...)` directly (Arc<dyn Trait> derefs to dyn Trait)
- `task_manager_test.rs` calls `Arc::clone(&db.dock_repo)` to get `Arc<dyn DockRepository>`
- No ownership issues

### 4. Other core test files — NO CHANGES NEEDED
- `migration_test.rs` — Already uses sea-orm directly ✓
- `config_test.rs` — Pure JSON parsing, no DB ✓
- `sync_test.rs` — Uses `create_test_git_repo()` and `commit_file()` only ✓
- `release_diff_test.rs`, `release_checksum_test.rs`, `paths_test.rs`, `matches_platform_test.rs`, `license_test.rs`, `error_test.rs`, `classifier_test.rs` — No DB references ✓

## Verification
After all changes:
```bash
cargo test --workspace --no-run  # compile check
cargo test -p repoharbor-core     # run core tests
```

All tests must pass.
