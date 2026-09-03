# Task 16: 删除死代码和旧实现

## 参考文件
- **state.rs**: `crates/server/src/state.rs` — 需要从 SqliteRepository 切换到 sea-orm repos
- **sqlite.rs**: `crates/core/src/db/sqlite.rs` — 旧实现，需删除
- **sql_dialect.rs**: `crates/core/src/sql_dialect.rs` — 死代码，需删除
- **migrate.rs**: `crates/core/src/migrate.rs` — VersionMismatch 核弹回退，需清理
- **db/mod.rs**: `crates/core/src/db/mod.rs` — 模块导出
- **lib.rs**: `crates/core/src/lib.rs` — 模块导出
- **新 repos**: `crates/core/src/db/repository/` — DockRepo, GitRepoRepo, SyncItemRepo, SyncTaskRepo, ConfigRepo, DestinationRepo, SettingsRepo

## 子任务

### 1. 更新 state.rs — 从 SqliteRepository 切换到 sea-orm repos

**旧代码**:
```rust
use repoharbor_core::db::SqliteRepository;
let db = SqliteRepository::new(db_file.to_str().unwrap()).await?;
let mut dock_repo: Arc<dyn DockRepository> = Arc::new(db.clone());
// ... 7 repos
```

**新代码**:
```rust
use repoharbor_core::db::repository::{DockRepo, GitRepoRepo, SyncItemRepo, SyncTaskRepo, ConfigRepo, DestinationRepo, SettingsRepo};
use repoharbor_core::db::migration::Migrator;
use sea_orm::{Database, DatabaseConnection};
use sea_orm_migration::MigratorTrait;

let db_url = format!("sqlite://{}?mode=rwc", db_file.to_str().unwrap());
let db_conn = Database::connect(&db_url).await?;
// Run sea-orm migrations
Migrator::up(&db_conn, None).await?;

let dock_repo: Arc<dyn DockRepository> = Arc::new(DockRepo::new(db_conn.clone()));
let git_repo: Arc<dyn GitRepoRepository> = Arc::new(GitRepoRepo::new(db_conn.clone()));
let sync_item_repo: Arc<dyn SyncItemRepository> = Arc::new(SyncItemRepo::new(db_conn.clone()));
let sync_task_repo: Arc<dyn SyncTaskRepository> = Arc::new(SyncTaskRepo::new(db_conn.clone()));
let config_repo: Arc<dyn ConfigRepository> = Arc::new(ConfigRepo::new(db_conn.clone()));
let destination_repo: Arc<dyn DestinationRepository> = Arc::new(DestinationRepo::new(db_conn.clone()));
let settings_repo: Arc<dyn SettingsRepository> = Arc::new(SettingsRepo::new(db_conn));
```

**迁移块** (lines 106-146): 同样需要更新 `SqliteRepository::new()` → `Database::connect()` + repos

**PRAGMA journal_mode=WAL**: SqliteRepository::new() 设置了 WAL 模式。sea-orm 的 Database::connect() 可能不自动设置。需要检查是否需要手动设置。可以通过 `db_conn.execute_unprepared("PRAGMA journal_mode=WAL")` 设置。

### 2. 删除 sql_dialect.rs
- 从 `lib.rs` 删除 `pub mod sql_dialect;`
- 删除 `crates/core/src/sql_dialect.rs` 文件
- 删除或注释 `crates/core/tests/sql_dialect_test.rs`（测试适配在 Task 17 处理，但此文件会编译失败，需删除）

### 3. 删除 sqlite.rs
- 从 `db/mod.rs` 删除 `pub mod sqlite;` 和 `pub use sqlite::SqliteRepository;`
- 删除 `crates/core/src/db/sqlite.rs` 文件
- **前提**: state.rs 已更新为不使用 SqliteRepository

### 4. 清理 migrate.rs
- 删除 VersionMismatch 核弹回退块 (lines 264-279)
- `run_migrations()` 函数不再被调用（只有 sqlite.rs 调用它，已删除）
- 可以保留 `migrate.rs` 文件但简化，或删除整个文件
- 从 `lib.rs` 删除 `pub mod migrate;`（如果删除整个文件）
- 删除旧 SQL 迁移文件 `crates/core/migrations/001_*.sql` ~ `007_*.sql`

### 5. 更新 db/mod.rs
```rust
pub mod entity;
pub mod migration;
pub mod repository;
// sqlite 模块已删除
```

## 验证
```bash
cargo build --workspace
```
全 workspace 必须编译通过。测试文件可能失败（Task 17 修复）。
