# Task 9: 实现 DockRepository

## 参考文件
- **sea-orm 模式**: `crates/core/src/db/repository/settings.rs` (SettingsRepo, Task 5)
- **DockRepository trait**: `crates/core/src/repository.rs` lines 8-15
- **dock 实体**: `crates/core/src/db/entity/dock.rs`
- **dock_repository 实体**: `crates/core/src/db/entity/dock_repository.rs`
- **领域模型**: `crates/core/src/models.rs` — Dock 和 DockPatch
- **旧实现**: `crates/core/src/db/sqlite.rs` lines 519-557 (raw SQL)

## DockRepository trait 方法
```rust
async fn create(&self, name: &str, root_path: &str, naming_strategy: &str) -> Result<Dock, DbError>;
async fn delete(&self, id: &str) -> Result<(), DbError>;
async fn list(&self) -> Result<Vec<Dock>, DbError>;
async fn get(&self, id: &str) -> Result<Option<Dock>, DbError>;
async fn update(&self, id: &str, patch: DockPatch) -> Result<Dock, DbError>;
async fn remove_all_repos(&self, dock_id: &str) -> Result<(), DbError>;
```

## 领域模型
```rust
pub struct Dock {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub naming_strategy: String,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
    pub scheduler_enabled: bool,
    pub created_at: DateTime<Utc>,
}

pub struct DockPatch {
    pub name: Option<String>,
    pub root_path: Option<String>,
    pub naming_strategy: Option<String>,
    pub default_proxy: Option<Option<String>>,
    pub default_sync_frequency: Option<Option<String>>,
    pub scheduler_enabled: Option<bool>,
    pub move_files: Option<bool>,  // UI-only, 忽略
}
```

## 实体模型 (dock.rs)
```rust
pub struct Model {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub naming_strategy: String,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
    pub scheduler_enabled: bool,
    pub created_at: String,
}
```

## 实现要点

### 结构体
```rust
pub struct DockRepo {
    db: DatabaseConnection,
}
impl DockRepo {
    pub fn new(db: DatabaseConnection) -> Self { Self { db } }
}
```

### 实体→领域模型转换
```rust
fn entity_to_dock(m: dock::Model) -> Dock {
    Dock {
        id: m.id,
        name: m.name,
        root_path: m.root_path,
        naming_strategy: m.naming_strategy,
        default_proxy: m.default_proxy,
        default_sync_frequency: m.default_sync_frequency,
        scheduler_enabled: m.scheduler_enabled,
        created_at: chrono::DateTime::parse_from_rfc3339(&m.created_at)
            .map(|dt| dt.with_timezone(&chrono::Utc))
            .unwrap_or_else(|_| chrono::Utc::now()),
    }
}
```
注意：created_at 可能存储为 `"%Y-%m-%d %H:%M:%S"` 格式（参考 settings.rs），需要兼容两种格式。

### create 方法
- 生成 UUID 作为 id
- 插入 dock 实体（name, root_path, naming_strategy, scheduler_enabled=true, created_at=now）
- 然后用 get 方法返回创建的 Dock

### update 方法
- 先 find 现有记录
- 用 DockPatch 的值覆盖（unwrap_or 现有值）
- 注意 `default_proxy: Option<Option<String>>` — Some(None) 表示设为 null, Some(Some(x)) 表示设为 x, None 表示不变
- 用 ActiveModel update

### remove_all_repos 方法
- 删除 dock_repositories 表中 dock_id 匹配的记录
- 使用 `dock_repository::Entity::delete_many().filter(dock_repository::Column::DockId.eq(dock_id))`

### DbError 转换
- sea-orm DbErr → DbError 通过 `?` 自动转换（DbError 已有 `From<sea_orm::DbErr>` impl）
- NotFound 错误用 `DbError::NotFound(id)`

## 修改 repository/mod.rs
```rust
pub mod settings;
pub mod dock;
pub use settings::SettingsRepo;
pub use dock::DockRepo;
```

## 验证
```bash
cargo build -p repoharbor-core
```
