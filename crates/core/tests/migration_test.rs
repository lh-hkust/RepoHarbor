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
        "root_directories",
        "run_logs",
        "schedules",
        "settings",
        "sync_items",
        "sync_tasks",
    ];
    expected.sort();

    assert_eq!(
        tables, expected,
        "all 11 tables should exist after migration"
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
        count, 3,
        "settings should still have 3 rows after idempotent migration, not duplicated"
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

    assert_eq!(rows.len(), 3, "3 default settings should be inserted");
    assert_eq!(
        rows[0].try_get::<String>("", "key").unwrap(),
        "cache_ttl_days"
    );
    assert_eq!(rows[0].try_get::<String>("", "value").unwrap(), "7");
    assert_eq!(
        rows[1].try_get::<String>("", "key").unwrap(),
        "pause_timeout_hours"
    );
    assert_eq!(rows[1].try_get::<String>("", "value").unwrap(), "24");
    assert_eq!(rows[2].try_get::<String>("", "key").unwrap(), "theme");
    assert_eq!(rows[2].try_get::<String>("", "value").unwrap(), "light");
}
