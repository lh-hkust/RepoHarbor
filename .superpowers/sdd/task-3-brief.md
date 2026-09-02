# Task 3: 定义 settings 实体

## Task Description

为 settings 表定义 sea-orm 实体模型（Entity、Model、ActiveModel），验证编译通过。

**重要纠正：** 计划文档中的实体定义有误（使用 `id: i64` 作为主键），实际数据库 schema 使用 `key TEXT PRIMARY KEY`。以下为正确的 schema 和实体定义。

## Database Schema (from migrations/001_initial.sql)

```sql
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

## Files

- Create: `crates/core/src/db/entity/setting.rs`
- Modify: `crates/core/src/db/entity/mod.rs` (add `pub mod setting;`)

## Interfaces

- Consumes: Task 2 的模块结构（`crates/core/src/db/entity/mod.rs` 已存在）
- Produces: `entity::setting::Entity`、`entity::setting::Model`、`entity::setting::ActiveModel`

## Step 1: 定义 settings 实体

创建 `crates/core/src/db/entity/setting.rs`:

```rust
use sea_orm::entity::prelude::*;

#[DeriveEntityModel]
#[sea_orm(table_name = "settings")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub key: String,
    pub value: String,
    pub updated_at: String,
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
//! Sea-ORM 实体定义模块
//! 后续任务将在此定义数据库表对应的实体结构

pub mod setting;
```

## Step 2: 编译验证

Run: `cargo build -p repoharbor-core`
Expected: PASS

## Step 3: 提交

```bash
git add -A
git commit -m "feat: add settings entity for sea-orm"
```

## Context

### Current entity/mod.rs content:
```rust
//! Sea-ORM 实体定义模块
//! 后续任务将在此定义数据库表对应的实体结构
```

### Current SettingsRepository trait (for reference, DO NOT modify):
```rust
#[async_trait]
pub trait SettingsRepository: Send + Sync {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError>;
    async fn set(&self, key: &str, value: &str) -> Result<(), DbError>;
    async fn get_all(&self) -> Result<HashMap<String, String>, DbError>;
}
```

### Existing SQL queries (for reference, to understand the data access pattern):
- `SELECT value FROM settings WHERE key = ?` (get)
- `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')` (set/upsert)
- `SELECT key, value FROM settings` (get_all)

## Global Constraints

- Language: zh-CN (code comments in English)
- sea-orm 2.0 (already in Cargo.toml from Task 2)
- Primary key is `key: String` (TEXT), NOT `id: i64` — this corrects the plan's entity definition
- `updated_at` is TEXT (SQLite datetime), mapped as `String` in Rust
- Do NOT modify any repository trait or implementation — this task only creates the entity definition
- Do NOT modify any migration files
- Follow sea-orm 2.0 conventions for entity definitions

## TDD Note

This is a structural task (entity definition only). The entity has no behavior to test until Task 5 (SettingsRepository implementation). TDD evidence for this task:
- RED: `cargo build` fails because `setting.rs` doesn't exist and `mod.rs` doesn't declare it
- GREEN: After creating the entity, `cargo build` passes

## Self-Check

After completing all steps, verify:
1. `crates/core/src/db/entity/setting.rs` exists with correct entity definition
2. `crates/core/src/db/entity/mod.rs` has `pub mod setting;`
3. `cargo build -p repoharbor-core` passes
4. Commit message: `feat: add settings entity for sea-orm`
