# Task 5: 实现 SettingsRepository（sea-orm 试点）

## Task Description

创建基于 sea-orm 的 `SettingsRepo` 实现，实现现有的 `SettingsRepository` trait（来自 `repository.rs`），用 sea-orm 查询构建器替代 raw SQL。这是 sea-orm 的试点实现，后续任务将参照此模式实现其余 6 个 repository。

**重要纠正：** 计划文档创建了一个新的 `SettingsRepository` trait（使用 `DbErr`），但正确做法是实现**现有的** `SettingsRepository` trait（来自 `repository.rs`，使用 `DbError`），这样新实现才能作为现有代码的 drop-in 替换。

## Files

- Create: `crates/core/src/db/repository/settings.rs`
- Modify: `crates/core/src/db/repository/mod.rs` (add `pub mod settings;` and re-export)
- Modify: `crates/core/src/db/mod.rs` (add re-export if needed)
- Modify: `crates/core/src/error.rs` (add `SeaOrm` variant to `DbError`)

## Interfaces

- Consumes: Task 3 的 `entity::setting::Entity`，Task 4 的 Migrator
- Produces: `SettingsRepo` struct，实现现有 `SettingsRepository` trait

## Step 1: 添加 SeaOrm 变体到 DbError

修改 `crates/core/src/error.rs`，在 `DbError` enum 中添加：

```rust
pub enum DbError {
    #[error("database error: {0}")] Sqlx(#[from] sqlx::Error),
    #[error("migration error: {0}")] Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("orm error: {0}")] SeaOrm(#[from] sea_orm::DbErr),
    #[error("not found: {0}")] NotFound(String),
    #[error("conflict: {0}")] Conflict(String),
    #[error("validation error: {0}")] Validation(String),
}
```

这样 `DbErr` 可以通过 `?` 自动转换为 `DbError`。

## Step 2: 创建 SettingsRepo 实现

创建 `crates/core/src/db/repository/settings.rs`:

```rust
use async_trait::async_trait;
use sea_orm::*;
use std::collections::HashMap;
use crate::db::entity::setting;
use crate::error::DbError;
use crate::repository::SettingsRepository;

pub struct SettingsRepo {
    db: DatabaseConnection,
}

impl SettingsRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

#[async_trait]
impl SettingsRepository for SettingsRepo {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError> {
        let row = setting::Entity::find()
            .filter(setting::Column::Key.eq(key))
            .one(&self.db)
            .await?;
        Ok(row.map(|m| m.value))
    }

    async fn set(&self, key: &str, value: &str) -> Result<(), DbError> {
        let existing = setting::Entity::find()
            .filter(setting::Column::Key.eq(key))
            .one(&self.db)
            .await?;

        match existing {
            Some(model) => {
                let mut active: setting::ActiveModel = model.into();
                active.value = Set(value.to_string());
                active.updated_at = Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string());
                active.update(&self.db).await?;
            }
            None => {
                let active = setting::ActiveModel {
                    key: Set(key.to_string()),
                    value: Set(value.to_string()),
                    updated_at: Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()),
                };
                setting::Entity::insert(active).exec(&self.db).await?;
            }
        }
        Ok(())
    }

    async fn get_all(&self) -> Result<HashMap<String, String>, DbError> {
        let rows = setting::Entity::find().all(&self.db).await?;
        Ok(rows.into_iter().map(|m| (m.key, m.value)).collect())
    }
}
```

**关键纠正：**
- 使用 `DbError`（不是 `DbErr`）作为错误类型，实现现有的 `SettingsRepository` trait
- `set` 方法必须更新 `updated_at`（计划遗漏了这一点）
- 使用 `chrono::Utc::now().format("%Y-%m-%d %H:%M:%S")` 生成时间戳，与 SQLite `datetime('now')` 格式一致
- `chrono` 已在 workspace 依赖中

## Step 3: 更新模块导出

修改 `crates/core/src/db/repository/mod.rs`:
```rust
pub mod settings;
pub use settings::SettingsRepo;
```

## Step 4: 编译验证

Run: `cargo build -p repoharbor-core`
Expected: PASS

## Step 5: 提交

```bash
git add -A
git commit -m "feat: implement SettingsRepository with sea-orm"
```

## Existing SettingsRepository Trait (DO NOT MODIFY)

From `crates/core/src/repository.rs`:
```rust
#[async_trait]
pub trait SettingsRepository: Send + Sync {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError>;
    async fn set(&self, key: &str, value: &str) -> Result<(), DbError>;
    async fn get_all(&self) -> Result<HashMap<String, String>, DbError>;
}
```

## Existing SQL Queries (for reference)

From `crates/core/src/db/sqlite.rs`:
- `get`: `SELECT value FROM settings WHERE key = ?`
- `set`: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
- `get_all`: `SELECT key, value FROM settings`

## Global Constraints

- Language: zh-CN (code comments in English)
- Implement the EXISTING `SettingsRepository` trait from `repository.rs` (not a new trait)
- Use `DbError` as error type (not `DbErr`)
- `set` method MUST update `updated_at` on conflict
- `chrono` is available as workspace dependency
- Do NOT modify the existing `SettingsRepository` trait or `SqliteRepository` implementation
- Do NOT modify any migration files
- Do NOT modify any entity files
- Follow sea-orm 2.0 API conventions

## TDD Note

This task has testable behavior. TDD evidence:
- RED: Write a test that creates `SettingsRepo` with an in-memory SQLite database, calls `get`/`set`/`get_all`, and verify it fails because `SettingsRepo` doesn't exist yet
- GREEN: After creating `SettingsRepo`, the test passes

For in-memory SQLite testing with sea-orm:
```rust
let db = Database::connect("sqlite::memory:").await.unwrap();
// Run migrations first
crate::db::migration::Migrator::up(&db, None).await.unwrap();
let repo = SettingsRepo::new(db);
```

Note: If writing a full integration test is too complex for this task, at minimum verify that `cargo build` passes and the implementation compiles correctly against the existing trait.

## Self-Check

After completing all steps, verify:
1. `crates/core/src/error.rs` has `SeaOrm` variant in `DbError`
2. `crates/core/src/db/repository/settings.rs` exists with `SettingsRepo` implementing `SettingsRepository`
3. `crates/core/src/db/repository/mod.rs` has `pub mod settings;` and re-export
4. `cargo build -p repoharbor-core` passes
5. `SettingsRepo` implements the EXISTING `SettingsRepository` trait (from `repository.rs`)
6. `set` method updates `updated_at` on conflict
7. Commit message: `feat: implement SettingsRepository with sea-orm`