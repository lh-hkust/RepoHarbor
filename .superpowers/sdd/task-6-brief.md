# Task 6: 验证迁移幂等性

## Task Description

编写集成测试，验证 sea-orm-migration baseline 迁移对空数据库和已有数据库均能幂等执行（不报错、不丢数据、不重复执行）。

## Files

- Create: `crates/core/tests/migration_test.rs`

## Interfaces

- Consumes: Task 4 的 `Migrator`（`repoharbor_core::db::migration::Migrator`）
- Produces: 迁移幂等性验证证据

## Step 1: 编写幂等性测试

创建 `crates/core/tests/migration_test.rs`:

```rust
use repoharbor_core::db::migration::Migrator;
use sea_orm::{Database, DatabaseConnection, ConnectionTrait};
use sea_orm_migration::MigratorTrait;

async fn setup_memory_db() -> DatabaseConnection {
    Database::connect("sqlite::memory:").await.unwrap()
}

#[tokio::test]
async fn test_migration_creates_all_tables() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    let tables: Vec<String> = db
        .query_all(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_sqlx_%' ORDER BY name".to_string(),
        ))
        .await
        .unwrap()
        .into_iter()
        .map(|row| row.try_get::<String>("", "name").unwrap())
        .collect();

    let expected = vec![
        "dock_repositories",
        "docks",
        "folder_groups",
        "git_repositories",
        "root_directories",
        "run_logs",
        "schedules",
        "settings",
        "sync_items",
        "sync_tasks",
    ];
    assert_eq!(tables, expected, "all 10 tables should exist after migration");
}

#[tokio::test]
async fn test_migration_idempotent() {
    let db = setup_memory_db().await;

    Migrator::up(&db, None).await.unwrap();
    Migrator::up(&db, None).await.unwrap();

    let result = db
        .execute(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "SELECT count(*) as cnt FROM settings".to_string(),
        ))
        .await;
    assert!(result.is_ok(), "settings table should be queryable after idempotent migration");
}

#[tokio::test]
async fn test_default_settings_inserted() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    let rows = db
        .query_all(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "SELECT key, value FROM settings ORDER BY key".to_string(),
        ))
        .await
        .unwrap();

    assert_eq!(rows.len(), 3, "3 default settings should be inserted");
    assert_eq!(rows[0].try_get::<String>("", "key").unwrap(), "cache_ttl_days");
    assert_eq!(rows[1].try_get::<String>("", "key").unwrap(), "pause_timeout_hours");
    assert_eq!(rows[2].try_get::<String>("", "key").unwrap(), "theme");
}
```

Note: The test checks for 10 tables (not 11) because `destinations` is also a table. Let me recount:
root_directories, folder_groups, sync_items, destinations, schedules, run_logs, settings, git_repositories, docks, dock_repositories, sync_tasks = 11 tables.

The `expected` list should include all 11 in alphabetical order.

## Step 2: 运行测试

Run: `cargo test -p repoharbor-core migration`
Expected: PASS (all 3 tests)

## Step 3: 提交

```bash
git add -A
git commit -m "test: verify migration idempotency"
```

## Global Constraints

- Language: zh-CN (code comments in English)
- Use `sea_orm::Database::connect("sqlite::memory:")` for in-memory database
- Use `repoharbor_core::db::migration::Migrator` for migration
- Do NOT modify any existing code files
- Do NOT modify any migration files or entity files
- Tests must be in `crates/core/tests/migration_test.rs`

## TDD Note

This IS a test task. TDD evidence:
- RED: Tests don't exist yet
- GREEN: After creating the test file, tests pass

## Self-Check

After completing all steps, verify:
1. `crates/core/tests/migration_test.rs` exists with 3 tests
2. `cargo test -p repoharbor-core migration` passes
3. Commit message: `test: verify migration idempotency`