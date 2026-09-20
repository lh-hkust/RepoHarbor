use repoharbor_core::db::migration::Migrator;
use sea_orm::{ConnectionTrait, Database, DatabaseConnection};
use sea_orm_migration::MigratorTrait;

async fn setup_memory_db() -> DatabaseConnection {
    Database::connect("sqlite::memory:").await.unwrap()
}

#[tokio::test]
async fn test_migration_creates_all_tables() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    let mut tables: Vec<String> = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_sqlx_%' AND name NOT LIKE 'seaql_%' ORDER BY name".to_string(),
        ))
        .await
        .unwrap()
        .into_iter()
        .map(|row| row.try_get::<String>("", "name").unwrap())
        .collect();
    tables.sort();

    let mut expected = vec![
        "dock_repositories",
        "docks",
        "destinations",
        "folder_groups",
        "git_repositories",
        "notifications",
        "platform_tokens",
        "root_directories",
        "run_logs",
        "schedules",
        "settings",
        "storage_snapshots",
        "storage_stats_cache",
        "sync_items",
        "sync_tasks",
    ];
    expected.sort();

    assert_eq!(
        tables, expected,
        "all 15 tables should exist after migration"
    );
}

#[tokio::test]
async fn test_migration_idempotent() {
    let db = setup_memory_db().await;

    Migrator::up(&db, None).await.unwrap();
    Migrator::up(&db, None).await.unwrap();

    let rows = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "SELECT count(*) as cnt FROM settings".to_string(),
        ))
        .await
        .unwrap();
    let count: i64 = rows[0].try_get("", "cnt").unwrap();
    assert_eq!(
        count, 6,
        "settings should still have 6 rows after idempotent migration, not duplicated"
    );
}

#[tokio::test]
async fn test_default_settings_inserted() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    let rows = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "SELECT key, value FROM settings ORDER BY key".to_string(),
        ))
        .await
        .unwrap();

    assert_eq!(rows.len(), 6, "6 default settings should be inserted");
    assert_eq!(
        rows[0].try_get::<String>("", "key").unwrap(),
        "cache_ttl_days"
    );
    assert_eq!(rows[0].try_get::<String>("", "value").unwrap(), "7");
    assert_eq!(rows[1].try_get::<String>("", "key").unwrap(), "log_level");
    assert_eq!(rows[1].try_get::<String>("", "value").unwrap(), "info");
    assert_eq!(
        rows[2].try_get::<String>("", "key").unwrap(),
        "log_rotation_count"
    );
    assert_eq!(rows[2].try_get::<String>("", "value").unwrap(), "5");
    assert_eq!(
        rows[3].try_get::<String>("", "key").unwrap(),
        "log_rotation_size_mb"
    );
    assert_eq!(rows[3].try_get::<String>("", "value").unwrap(), "10");
    assert_eq!(
        rows[4].try_get::<String>("", "key").unwrap(),
        "pause_timeout_hours"
    );
    assert_eq!(rows[4].try_get::<String>("", "value").unwrap(), "24");
    assert_eq!(rows[5].try_get::<String>("", "key").unwrap(), "theme");
    assert_eq!(rows[5].try_get::<String>("", "value").unwrap(), "light");
}

#[tokio::test]
async fn test_migration_adds_dirty_column() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    let rows = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "PRAGMA table_info(sync_items)".to_string(),
        ))
        .await
        .unwrap();

    let column_names: Vec<String> = rows
        .iter()
        .map(|row| row.try_get::<String>("", "name").unwrap())
        .collect();

    assert!(
        column_names.iter().any(|name| name == "dirty"),
        "sync_items table should have a 'dirty' column after migration, got columns: {:?}",
        column_names
    );
}

#[tokio::test]
async fn test_dirty_column_defaults_to_zero() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    db.execute_unprepared(
        "INSERT INTO sync_items (id, source_url, repo_url, branch, source_path, item_type, mirror, exclude_patterns, current_state, created_at) VALUES ('test-1', '', '', 'main', '', 'repo', 0, '[]', 'idle', '2025-01-01 00:00:00')",
    )
    .await
    .unwrap();

    let rows = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "SELECT dirty FROM sync_items WHERE id = 'test-1'".to_string(),
        ))
        .await
        .unwrap();

    assert_eq!(rows.len(), 1);
    let dirty: i64 = rows[0].try_get("", "dirty").unwrap();
    assert_eq!(dirty, 0, "dirty column should default to 0 (false)");
}
