# Task 7: 定义剩余实体模型

## 目标
为 10 个剩余表创建 sea-orm 实体文件（settings 已在 Task 3 完成）。

## 参考文件
- **正确模式**: `crates/core/src/db/entity/setting.rs`（Task 3 已完成）
- **数据库 schema**: `crates/core/src/db/migration/m20250902_initial.rs`（Task 4/6 已完成）
- **领域模型类型**: `crates/core/src/models.rs`（现有 Rust 模型，用于确定字段类型）

## 关键纠正（计划中的错误）

计划中使用的是错误的 sea-orm API。必须使用以下正确模式：

```rust
// 正确（参考 setting.rs）
use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]  // derive 宏，不是 attribute
#[sea_orm(table_name = "table_name")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,  // 所有 PK 都是 TEXT 类型，用 String
    // ...其他字段
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]  // DeriveRelation，不是 DeriveActiveEnum
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

**不要**手动定义 `Entity` struct 和 `EntityName` impl — `DeriveEntityModel` 自动生成。

## 实体定义（从迁移文件提取的正确 schema）

### 1. root_directory.rs (table: root_directories)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub path: String,
    pub created_at: String,
}
```

### 2. folder_group.rs (table: folder_groups)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub root_id: String,
    pub path: String,
    pub created_at: String,
}
```

### 3. sync_item.rs (table: sync_items)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub source_url: String,
    pub repo_url: String,
    pub branch: String,
    pub source_path: String,
    pub item_type: String,
    pub mirror: bool,                    // INTEGER 0/1
    pub proxy: Option<String>,
    pub exclude_patterns: String,        // JSON 字符串
    pub release_filter: Option<String>,  // JSON 字符串
    pub last_status: Option<String>,
    pub last_synced_at: Option<String>,
    pub last_commit: Option<String>,
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub local_path_override: Option<String>,
    pub sync_frequency: Option<String>,
    pub updated_at: Option<String>,
    pub current_state: String,
    pub created_at: String,
}
```

### 4. destination.rs (table: destinations)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub item_id: String,
    pub root_id: String,
    pub folder_group: String,
    pub destination_name: String,
    pub mode: String,
    pub created_at: String,
}
```

### 5. schedule.rs (table: schedules)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub item_id: String,    // 注意：PK 是 item_id，不是 id
    pub cron: String,
    pub enabled: bool,      // INTEGER 0/1
    pub created_at: String,
}
```

### 6. run_log.rs (table: run_logs)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub item_id: String,
    pub status: String,
    pub commit: Option<String>,
    pub files_added: i64,
    pub files_modified: i64,
    pub files_deleted: i64,
    pub error_message: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub created_at: String,
}
```

### 7. git_repository.rs (table: git_repositories)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub url: String,
    pub protocol: String,
    pub platform: String,
    pub owner: String,
    pub repo: String,
    pub repo_created_at: Option<String>,
    pub repo_updated_at: Option<String>,
    pub created_at: String,
}
```

### 8. dock.rs (table: docks)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub naming_strategy: String,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
    pub scheduler_enabled: bool,    // INTEGER 0/1
    pub created_at: String,
}
```

### 9. dock_repository.rs (table: dock_repositories) — 复合主键
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub dock_id: String,
    #[sea_orm(primary_key)]
    pub repo_id: String,
    pub added_at: String,
}
```

### 10. sync_task.rs (table: sync_tasks)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub sync_item_id: String,
    pub dock_id: Option<String>,
    pub status: String,
    pub commit: Option<String>,
    pub files_added: i64,
    pub files_modified: i64,
    pub files_deleted: i64,
    pub error_message: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub source: String,
    pub cancel_requested: bool,   // INTEGER 0/1
    pub progress_phase: Option<String>,
    pub progress_current: i64,
    pub progress_total: i64,
    pub error_category: Option<String>,
    pub dock_snapshot: Option<String>,
    pub created_at: String,
}
```

## 修改 entity/mod.rs
```rust
pub mod setting;
pub mod root_directory;
pub mod folder_group;
pub mod sync_item;
pub mod destination;
pub mod schedule;
pub mod run_log;
pub mod git_repository;
pub mod dock;
pub mod dock_repository;
pub mod sync_task;
```

## 验证
```bash
cargo build -p repoharbor-core
```
