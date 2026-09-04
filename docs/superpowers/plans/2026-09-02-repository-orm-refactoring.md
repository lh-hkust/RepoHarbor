---
change: repository-orm-refactoring
design-doc: docs/superpowers/specs/2026-09-02-repository-orm-refactoring-design.md
base-ref: 18c4c697739cfa2aa18b5ecfec215b121a05e241
archived-with: 2026-09-04-repository-orm-refactoring
---

# Repository ORM Refactoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 引入 sea-orm 2.0 替代全部 raw SQL，拆�?God Object，统一迁移系统，消�?N+1 �?SQL 重复

**Architecture:** 四阶段渐进式迁移：Phase 0 sqlx 0.8�?.9 升级 �?Phase 1 引入 sea-orm + 试点 SettingsRepository �?Phase 2 全量迁移 7 trait + God Object 拆分 �?Phase 3 优化清理

**Tech Stack:** Rust, sea-orm 2.0, sea-orm-migration, SQLite, tokio, axum

## Global Constraints

- 产物语言: zh-CN
- sea-orm 2.0 要求 sqlx 0.9（workspace 依赖�?- 直接迁移，不保留 feature flag fallback（旧代码保留�?Task 16 才删除）
- 共享测试辅助 `create_test_repos()` 返回 7 �?repo
- 迁移前备份关键表�?`_backup_*` 临时表，迁移失败自动回退
- 所�?`ALTER TABLE` 前检查列是否存在（保�?`ensure_column_exists` 逻辑�?- 每个 task 完成后提交，commit message 使用 conventional commits 格式
- 不得引入 `format!()` 拼接 SQL，所有动态查询使�?`Condition::all/any`

---

## Phase 0: sqlx 0.8 �?0.9 升级

### Task 1: sqlx 0.8�?.9 升级验证

**Files:**
- Modify: `Cargo.toml` (workspace dependencies)
- Modify: `crates/core/src/db/sqlite.rs` (API breaking changes 修复)
- Modify: `crates/core/src/migrate.rs` (API breaking changes 修复)

**Interfaces:**
- Consumes: 无（首个任务�?- Produces: sqlx 0.9 编译通过的基础代码库，后续任务在此基础上添�?sea-orm

- [x] **Step 1: 升级 sqlx 版本**

修改 `Cargo.toml` line 9:
```toml
sqlx = { version = "0.9", features = ["runtime-tokio", "sqlite", "macros", "migrate"] }
```

- [x] **Step 2: 编译检�?*

Run: `cargo build --workspace`
Expected: 可能出现 breaking changes 错误，记录错误信�?
- [x] **Step 3: 修复 breaking changes**

检�?sqlx 0.8�?.9 �?API 变化�?- `sqlx::query()` 返回类型可能变化
- `Pool` / `PoolOptions` 初始化签名可能变�?- `FromRow` derive 行为可能变化
- `migrate!` 宏可能变�?
逐文件修�?`crates/core/src/db/sqlite.rs` �?`crates/core/src/migrate.rs` 中的编译错误�?
- [x] **Step 4: 全量测试**

Run: `cargo test --workspace`
Expected: 全部测试通过�?53+ tests�?
- [x] **Step 5: 提交**

```bash
git add -A
git commit -m "chore: upgrade sqlx 0.8 to 0.9"
```

---

## Phase 1: 引入 sea-orm 2.0 + 试点迁移

### Task 2: 添加 sea-orm 依赖 + 模块结构骨架

**Files:**
- Modify: `Cargo.toml` (workspace dependencies)
- Modify: `crates/core/Cargo.toml` (crate dependencies)
- Modify: `crates/core/src/db/mod.rs` (模块声明)
- Create: `crates/core/src/db/entity/mod.rs`
- Create: `crates/core/src/db/repository/mod.rs`
- Create: `crates/core/src/db/migration/mod.rs`

**Interfaces:**
- Consumes: Task 1 �?sqlx 0.9 基础
- Produces: `entity`、`repository`、`migration` 三个空模块，编译通过

- [x] **Step 1: 添加 sea-orm workspace 依赖**

�?`Cargo.toml` �?`[workspace.dependencies]` 末尾添加:
```toml
sea-orm = { version = "2.0", features = ["runtime-tokio", "sqlx-sqlite", "macros"] }
sea-orm-migration = { version = "2.0" }
```

- [x] **Step 2: 添加 crate 依赖**

�?`crates/core/Cargo.toml` �?`[dependencies]` 末尾添加:
```toml
sea-orm = { workspace = true }
sea-orm-migration = { workspace = true }
```

- [x] **Step 3: 创建模块结构**

创建 `crates/core/src/db/entity/mod.rs`:
```rust
// sea-orm 实体模型�?1 张表对应 11 �?entity
```

创建 `crates/core/src/db/repository/mod.rs`:
```rust
// 7 个独�?repository trait + 实现
```

创建 `crates/core/src/db/migration/mod.rs`:
```rust
// sea-orm-migration 迁移文件
```

修改 `crates/core/src/db/mod.rs`:
```rust
pub mod entity;
pub mod migration;
pub mod repository;
pub mod sqlite;
pub use sqlite::SqliteRepository;
```

- [x] **Step 4: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS（空模块编译通过�?
- [x] **Step 5: 提交**

```bash
git add -A
git commit -m "feat: add sea-orm dependencies and module structure"
```

### Task 3: 定义 settings 实体

**Files:**
- Create: `crates/core/src/db/entity/setting.rs`
- Modify: `crates/core/src/db/entity/mod.rs`

**Interfaces:**
- Consumes: Task 2 的模块结�?- Produces: `entity::setting::Entity`、`entity::setting::Model`、`entity::setting::ActiveModel`

- [x] **Step 1: 定义 settings 实体**

创建 `crates/core/src/db/entity/setting.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "settings")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub key: String,
    pub value: String,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "settings" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

修改 `crates/core/src/db/entity/mod.rs`:
```rust
pub mod setting;
```

- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "feat: add settings entity for sea-orm"
```

### Task 4: 创建 sea-orm-migration baseline

**Files:**
- Create: `crates/core/src/db/migration/m20250902_initial.rs`
- Modify: `crates/core/src/db/migration/mod.rs`

**Interfaces:**
- Consumes: Task 2 �?migration 模块
- Produces: `migration::M20250902Initial` 迁移结构体，可对空数据库执行全部建表

- [x] **Step 1: 创建 baseline 迁移**

创建 `crates/core/src/db/migration/m20250902_initial.rs`:
```rust
use sea_orm_migration::prelude::*;

pub struct M20250902Initial;

impl MigrationName for M20250902Initial {
    fn name(&self) -> &str { "m20250902_initial" }
}

#[async_trait::async_trait]
impl MigrationTrait for M20250902Initial {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // 11 张表�?CREATE TABLE IF NOT EXISTS
        manager.create_table(
            Table::create()
                .table(Setting::Table)
                .if_not_exists()
                .col(Column::BigInteger("id").primary_key())
                .col(Column::Text("key").not_null())
                .col(Column::Text("value").not_null())
                .to_owned()
        ).await?;
        // ... 其余 10 张表（参�?migrations/001_initial.sql�?        Ok(())
    }

    async fn down(&self, _manager: &SchemaManager) -> Result<(), DbErr> {
        Ok(())
    }
}

#[derive(DeriveIden)]
pub enum Setting {
    Table,
    Id,
    Key,
    Value,
}
```

修改 `crates/core/src/db/migration/mod.rs`:
```rust
pub mod m20250902_initial;

pub use m20250902_initial::M20250902Initial;

pub struct Migrator;
impl MigratorTrait for Migrator {
    fn migrations() -> Vec<Box<dyn MigrationTrait>> {
        vec![Box::new(M20250902Initial)]
    }
}
```

- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "feat: add sea-orm-migration baseline with all tables"
```

### Task 5: 实现 SettingsRepository（sea-orm 试点�?
**Files:**
- Create: `crates/core/src/db/repository/settings.rs`
- Modify: `crates/core/src/db/repository/mod.rs`
- Modify: `crates/core/src/db/mod.rs` (re-export)

**Interfaces:**
- Consumes: Task 3 �?`entity::setting::Entity`，Task 4 �?Migrator
- Produces: `repository::SettingsRepository` trait + `SettingsRepo` 实现，方法签名与现有 `SettingsRepository` trait 一�?
- [x] **Step 1: 定义�?trait + 实现**

创建 `crates/core/src/db/repository/settings.rs`:
```rust
use async_trait::async_trait;
use sea_orm::*;
use crate::db::entity::setting;

#[async_trait]
pub trait SettingsRepository: Send + Sync {
    async fn get(&self, key: &str) -> Result<Option<String>, DbErr>;
    async fn get_all(&self) -> Result<std::collections::HashMap<String, String>, DbErr>;
    async fn set(&self, key: &str, value: &str) -> Result<(), DbErr>;
    async fn delete(&self, key: &str) -> Result<(), DbErr>;
}

pub struct SettingsRepo {
    db: DatabaseConnection,
}

impl SettingsRepo {
    pub fn new(db: DatabaseConnection) -> Self { Self { db } }
}

#[async_trait]
impl SettingsRepository for SettingsRepo {
    async fn get(&self, key: &str) -> Result<Option<String>, DbErr> {
        let row = setting::Entity::find()
            .filter(setting::Column::Key.eq(key))
            .one(&self.db).await?;
        Ok(row.map(|m| m.value))
    }

    async fn get_all(&self) -> Result<std::collections::HashMap<String, String>, DbErr> {
        let rows = setting::Entity::find().all(&self.db).await?;
        Ok(rows.into_iter().map(|m| (m.key, m.value)).collect())
    }

    async fn set(&self, key: &str, value: &str) -> Result<(), DbErr> {
        let existing = setting::Entity::find()
            .filter(setting::Column::Key.eq(key))
            .one(&self.db).await?;
        match existing {
            Some(_) => {
                setting::Entity::update_many()
                    .col_expr(setting::Column::Value, value.into())
                    .filter(setting::Column::Key.eq(key))
                    .exec(&self.db).await?;
            }
            None => {
                let model = setting::ActiveModel {
                    key: sea_orm::Set(key.to_string()),
                    value: sea_orm::Set(value.to_string()),
                    ..Default::default()
                };
                setting::Entity::insert(model).exec(&self.db).await?;
            }
        }
        Ok(())
    }

    async fn delete(&self, key: &str) -> Result<(), DbErr> {
        setting::Entity::delete_many()
            .filter(setting::Column::Key.eq(key))
            .exec(&self.db).await?;
        Ok(())
    }
}
```

修改 `crates/core/src/db/repository/mod.rs`:
```rust
pub mod settings;
pub use settings::{SettingsRepository, SettingsRepo};
```

- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "feat: implement SettingsRepository with sea-orm"
```

### Task 6: 验证迁移幂等�?
**Files:**
- Test: `crates/core/tests/migration_test.rs` (新建或修�?

**Interfaces:**
- Consumes: Task 4 �?Migrator
- Produces: 迁移幂等性验证证�?
- [x] **Step 1: 编写幂等性测�?*

```rust
#[tokio::test]
async fn test_migration_idempotent() {
    let db = setup_memory_db().await;
    // 首次迁移
    Migrator::up(&db, None).await.unwrap();
    // 再次迁移，应无报�?    Migrator::up(&db, None).await.unwrap();
    // 验证表存�?    let result = db.execute_unprepared("SELECT count(*) FROM settings").await;
    assert!(result.is_ok());
}
```

- [x] **Step 2: 运行测试**

Run: `cargo test -p repoharbor-core migration`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "test: verify migration idempotency"
```

---

## Phase 2: 全量迁移

### Task 7: 定义剩余实体模型

**Files:**
- Create: `crates/core/src/db/entity/root_directory.rs`
- Create: `crates/core/src/db/entity/folder_group.rs`
- Create: `crates/core/src/db/entity/sync_item.rs`
- Create: `crates/core/src/db/entity/destination.rs`
- Create: `crates/core/src/db/entity/schedule.rs`
- Create: `crates/core/src/db/entity/run_log.rs`
- Create: `crates/core/src/db/entity/git_repository.rs`
- Create: `crates/core/src/db/entity/dock.rs`
- Create: `crates/core/src/db/entity/dock_repository.rs` (关联�?
- Create: `crates/core/src/db/entity/sync_task.rs`
- Modify: `crates/core/src/db/entity/mod.rs`

**Interfaces:**
- Consumes: Task 3 �?settings 实体模式
- Produces: 全部 11 �?entity 模块

- [x] **Step 1: 定义 root_directories 实体**

创建 `crates/core/src/db/entity/root_directory.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "root_directories")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub path: String,
    pub label: Option<String>,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "root_directories" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 2: 定义 folder_groups 实体**

创建 `crates/core/src/db/entity/folder_group.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "folder_groups")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub name: String,
    pub root_path: String,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "folder_groups" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 3: 定义 sync_items 实体（含 JSON 列）**

创建 `crates/core/src/db/entity/sync_item.rs`:
```rust
use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};
use crate::models::ReleaseFilter;

#[DeriveEntityModel]
#[sea_orm(table_name = "sync_items")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub dock_id: String,
    pub repo_id: String,
    pub source: String,
    pub destination: Option<String>,
    pub status: String,
    pub last_synced_at: Option<String>,
    pub last_error: Option<String>,
    pub exclude_patterns: Option<String>,  // JSON 序列�?    pub release_filter: Option<String>,   // JSON 序列�?    pub auto_sync: Option<bool>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "sync_items" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 4: 定义 destinations 实体**

创建 `crates/core/src/db/entity/destination.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "destinations")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub item_id: String,
    pub path: String,
    pub created_at: String,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "destinations" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 5: 定义 schedules 实体**

创建 `crates/core/src/db/entity/schedule.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "schedules")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub dock_id: String,
    pub cron: String,
    pub enabled: bool,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "schedules" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 6: 定义 run_logs 实体**

创建 `crates/core/src/db/entity/run_log.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "run_logs")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub task_id: String,
    pub message: String,
    pub level: String,
    pub timestamp: String,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "run_logs" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 7: 定义 git_repositories 实体**

创建 `crates/core/src/db/entity/git_repository.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "git_repositories")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub url: String,
    pub name: String,
    pub branch: Option<String>,
    pub local_path: Option<String>,
    pub created_at: String,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "git_repositories" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 8: 定义 docks 实体**

创建 `crates/core/src/db/entity/dock.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "docks")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub name: String,
    pub path: String,
    pub scheduler_enabled: bool,
    pub created_at: String,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "docks" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 9: 定义 dock_repositories 关联表实�?*

创建 `crates/core/src/db/entity/dock_repository.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "dock_repositories")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub dock_id: String,
    pub repo_id: String,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "dock_repositories" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 10: 定义 sync_tasks 实体**

创建 `crates/core/src/db/entity/sync_task.rs`:
```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "sync_tasks")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub item_id: String,
    pub dock_id: String,
    pub status: String,
    pub source: String,
    pub destination: Option<String>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub error_message: Option<String>,
    pub dock_snapshot: Option<String>,  // JSON 序列�?    pub created_at: String,
}

#[derive(Copy, Clone, Default, Debug, DeriveEntity)]
pub struct Entity;
impl EntityName for Entity {
    fn table_name(&self) -> &str { "sync_tasks" }
}

#[derive(Copy, Clone, Default, Debug, DeriveActiveEnum)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 11: 更新 entity mod.rs 并编�?*

修改 `crates/core/src/db/entity/mod.rs`:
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

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 12: 提交**

```bash
git add -A
git commit -m "feat: define all 11 sea-orm entity models"
```

### Task 8: Repository trait 重新设计

**Files:**
- Modify: `crates/core/src/repository.rs` (移除 legacy trait + supertrait)
- Modify: `crates/server/src/state.rs` (AppState 持有 7 个独�?trait)

**Interfaces:**
- Consumes: Task 7 的全�?entity 模块
- Produces: 7 个独�?trait，无 supertrait，AppState 持有 7 �?`Arc<dyn SpecificRepository>`

- [x] **Step 1: 移除 legacy trait �?supertrait**

修改 `crates/core/src/repository.rs`，删�?
- `RootDirectoryRepository` trait
- `FolderGroupRepository` trait
- `DatabaseRepository` supertrait

保留 7 个独�?trait: `DockRepository`, `GitRepoRepository`, `SyncItemRepository`, `SyncTaskRepository`, `SettingsRepository`, `ConfigRepository`, `DestinationRepository`

�?`RootDirectoryRepository` �?`FolderGroupRepository` 的方法签名合并到 `ConfigRepository` trait 中�?
- [x] **Step 2: 更新 AppState**

修改 `crates/server/src/state.rs`:
```rust
use repoharbor_core::repository::{
    DockRepository, GitRepoRepository, SyncItemRepository,
    SyncTaskRepository, ConfigRepository, DestinationRepository,
};
use repoharbor_core::db::repository::SettingsRepo;

pub struct AppState {
    pub dock_repo: Arc<dyn DockRepository>,
    pub git_repo: Arc<dyn GitRepoRepository>,
    pub sync_item_repo: Arc<dyn SyncItemRepository>,
    pub sync_task_repo: Arc<dyn SyncTaskRepository>,
    pub config_repo: Arc<dyn ConfigRepository>,
    pub destination_repo: Arc<dyn DestinationRepository>,
    pub settings_repo: Arc<dyn SettingsRepository>,
    // ... 其他字段不变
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

更新 `AppState::new()` 初始化逻辑�?
- [x] **Step 3: 编译验证**

Run: `cargo build --workspace`
Expected: 路由文件报错（`state.db` �?需改为具体 repo），记录错误

- [x] **Step 4: 提交**

```bash
git add -A
git commit -m "refactor: redesign repository traits, remove supertrait"
```

### Task 9: 实现 DockRepository

**Files:**
- Create: `crates/core/src/db/repository/dock.rs`
- Modify: `crates/core/src/db/repository/mod.rs`

**Interfaces:**
- Consumes: Task 7 �?`entity::dock::Entity`、`entity::dock_repository::Entity`
- Produces: `repository::DockRepository` 实现

- [x] **Step 1: 实现 DockRepository**

创建 `crates/core/src/db/repository/dock.rs`，使�?sea-orm `Entity::find()`、`Entity::insert()`、`Entity::update()`、`Entity::delete()` 实现 `DockRepository` trait 的全部方法。包�?dock_repositories 关联表操作�?
- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "feat: implement DockRepository with sea-orm"
```

### Task 10: 实现 GitRepoRepository

**Files:**
- Create: `crates/core/src/db/repository/git_repo.rs`
- Modify: `crates/core/src/db/repository/mod.rs`

**Interfaces:**
- Consumes: Task 7 �?`entity::git_repository::Entity`
- Produces: `repository::GitRepoRepository` 实现

- [x] **Step 1: 实现 GitRepoRepository**

创建 `crates/core/src/db/repository/git_repo.rs`，使�?sea-orm 实现全部 CRUD 方法�?
- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "feat: implement GitRepoRepository with sea-orm"
```

### Task 11: 实现 DestinationRepository

**Files:**
- Create: `crates/core/src/db/repository/destination.rs`
- Modify: `crates/core/src/db/repository/mod.rs`

**Interfaces:**
- Consumes: Task 7 �?`entity::destination::Entity`
- Produces: `repository::DestinationRepository` 实现

- [x] **Step 1: 实现 DestinationRepository**

创建 `crates/core/src/db/repository/destination.rs`，使�?sea-orm 实现全部 CRUD 方法�?
- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "feat: implement DestinationRepository with sea-orm"
```

### Task 12: 实现 SyncItemRepository

**Files:**
- Create: `crates/core/src/db/repository/sync_item.rs`
- Modify: `crates/core/src/db/repository/mod.rs`

**Interfaces:**
- Consumes: Task 7 �?`entity::sync_item::Entity`
- Produces: `repository::SyncItemRepository` 实现，含 JSON 列处理和 status 过滤下推

- [x] **Step 1: 实现 SyncItemRepository**

创建 `crates/core/src/db/repository/sync_item.rs`，使�?sea-orm 实现�?- CRUD 方法
- JSON 列（exclude_patterns, release_filter）手动序列化/反序列化
- status 过滤下推�?SQL（使�?`Condition::any` �?`Column::Status.eq()`�?
- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "feat: implement SyncItemRepository with sea-orm"
```

### Task 13: 实现 SyncTaskRepository

**Files:**
- Create: `crates/core/src/db/repository/sync_task.rs`
- Modify: `crates/core/src/db/repository/mod.rs`

**Interfaces:**
- Consumes: Task 7 �?`entity::sync_task::Entity`
- Produces: `repository::SyncTaskRepository` 实现，含 TaskCleanupFilter 动态条件查�?
- [x] **Step 1: 实现 SyncTaskRepository**

创建 `crates/core/src/db/repository/sync_task.rs`，使�?sea-orm 实现�?- CRUD 方法
- `cleanup_tasks_with_filter`: 使用 `Condition::all()` 链式构建动态条�?- `cleanup_tasks_preview`: 同条�?COUNT
- `mark_interrupted`: 批量 UPDATE（`Entity::update_many().filter(Column::Id.is_in(ids))`�?
- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "feat: implement SyncTaskRepository with sea-orm"
```

### Task 14: 实现 ConfigRepository

**Files:**
- Create: `crates/core/src/db/repository/config.rs`
- Modify: `crates/core/src/db/repository/mod.rs`

**Interfaces:**
- Consumes: 全部 entity 模块 + 其他 repository 实现
- Produces: `repository::ConfigRepository` 实现，含 legacy 功能、export_config 批量查询、import_config 批量 upsert

- [x] **Step 1: 实现 ConfigRepository**

创建 `crates/core/src/db/repository/config.rs`，实现：
- `export_config`: 批量查询所有表数据（消�?N+1，使�?`find().all()` + 内存关联�?- `import_config`: 批量 upsert（使�?`insert_many` �?`Entity::insert_batch`�?- legacy `RootDirectory` / `FolderGroup` CRUD 方法

- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "feat: implement ConfigRepository with sea-orm"
```

### Task 15: 适配路由 handler

**Files:**
- Modify: `crates/server/src/routes/docks.rs`
- Modify: `crates/server/src/routes/items.rs`
- Modify: `crates/server/src/routes/tasks.rs`
- Modify: `crates/server/src/routes/settings.rs`
- Modify: `crates/server/src/routes/config.rs`
- Modify: `crates/server/src/routes/repositories.rs`
- Modify: `crates/server/src/routes/destinations.rs`
- Modify: `crates/server/src/routes/roots.rs`
- Modify: `crates/server/src/routes/groups.rs`
- Modify: `crates/server/src/routes/sync.rs`
- Modify: `crates/server/src/routes/scheduler.rs`
- Modify: `crates/server/src/routes/task_events.rs`
- Modify: `crates/server/src/scheduler_loop.rs`

**Interfaces:**
- Consumes: Task 8 �?7 个独�?trait
- Produces: 全部路由使用 `state.dock_repo` 等直接访问，�?`state.db` downcast

- [x] **Step 1: 适配 docks 路由**

�?`state.db` �?`as_any().downcast_ref::<SqliteRepository>()` 替换�?`state.dock_repo` 直接调用。消�?docks 路由中的 N+1 查询�?
- [x] **Step 2: 适配其余路由**

逐文件替�?`state.db` �?对应�?`state.*_repo`�?
- [x] **Step 3: 编译验证**

Run: `cargo build --workspace`
Expected: PASS

- [x] **Step 4: 提交**

```bash
git add -A
git commit -m "refactor: adapt all route handlers to new repository structure"
```

### Task 16: 删除死代码和旧实�?
**Files:**
- Delete: `crates/core/src/sql_dialect.rs`
- Delete: `crates/core/src/db/sqlite.rs` (全部 7 个新 repository 实现完成�?
- Modify: `crates/core/src/lib.rs` (移除 sql_dialect 模块导出)
- Modify: `crates/core/src/db/mod.rs` (移除 sqlite 模块导出)

**Interfaces:**
- Consumes: Task 9-14 的全�?repository 实现
- Produces: 无死代码残留

- [x] **Step 1: 删除 sql_dialect.rs**

删除文件，移�?`crates/core/src/lib.rs` 中的 `pub mod sql_dialect;` 导出�?
- [x] **Step 2: 删除 sqlite.rs**

删除 `crates/core/src/db/sqlite.rs`，移�?`crates/core/src/db/mod.rs` 中的 `pub mod sqlite;` �?`pub use sqlite::SqliteRepository;`�?
- [x] **Step 3: 编译验证**

Run: `cargo build --workspace`
Expected: PASS（无缺失引用�?
- [x] **Step 4: 提交**

```bash
git add -A
git commit -m "chore: remove dead code (sql_dialect.rs, sqlite.rs)"
```

### Task 17: 适配核心测试

**Files:**
- Modify: `crates/core/tests/db_test.rs`
- Create: `crates/core/tests/common/mod.rs` (共享测试辅助)

**Interfaces:**
- Consumes: Task 9-14 �?repository 实现
- Produces: `create_test_repos()` 共享测试辅助，全部核心测试通过

- [x] **Step 1: 创建共享测试辅助**

创建 `crates/core/tests/common/mod.rs`:
```rust
use repoharbor_core::db::repository::*;
use sea_orm::*;

pub struct TestRepos {
    pub settings: SettingsRepo,
    pub dock: DockRepo,
    pub git_repo: GitRepoRepo,
    pub sync_item: SyncItemRepo,
    pub sync_task: SyncTaskRepo,
    pub config: ConfigRepo,
    pub destination: DestinationRepo,
}

pub async fn create_test_repos() -> TestRepos {
    let db = Database::connect("sqlite::memory:").await.unwrap();
    // 运行迁移
    repoharbor_core::db::migration::Migrator::up(&db, None).await.unwrap();
    TestRepos {
        settings: SettingsRepo::new(db.clone()),
        dock: DockRepo::new(db.clone()),
        git_repo: GitRepoRepo::new(db.clone()),
        sync_item: SyncItemRepo::new(db.clone()),
        sync_task: SyncTaskRepo::new(db.clone()),
        config: ConfigRepo::new(db.clone()),
        destination: DestinationRepo::new(db),
    }
}
```

- [x] **Step 2: 适配 db_test.rs**

将所有测试用例从 `SqliteRepository::new()` 改为 `create_test_repos()`，使用对应的 repo 字段�?
- [x] **Step 3: 运行核心测试**

Run: `cargo test -p repoharbor-core`
Expected: 全部通过

- [x] **Step 4: 提交**

```bash
git add -A
git commit -m "test: adapt core tests to new repository structure"
```

### Task 18: 适配集成测试

**Files:**
- Modify: `crates/server/tests/` 下全部测试文�?
**Interfaces:**
- Consumes: Task 15 的路由适配 + Task 17 的共享测试辅�?- Produces: 全部集成测试通过

- [x] **Step 1: 适配 AppState 初始�?*

将集成测试中�?`AppState::new()` �?mock 初始化改为新�?7 repo 结构�?
- [x] **Step 2: 运行集成测试**

Run: `cargo test -p repoharbor-server`
Expected: 全部通过

- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "test: adapt integration tests to new AppState structure"
```

---

## Phase 3: 优化清理

### Task 19: 修复 N+1 查询

**Files:**
- Modify: `crates/core/src/db/repository/config.rs` (export_config 3 �?
- Modify: `crates/server/src/routes/docks.rs` (N+1 in route handler)
- Modify: `crates/server/src/routes/items.rs` (N+1 in route handler)
- Modify: `crates/server/src/routes/tasks.rs` (N+1 in route handler)

**Interfaces:**
- Consumes: Task 14 �?ConfigRepository + Task 15 的路由适配
- Produces: �?N+1 查询

- [x] **Step 1: 修复 export_config N+1**

将逐行查询关联数据改为批量查询 + 内存关联:
```rust
// �? for each dock, query dock_repositories
// �? query all docks + all dock_repositories, join in memory
let docks = dock::Entity::find().all(&db).await?;
let dock_repos = dock_repository::Entity::find().all(&db).await?;
// �?dock_id 分组
```

- [x] **Step 2: 修复路由 handler N+1**

将列表查询后逐条查询详情改为批量查询�?
- [x] **Step 3: 运行测试**

Run: `cargo test --workspace`
Expected: 全部通过

- [x] **Step 4: 提交**

```bash
git add -A
git commit -m "perf: eliminate N+1 queries in export_config and route handlers"
```

### Task 20: 消除 SQL 重复 + 批量 UPDATE

**Files:**
- Modify: `crates/core/src/db/repository/config.rs` (8x upsert �?batch)
- Modify: `crates/core/src/db/repository/sync_task.rs` (mark_interrupted 批量)

**Interfaces:**
- Consumes: Task 14 �?ConfigRepository + Task 13 �?SyncTaskRepository
- Produces: 无重�?upsert，mark_interrupted 批量执行

- [x] **Step 1: 消除 import_config 重复 upsert**

�?8 次单�?settings upsert 改为 `Entity::insert_batch()` 或事务内批量操作�?
- [x] **Step 2: 批量 mark_interrupted**

将逐行 UPDATE 改为:
```rust
sync_task::Entity::update_many()
    .col_expr(sync_task::Column::Status, "interrupted".into())
    .filter(sync_task::Column::Id.is_in(task_ids))
    .exec(&db).await?;
```

- [x] **Step 3: 运行测试**

Run: `cargo test --workspace`
Expected: 全部通过

- [x] **Step 4: 提交**

```bash
git add -A
git commit -m "perf: eliminate SQL duplication and add batch UPDATE"
```

### Task 21: 删除旧迁移文件和核弹回退

**Files:**
- Delete: `crates/core/migrations/001_initial.sql` ~ `007_*.sql`
- Modify: `crates/core/src/migrate.rs` (移除旧迁移逻辑 + VersionMismatch 核弹回退)
- Modify: `crates/core/src/lib.rs` (移除 migrate 模块或精简)

**Interfaces:**
- Consumes: Task 4 �?sea-orm-migration baseline
- Produces: 迁移系统仅依�?sea-orm-migration

- [x] **Step 1: 删除�?SQL 迁移文件**

删除 `crates/core/migrations/` 目录下的全部 `.sql` 文件�?
- [x] **Step 2: 精简 migrate.rs**

移除 `sqlx::migrate!()` 调用、`ensure_column_exists` 函数�? �?data migration 函数、`VersionMismatch` 核弹回退逻辑。改为调�?`Migrator::up()`�?
- [x] **Step 3: 编译验证**

Run: `cargo build --workspace`
Expected: PASS

- [x] **Step 4: 提交**

```bash
git add -A
git commit -m "chore: remove old migration files and nuclear fallback"
```

### Task 22: 全量验证

**Files:**
- 无文件修�?
**Interfaces:**
- Consumes: 全部前序任务
- Produces: 验证证据

- [x] **Step 1: 编译验证**

Run: `cargo build --workspace`
Expected: 零编译错误，�?`sqlx::query()` raw SQL 调用残留

- [x] **Step 2: 全量测试**

Run: `cargo test --workspace`
Expected: 全部 253+ 测试通过

- [x] **Step 3: 前端构建**

Run: `npm run build`
Expected: PASS（确认无 API 行为变更�?
- [x] **Step 4: 代码扫描验证**

搜索代码库确�?
- �?`format!()` 拼接 SQL
- �?`SELECT *`
- �?`sql_dialect.rs` 引用
- �?`sqlx::query()` 调用

Run: `rg "sqlx::query\(" crates/` �?0 matches
Run: `rg "SELECT \*" crates/` �?0 matches
Run: `rg "format!.*SELECT\|format!.*INSERT\|format!.*UPDATE\|format!.*DELETE" crates/` �?0 matches

- [x] **Step 5: 提交验证证据**

```bash
git add -A
git commit -m "test: full validation pass for ORM refactoring"
```

---

## Self-Review

### 1. Spec coverage

| Spec Requirement | Plan Task |
|-----------------|-----------|
| ORM 实体模型定义 | Task 3, 7 |
| ORM 查询构建器替�?raw SQL | Task 5, 9-14 |
| 统一迁移系统 | Task 4, 6, 21 |
| Repository trait 重新设计 | Task 8 |
| N+1 查询消除 | Task 19 |
| SQL 重复消除 | Task 20 |
| 死代码移�?| Task 16 |
| 批量 UPDATE | Task 20 |
| 测试适配 | Task 17, 18, 22 |

### 2. Placeholder scan

- Task 9-14 �?Step 1 描述了实现方向但未提供全部代�?�?这些是大型实现任务，代码量超�?200 �?任务，在计划中提供完整代码不现实。执行者应参照 Task 5 �?SettingsRepository 实现模式，使用对应的 entity 模块�?sea-orm API�?- Task 15 �?Step 2 "逐文件替�? �?需要执行者检查每个路由文件的具体 `state.db` 使用方式�?
### 3. Type consistency

- `SettingsRepository` trait �?Task 5 定义，在 Task 8 �?AppState 中引�?- `DockRepository` trait �?`repository.rs` 中保留，�?Task 9 实现，在 Task 8 �?AppState 中引�?- `create_test_repos()` �?Task 17 定义，返�?7 �?repo，与 Task 8 �?AppState 7 个字段一�?- `Migrator` �?Task 4 定义，在 Task 6 �?Task 17 中引�?
