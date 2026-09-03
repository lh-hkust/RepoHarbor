# Task 18: 适配集成测试 (tasks.md 8.2)

## Goal
Adapt all 10 `crates/server/tests/` files to the new sea-orm repository structure. Replace all references to deleted types (`SqliteRepository`, `DatabaseRepository`) and old `AppState.db` field, convert static trait method calls to instance method calls, and update `InMemoryTaskManager::new()` calls to the new 4-repo signature.

## Files to Modify (10 files)

1. `crates/server/tests/task_log_test.rs`
2. `crates/server/tests/sse_test.rs`
3. `crates/server/tests/settings_test.rs`
4. `crates/server/tests/scheduler_test.rs`
5. `crates/server/tests/orphan_cleanup_test.rs`
6. `crates/server/tests/dock_migration_test.rs`
7. `crates/server/tests/dock_edit_preview_test.rs`
8. `crates/server/tests/classify_api_test.rs`
9. `crates/server/tests/async_task_manager_tests.rs`
10. `crates/server/tests/async_api_test.rs`

## Common Pattern (applies to all 10 files)

### Import Changes
Remove:
```rust
use repoharbor_core::db::SqliteRepository;
// And remove DatabaseRepository from repository imports
```

Add:
```rust
use repoharbor_core::db::repository::{ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, SettingsRepo, SyncItemRepo, SyncTaskRepo};
use repoharbor_core::db::migration::Migrator;
use sea_orm::{ConnectionTrait, Database, DatabaseConnection};
use sea_orm_migration::MigratorTrait;
```

### setup_test_state() Conversion

Old pattern:
```rust
let db = SqliteRepository::new(&path).await.unwrap();
let dock = DockRepository::create(&db, "test-dock", "C:/tmp/test", "flat").await.unwrap();
let repo = GitRepoRepository::create(&db, "https://github.com/test/test.git").await.unwrap();
GitRepoRepository::add_to_dock(&db, &dock.id, &repo.id).await.unwrap();
let _item = SyncItemRepository::create(&db, NewSyncItem{...}).await.unwrap();

let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
let task_manager = InMemoryTaskManager::new(db_arc.clone(), cache_dir, settings, preview_cache, 4, dock_migration_locks);

Arc::new(AppState {
    db: db_arc,
    ...
})
```

New pattern:
```rust
let db_url = format!("sqlite://{}?mode=rwc", path);
let db_conn = Database::connect(&db_url).await.unwrap();
db_conn.execute_unprepared("PRAGMA journal_mode=WAL").await.unwrap();
Migrator::up(&db_conn, None).await.unwrap();

let dock_repo: Arc<dyn DockRepository> = Arc::new(DockRepo::new(db_conn.clone()));
let git_repo: Arc<dyn GitRepoRepository> = Arc::new(GitRepoRepo::new(db_conn.clone()));
let sync_item_repo: Arc<dyn SyncItemRepository> = Arc::new(SyncItemRepo::new(db_conn.clone()));
let sync_task_repo: Arc<dyn SyncTaskRepository> = Arc::new(SyncTaskRepo::new(db_conn.clone()));
let config_repo: Arc<dyn ConfigRepository> = Arc::new(ConfigRepo::new(db_conn.clone()));
let destination_repo: Arc<dyn DestinationRepository> = Arc::new(DestinationRepo::new(db_conn.clone()));
let settings_repo: Arc<dyn SettingsRepository> = Arc::new(SettingsRepo::new(db_conn));

// Use instance methods for setup data
let dock = dock_repo.create("test-dock", "C:/tmp/test", "flat").await.unwrap();
let repo = git_repo.create("https://github.com/test/test.git").await.unwrap();
git_repo.add_to_dock(&dock.id, &repo.id).await.unwrap();
let _item = sync_item_repo.create(NewSyncItem{...}).await.unwrap();

let task_manager = InMemoryTaskManager::new(
    sync_item_repo.clone(), sync_task_repo.clone(), dock_repo.clone(), git_repo.clone(),
    cache_dir, settings, preview_cache, 4, dock_migration_locks
);

Arc::new(AppState {
    dock_repo, git_repo, sync_item_repo, sync_task_repo, config_repo, destination_repo, settings_repo,
    preview_cache, settings, cache_dir, scheduler_enabled, task_manager, dock_migration_locks,
    shutdown_flag, last_log_cleanup,
})
```

### Test Function Conversions

Old → New:
- `&*state.db` (downcast to `&dyn SyncItemRepository`) → `&*state.sync_item_repo`
- `&*state.db` (downcast to `&dyn SyncTaskRepository`) → `&*state.sync_task_repo`
- `DockRepository::list(&*state.db)` → `state.dock_repo.list()`
- `DockRepository::create(&*state.db, ...)` → `state.dock_repo.create(...)`
- `GitRepoRepository::create(&*state.db, ...)` → `state.git_repo.create(...)`
- `GitRepoRepository::list(&*state.db)` → `state.git_repo.list()`
- `GitRepoRepository::add_to_dock(&*state.db, ...)` → `state.git_repo.add_to_dock(...)`
- `SyncItemRepository::create(&*state.db, NewSyncItem{...})` → `state.sync_item_repo.create(NewSyncItem{...})`
- `SyncItemRepository::get(&*state.db, &id)` → `state.sync_item_repo.get(&id)`
- `SyncItemRepository::list(&*state.db, filter)` → `state.sync_item_repo.list(filter)`
- `SyncItemRepository::update_current_state(&*state.db, ...)` → `state.sync_item_repo.update_current_state(...)`
- `SyncTaskRepository::create(&*state.db, NewSyncTask{...})` → `state.sync_task_repo.create(NewSyncTask{...})`
- `SyncTaskRepository::list_by_item(&*state.db, ...)` → `state.sync_task_repo.list_by_item(...)`

## Special Cases

### scheduler_test.rs — test_scheduler_tick_cleanup_error_leaves_last_log_cleanup_unchanged (lines 105-145)
This test creates a separate inline state and drops the `sync_tasks` table to simulate an error.

Old:
```rust
let db = SqliteRepository::new(&path).await.unwrap();
sqlx::query("DROP TABLE sync_tasks").execute(db.pool()).await.unwrap();
let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
```

New:
```rust
let db_conn = Database::connect(&format!("sqlite://{}?mode=rwc", path)).await.unwrap();
db_conn.execute_unprepared("PRAGMA journal_mode=WAL").await.unwrap();
Migrator::up(&db_conn, None).await.unwrap();
// Create repos...
db_conn.execute_unprepared("DROP TABLE sync_tasks").await.unwrap();
// Create AppState with repos...
```

The `db_conn` must be kept in scope (not moved into a repo) so it can be used to drop the table after creating the state. Actually, since `DatabaseConnection` is `Clone`, we can clone it for repos and keep the original.

### async_task_manager_tests.rs — Has extra helper functions
- `get_item_id()`: `&*state.db` → `&*state.sync_item_repo`
- `get_dock_id()`: `DockRepository::list(&*state.db)` → `state.dock_repo.list()`
- `create_extra_item()`: Multiple `&*state.db` references → respective `state.xxx_repo`

### scheduler_test.rs — setup_test_state takes parameters
- `setup_test_state(max_concurrent, scheduler_enabled)` — same conversion but pass `max_concurrent` to InMemoryTaskManager

### async_task_manager_tests.rs — setup_test_state takes parameter
- `setup_test_state(max_concurrent)` — same conversion but pass `max_concurrent` to InMemoryTaskManager

## New InMemoryTaskManager::new() Signature
```rust
pub fn new(
    item_repo: Arc<dyn SyncItemRepository>,
    task_repo: Arc<dyn SyncTaskRepository>,
    dock_repo: Arc<dyn DockRepository>,
    git_repo: Arc<dyn GitRepoRepository>,
    cache_dir: PathBuf,
    settings: Arc<std::sync::RwLock<Settings>>,
    preview_cache: Arc<Mutex<HashMap<uuid::Uuid, CachedPreview>>>,
    max_concurrent: usize,
    dock_migration_locks: Arc<std::sync::Mutex<HashSet<String>>>,
) -> Self
```

## New AppState Fields (from state.rs)
```rust
pub struct AppState {
    pub dock_repo: Arc<dyn DockRepository>,
    pub git_repo: Arc<dyn GitRepoRepository>,
    pub sync_item_repo: Arc<dyn SyncItemRepository>,
    pub sync_task_repo: Arc<dyn SyncTaskRepository>,
    pub config_repo: Arc<dyn ConfigRepository>,
    pub destination_repo: Arc<dyn DestinationRepository>,
    pub settings_repo: Arc<dyn SettingsRepository>,
    pub preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>,
    pub settings: Arc<RwLock<Settings>>,
    pub cache_dir: std::path::PathBuf,
    pub scheduler_enabled: Arc<RwLock<bool>>,
    pub task_manager: Arc<dyn TaskManager>,
    pub dock_migration_locks: Arc<std::sync::Mutex<HashSet<String>>>,
    pub shutdown_flag: Arc<AtomicBool>,
    pub last_log_cleanup: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
}
```

## Verification
```bash
cargo test -p repoharbor-server --no-run  # compile check
cargo test -p repoharbor-server            # run server tests
```

All tests must pass (except `#[ignore]` tests in classify_api_test.rs).
