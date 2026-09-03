# Task 14: 实现 ConfigRepository

## 参考文件
- **sea-orm 模式**: `crates/core/src/db/repository/dock.rs`, `crates/core/src/db/repository/sync_item.rs`
- **ConfigRepository trait**: `crates/core/src/repository.rs` lines 112-123
- **实体**: `root_directory.rs`, `folder_group.rs`, `sync_item.rs`, `destination.rs`, `git_repository.rs`, `setting.rs`
- **Config 模型**: `crates/core/src/config.rs` — Config, ConfigSettings, ConfigRootDirectory, ConfigFolderGroup, ConfigItem, ConfigDestination, ConfigLlm
- **领域模型**: `crates/core/src/models.rs` — RootDirectory (line 8), FolderGroup (line 123)
- **旧实现**: `crates/core/src/db/sqlite.rs` lines 36-294

## ConfigRepository trait 方法 (9 个)
```rust
async fn export_config(&self) -> Result<Config, DbError>;
async fn import_config(&self, config: &Config) -> Result<(), DbError>;
async fn create_root_directory(&self, path: &str) -> Result<RootDirectory, DbError>;
async fn delete_root_directory(&self, id: &str) -> Result<(), DbError>;
async fn list_root_directories(&self) -> Result<Vec<RootDirectory>, DbError>;
async fn get_root_directory(&self, id: &str) -> Result<Option<RootDirectory>, DbError>;
async fn create_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError>;
async fn delete_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError>;
async fn list_folder_groups_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError>;
```

## 实现要点

### 结构体
```rust
pub struct ConfigRepo {
    db: DatabaseConnection,
}
```

### RootDirectory / FolderGroup 方法（7 个，简单 CRUD）

#### create_root_directory
- 生成 UUID
- 插入 root_directory 实体（id, path, created_at=now）
- 返回 RootDirectory { id, path }

#### delete_root_directory
- `root_directory::Entity::delete_many().filter(Column::Id.eq(id)).exec(&self.db)`

#### list_root_directories
- `root_directory::Entity::find().order_by_asc(Column::Path).all(&self.db)`
- 转换为 Vec<RootDirectory>

#### get_root_directory
- `root_directory::Entity::find().filter(Column::Id.eq(id)).one(&self.db)`
- 转换为 Option<RootDirectory>

#### create_folder_group
- 生成 UUID
- 插入 folder_group 实体（id, root_id, path, created_at=now）

#### delete_folder_group
- `folder_group::Entity::delete_many().filter(Column::RootId.eq(root_id)).filter(Column::Path.eq(path)).exec(&self.db)`

#### list_folder_groups_by_root
- `folder_group::Entity::find().filter(Column::RootId.eq(root_id)).order_by_asc(Column::Path).all(&self.db)`
- 转换为 Vec<FolderGroup> { root_id, path }

### export_config 方法（批量查询，消除 N+1）

旧实现有 N+1 查询：对每个 root 查 folder_groups，对每个 item 查 destinations 和 git_repo。

**批量查询方案**:
1. 查询所有 root_directories（一次查询）
2. 查询所有 folder_groups（一次查询，在 Rust 中按 root_id 分组）
3. 查询所有 settings（一次查询，构建 HashMap）
4. 查询所有 sync_items（一次查询，用 ItemFilter::default()）
5. 查询所有 destinations（一次查询，在 Rust 中按 item_id 分组）
6. 查询所有 git_repositories（一次查询，构建 HashMap<id, url>）

然后在内存中组装 Config 结构。

```rust
async fn export_config(&self) -> Result<Config, DbError> {
    // Batch 1: root_directories
    let roots = root_directory::Entity::find().order_by_asc(Column::Path).all(&self.db).await?;
    // Batch 2: all folder_groups
    let all_folder_groups = folder_group::Entity::find().all(&self.db).await?;
    // Batch 3: all settings
    let all_settings = setting::Entity::find().all(&self.db).await?;
    let settings_map: HashMap<String, String> = all_settings.into_iter()
        .map(|s| (s.key, s.value)).collect();
    // Batch 4: all sync_items
    let items = sync_item::Entity::find().order_by_desc(Column::CreatedAt).all(&self.db).await?;
    // Batch 5: all destinations
    let all_dests = destination::Entity::find().all(&self.db).await?;
    let dests_by_item: HashMap<String, Vec<destination::Model>> = all_dests.into_iter()
        .map(|d| (d.item_id.clone(), d)).fold(HashMap::new(), |mut acc, (id, d)| {
            acc.entry(id).or_default().push(d); acc
        });
    // Batch 6: all git_repositories
    let all_repos = git_repository::Entity::find().all(&self.db).await?;
    let repo_urls: HashMap<String, String> = all_repos.into_iter()
        .map(|r| (r.id, r.url)).collect();

    // Build Config
    let root_dirs: Vec<ConfigRootDirectory> = roots.iter()
        .map(|r| ConfigRootDirectory { id: r.id.clone(), path: r.path.clone() })
        .collect();
    let folder_groups: Vec<ConfigFolderGroup> = all_folder_groups.iter()
        .map(|fg| ConfigFolderGroup { root_id: fg.root_id.clone(), path: fg.path.clone() })
        .collect();
    
    let mut config_items = Vec::new();
    for item in &items {
        let repo_id = item.repo_id.clone().unwrap_or_default();
        let repo_url = repo_urls.get(&repo_id).cloned().unwrap_or_default();
        if repo_url.is_empty() { continue; }
        let dests = dests_by_item.get(&item.id).cloned().unwrap_or_default();
        let config_dests: Vec<ConfigDestination> = dests.iter()
            .map(|d| ConfigDestination {
                root_id: d.root_id.clone(), folder_group: d.folder_group.clone(),
                destination_name: d.destination_name.clone(), mode: d.mode.clone(),
            }).collect();
        let exclude_patterns: Vec<String> = serde_json::from_str(&item.exclude_patterns).unwrap_or_default();
        let release_filter = item.release_filter.as_ref()
            .filter(|s| !s.is_empty())
            .and_then(|s| serde_json::from_str(s).ok());
        config_items.push(ConfigItem {
            source_url: repo_url.clone(), repo_url,
            branch: if item.item_type == "release" { String::new() } else { item.branch.clone() },
            source_path: if item.item_type == "release" { String::new() } else { item.source_path.clone() },
            item_type: item.item_type.clone(),
            mirror: item.mirror, proxy: item.proxy.clone(),
            exclude_patterns, release_filter,
            destinations: config_dests, schedule: None,
        });
    }

    // Build settings (same parsing as old implementation)
    let cache_ttl = settings_map.get("cache_ttl_days").and_then(|v| v.parse().ok()).unwrap_or(7);
    let pause_timeout = settings_map.get("pause_timeout_hours").and_then(|v| v.parse().ok()).unwrap_or(24);
    // ... (all other settings, same as old implementation)

    Ok(Config {
        schema_version: 4,
        settings: ConfigSettings { /* ... */ },
        root_directories: root_dirs,
        folder_groups,
        items: config_items,
        llm: ConfigLlm { /* ... */ },
    })
}
```

### import_config 方法

旧实现用事务（tx）确保原子性。sea-orm 支持 `db.transaction()`。

**实现方案**:
1. 删除 sync_items, folder_groups, root_directories（顺序或事务）
2. 插入 root_directories
3. 插入 folder_groups
4. 插入 sync_items（含 destinations）
5. Upsert settings

**事务方案**（如果 sea-orm transaction API 可用）:
```rust
let txn = self.db.begin().await?;
// 删除
sync_item::Entity::delete_many().exec(&txn).await?;
folder_group::Entity::delete_many().exec(&txn).await?;
root_directory::Entity::delete_many().exec(&txn).await?;
// 插入...
txn.commit().await?;
```

如果 `self.db.begin()` 不可用，用 `self.db.transaction::<_, _, DbError>(|txn| { ... })`。

如果事务 API 不可用，退化为顺序操作（数据一致性风险可接受，Task 19 优化）。

**Settings upsert**:
对每个 setting，用 `setting::Entity::insert(active).on_conflict(OnConflict::column(Column::Key).update_column(Column::Value).exec(&self.db))`。
如果 `on_conflict` API 不可用，用 delete_many + insert_many 批量操作，或逐个 delete + insert。

**Sync items 插入**:
- 为每个 ConfigItem 生成 UUID
- 序列化 exclude_patterns 和 release_filter 为 JSON
- 插入 sync_item ActiveModel
- 为每个 destination 生成 UUID，插入 destination ActiveModel

## 需要的 imports
```rust
use async_trait::async_trait;
use sea_orm::*;
use std::collections::HashMap;
use crate::db::entity::{root_directory, folder_group, sync_item, destination, git_repository, setting};
use crate::error::DbError;
use crate::config::{Config, ConfigSettings, ConfigRootDirectory, ConfigFolderGroup, ConfigItem, ConfigDestination, ConfigLlm};
use crate::models::{RootDirectory, FolderGroup};
use crate::repository::ConfigRepository;
```

## 修改 repository/mod.rs
```rust
pub mod config;
pub use config::ConfigRepo;
```

## 验证
```bash
cargo build -p repoharbor-core
```
