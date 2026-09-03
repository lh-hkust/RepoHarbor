# Task 15: 适配路由 handler

## 参考文件
- **AppState**: `crates/server/src/state.rs` — 7 个独立 repo 字段
- **旧 state.db 用法**: 68 处 `state.db` 引用分布在 12 个文件中
- **repository.rs**: trait 定义（DatabaseRepository 已删除，RootDirectoryRepository/FolderGroupRepository 已合并到 ConfigRepository）

## AppState 字段
```rust
pub struct AppState {
    pub dock_repo: Arc<dyn DockRepository>,
    pub git_repo: Arc<dyn GitRepoRepository>,
    pub sync_item_repo: Arc<dyn SyncItemRepository>,
    pub sync_task_repo: Arc<dyn SyncTaskRepository>,
    pub config_repo: Arc<dyn ConfigRepository>,
    pub destination_repo: Arc<dyn DestinationRepository>,
    pub settings_repo: Arc<dyn SettingsRepository>,
    pub task_manager: ...,  // 不变
}
```

## 替换规则

### 1. 单 trait 用法（直接替换）
| 旧代码 | 新代码 |
|--------|--------|
| `let db: &dyn DockRepository = &*state.db;` | `let db = &*state.dock_repo;` |
| `let db: &dyn GitRepoRepository = &*state.db;` | `let db = &*state.git_repo;` |
| `let db: &dyn SyncItemRepository = &*state.db;` | `let db = &*state.sync_item_repo;` |
| `let db: &dyn SyncTaskRepository = &*state.db;` | `let db = &*state.sync_task_repo;` |
| `let db: &dyn DestinationRepository = &*state.db;` | `let db = &*state.destination_repo;` |
| `let db: &dyn SettingsRepository = &*state.db;` | `let db = &*state.settings_repo;` |
| `let item_db: &dyn SyncItemRepository = &*state.db;` | `let item_db = &*state.sync_item_repo;` |
| `let dock_db: &dyn DockRepository = &*state.db;` | `let dock_db = &*state.dock_repo;` |
| `let repo_db: &dyn GitRepoRepository = &*state.db;` | `let repo_db = &*state.git_repo;` |

### 2. 已删除 trait 用法（改用 config_repo）
| 旧代码 | 新代码 |
|--------|--------|
| `let db: &dyn RootDirectoryRepository = &*state.db;` | `let db = &*state.config_repo;` |
| `let db: &dyn FolderGroupRepository = &*state.db;` | `let db = &*state.config_repo;` |

### 3. settings.rs 直接调用
| 旧代码 | 新代码 |
|--------|--------|
| `state.db.get_all()` | `state.settings_repo.get_all()` |
| `state.db.set("key", &v)` | `state.settings_repo.set("key", &v)` |

### 4. config.rs 直接调用
| 旧代码 | 新代码 |
|--------|--------|
| `state.db.export_config()` | `state.config_repo.export_config()` |
| `state.db.import_config(&config)` | `state.config_repo.import_config(&config)` |

### 5. DatabaseRepository 用法（多 trait，需多个变量）
这些用法在一个函数中通过一个 `db` 变量调用多个 trait 的方法。需要引入多个变量。

#### docks.rs — update_dock (line 55)
```rust
// 旧: let db = &*state.db;
// 新:
let dock_repo = &*state.dock_repo;
let item_repo = &*state.sync_item_repo;
// DockRepository::get(db, &id) → dock_repo.get(&id) 或 DockRepository::get(dock_repo, &id)
// SyncItemRepository::list(db, ...) → item_repo.list(...) 或 SyncItemRepository::list(item_repo, ...)
```

#### docks.rs — dock_edit_preview (line 277)
同上：需要 dock_repo + sync_item_repo

#### docks.rs — delete_dock (line 378)
需要 dock_repo + sync_item_repo + sync_task_repo
- `DockRepository::get(db, &id)` → dock_repo
- `SyncItemRepository::list(db, ...)` → item_repo
- `SyncTaskRepository::delete_by_dock(db, &id)` → task_repo
- `db.remove_all_repos(&id)` → dock_repo.remove_all_repos(&id)
- `DockRepository::delete(db, &id)` → dock_repo

#### docks.rs — dock_deletion_preview (line 425)
需要 dock_repo + sync_item_repo + sync_task_repo

#### docks.rs — lines 457-476
需要 git_repo + sync_item_repo

#### items.rs — delete_item (line 62)
需要 sync_item_repo + sync_task_repo + destination_repo + dock_repo + git_repo（通过 compute_local_path）

#### items.rs — item_deletion_preview (line 110)
需要 sync_item_repo + sync_task_repo + dock_repo + git_repo（通过 compute_local_path）

#### items.rs — move_item (line 134)
需要 sync_item_repo + dock_repo + git_repo

#### items.rs — compute_local_path (line 90)
```rust
// 旧:
async fn compute_local_path(db: &dyn DatabaseRepository, item: &SyncItem) -> Result<String, ApiError>
// 新:
async fn compute_local_path(
    dock_repo: &dyn DockRepository,
    git_repo: &dyn GitRepoRepository,
    item: &SyncItem,
) -> Result<String, ApiError>
```
调用处也需要更新参数。

### 6. scheduler_loop.rs
- `let task_db: &dyn SyncTaskRepository = &*state.db;` → `let task_db = &*state.sync_task_repo;`
- `let item_db: &dyn SyncItemRepository = &*state.db;` → `let item_db = &*state.sync_item_repo;`
- `let db: &dyn SyncItemRepository = &*state.db;` → `let db = &*state.sync_item_repo;`
- `let db: &dyn SyncTaskRepository = &*state.db;` → `let db = &*state.sync_task_repo;`

## 文件列表（需修改）
1. `crates/server/src/routes/docks.rs` — 10 处
2. `crates/server/src/routes/items.rs` — 7 处 + compute_local_path 签名
3. `crates/server/src/routes/tasks.rs` — 3 处
4. `crates/server/src/routes/settings.rs` — 20 处
5. `crates/server/src/routes/config.rs` — 3 处
6. `crates/server/src/routes/repositories.rs` — 4 处
7. `crates/server/src/routes/roots.rs` — 3 处
8. `crates/server/src/routes/groups.rs` — 2 处
9. `crates/server/src/routes/destinations.rs` — 4 处
10. `crates/server/src/routes/sync.rs` — 2 处
11. `crates/server/src/routes/releases.rs` — 2 处
12. `crates/server/src/routes/scheduler.rs` — 3 处
13. `crates/server/src/scheduler_loop.rs` — 4 处

## 策略
1. 先处理单 trait 文件（repositories.rs, destinations.rs, sync.rs, releases.rs, scheduler.rs, scheduler_loop.rs, tasks.rs）
2. 再处理 settings.rs 和 config.rs（直接调用）
3. 再处理 roots.rs 和 groups.rs（改用 config_repo）
4. 最后处理 docks.rs 和 items.rs（多 trait，最复杂）

## 验证
```bash
cargo build -p repoharbor-server
```
如果 server crate 编译通过，任务完成。如果 core crate 也有问题，运行 `cargo build --workspace`。
