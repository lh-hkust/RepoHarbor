# Task 8: Repository trait 重新设计

## 目标
移除 legacy trait 和 supertrait，将 AppState 改为持有 7 个独立 repo。

## 需要修改的文件

### 1. `crates/core/src/repository.rs`

**删除 3 个 trait:**
- `RootDirectoryRepository` (lines 79-84)
- `FolderGroupRepository` (lines 87-91)
- `DatabaseRepository` supertrait (lines 103-108)

**将 RootDirectoryRepository 和 FolderGroupRepository 的方法合并到 ConfigRepository:**

```rust
#[async_trait]
pub trait ConfigRepository: Send + Sync {
    async fn export_config(&self) -> Result<Config, DbError>;
    async fn import_config(&self, config: &Config) -> Result<(), DbError>;
    async fn create_root_directory(&self, path: &str) -> Result<RootDirectory, DbError>;
    async fn delete_root_directory(&self, id: &str) -> Result<(), DbError>;
    async fn list_root_directories(&self) -> Result<Vec<RootDirectory>, DbError>;
    async fn get_root_directory(&self, id: &str) -> Result<Option<RootDirectory>, DbError>;
    async fn create_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn delete_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn list_folder_groups_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError>;
}
```

保留 7 个独立 trait: DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository, SettingsRepository, ConfigRepository, DestinationRepository

### 2. `crates/core/src/db/sqlite.rs`

`SqliteRepository` 当前实现 `DatabaseRepository` supertrait。需要改为实现 7 个独立 trait。

- 删除 `impl DatabaseRepository for SqliteRepository {}` (空 impl)
- 将 `impl RootDirectoryRepository for SqliteRepository` 的方法改为 `impl ConfigRepository for SqliteRepository` 的一部分
- 将 `impl FolderGroupRepository for SqliteRepository` 的方法也合并到 `impl ConfigRepository`
- 方法名需要重命名（create -> create_root_directory 等）
- 保留其他 6 个 trait 的 impl 不变

### 3. `crates/server/src/state.rs`

将 `db: Arc<dyn DatabaseRepository>` 替换为 7 个独立字段:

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

更新 `AppState::new()`:
- 创建 `SqliteRepository` 后，用 `Arc::new(db)` 分别创建 7 个 `Arc<dyn SpecificRepository>`
- 注意：`SqliteRepository` 实现了所有 7 个 trait，可以用同一个实例创建多个 `Arc`
- `settings_map` 改用 `settings_repo.get_all()` 获取
- `task_manager` 的 `new()` 参数需要更新（见下方 task_manager.rs）

### 4. `crates/core/src/task_manager.rs`

`InMemoryTaskManager` 和 `InMemoryTaskManagerRef` 当前持有 `db: Arc<dyn DatabaseRepository>`。

task_manager 实际只使用以下方法:
- `SyncItemRepository::update_current_state` (通过 item_db)
- `SyncItemRepository::update_status` (通过 item_db)
- `SyncTaskRepository::set_cancel_requested` (通过 task_db)

改为持有 2 个独立 repo:
```rust
pub struct InMemoryTaskManager {
    item_repo: Arc<dyn SyncItemRepository>,
    task_repo: Arc<dyn SyncTaskRepository>,
    // ...其他字段不变
}
```

- 将所有 `self.db.clone()` + `item_db.xxx()` 改为 `self.item_repo.clone()` + `item_db.xxx()`
- 将所有 `self.db.clone()` + `task_db.xxx()` 改为 `self.task_repo.clone()` + `task_db.xxx()`
- `InMemoryTaskManagerRef` 同样修改
- `new()` 参数从 `db: Arc<dyn DatabaseRepository>` 改为 `item_repo: Arc<dyn SyncItemRepository>, task_repo: Arc<dyn SyncTaskRepository>`

## 预期编译状态

- `cargo build -p repoharbor-core` -- 应该 PASS
- `cargo build -p repoharbor-server` -- 预期 FAIL（路由文件引用 `state.db`，将在 Task 15 修复）
- `cargo build --workspace` -- 预期 FAIL（server crate 失败）

只需验证 `cargo build -p repoharbor-core` 通过即可。

## 验证
```bash
cargo build -p repoharbor-core
```
