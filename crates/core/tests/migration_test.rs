use repoharbor_core::db::migration::Migrator;
use sea_orm::{ConnectionTrait, Database, DatabaseConnection};
use sea_orm_migration::MigrationTrait;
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
        "repo_storage_snapshots",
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
        "all 16 tables should exist after migration"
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

async fn item_type_of(db: &DatabaseConnection, id: &str) -> String {
    let rows = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            format!("SELECT item_type FROM sync_items WHERE id = '{id}'"),
        ))
        .await
        .unwrap();
    rows[0].try_get("", "item_type").unwrap()
}

#[tokio::test]
async fn test_item_type_repo_rows_migrated_to_source() {
    let db = setup_memory_db().await;
    // Apply everything except the vocabulary migration: the first 19
    // migrations end at m20260924_sync_item_timeout.
    Migrator::up(&db, Some(19)).await.unwrap();

    for (id, item_type) in [("legacy-repo", "repo"), ("legacy-release", "release")] {
        db.execute_unprepared(&format!(
            "INSERT INTO sync_items (id, source_url, repo_url, branch, source_path, item_type, mirror, exclude_patterns, current_state, created_at) VALUES ('{id}', '', '', 'main', '', '{item_type}', 0, '[]', 'idle', '2025-01-01 00:00:00')"
        ))
        .await
        .unwrap();
    }

    Migrator::up(&db, None).await.unwrap();

    assert_eq!(
        item_type_of(&db, "legacy-repo").await,
        "source",
        "legacy 'repo' rows must be rewritten to 'source'"
    );
    assert_eq!(
        item_type_of(&db, "legacy-release").await,
        "release",
        "'release' rows must be left untouched"
    );
}

#[tokio::test]
async fn test_item_type_migration_is_idempotent() {
    let db = setup_memory_db().await;
    Migrator::up(&db, Some(19)).await.unwrap();

    db.execute_unprepared(
        "INSERT INTO sync_items (id, source_url, repo_url, branch, source_path, item_type, mirror, exclude_patterns, current_state, created_at) VALUES ('legacy-repo', '', '', 'main', '', 'repo', 0, '[]', 'idle', '2025-01-01 00:00:00')",
    )
    .await
    .unwrap();

    Migrator::up(&db, None).await.unwrap();
    // Applying the full chain again (or re-running the data UPDATE) must be
    // a stable no-op, not an error or a value flip.
    Migrator::up(&db, None).await.unwrap();
    db.execute_unprepared("UPDATE sync_items SET item_type = 'source' WHERE item_type = 'repo'")
        .await
        .unwrap();

    assert_eq!(item_type_of(&db, "legacy-repo").await, "source");
}

async fn repo_id_of(db: &DatabaseConnection, id: &str) -> Option<String> {
    let rows = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            format!("SELECT repo_id FROM sync_items WHERE id = '{id}'"),
        ))
        .await
        .unwrap();
    rows[0].try_get::<Option<String>>("", "repo_id").unwrap()
}

const BACKFILL_SQL: &str = "UPDATE sync_items SET repo_id = (SELECT id FROM git_repositories WHERE url = sync_items.repo_url) WHERE repo_id IS NULL AND repo_url <> ''";

#[tokio::test]
async fn test_backfill_migration_links_legacy_sync_items() {
    let db = setup_memory_db().await;
    // Apply everything except the backfill migration: the first 20
    // migrations end at m20261209_sync_item_type_source.
    Migrator::up(&db, Some(20)).await.unwrap();

    db.execute_unprepared(
        "INSERT INTO git_repositories (id, url, owner, repo) VALUES ('repo-1', 'https://example.com/legacy.git', 'owner', 'repo')",
    )
    .await
    .unwrap();

    for (id, repo_url) in [
        ("legacy-matched", "https://example.com/legacy.git"),
        ("legacy-unmatched", "https://example.com/other.git"),
        ("legacy-empty-url", ""),
    ] {
        db.execute_unprepared(&format!(
            "INSERT INTO sync_items (id, source_url, repo_url, branch, source_path, item_type, mirror, exclude_patterns, current_state, created_at) VALUES ('{id}', '', '{repo_url}', 'main', '', 'source', 0, '[]', 'idle', '2025-01-01 00:00:00')"
        ))
        .await
        .unwrap();
    }

    Migrator::up(&db, None).await.unwrap();

    assert_eq!(
        repo_id_of(&db, "legacy-matched").await.as_deref(),
        Some("repo-1"),
        "legacy rows whose repo_url matches a repository must be backfilled"
    );
    assert_eq!(
        repo_id_of(&db, "legacy-unmatched").await,
        None,
        "legacy rows without a matching repository must stay NULL"
    );
    assert_eq!(
        repo_id_of(&db, "legacy-empty-url").await,
        None,
        "rows with an empty repo_url must stay NULL"
    );
}

#[tokio::test]
async fn test_backfill_migration_is_idempotent() {
    let db = setup_memory_db().await;
    Migrator::up(&db, Some(20)).await.unwrap();

    db.execute_unprepared(
        "INSERT INTO git_repositories (id, url, owner, repo) VALUES ('repo-1', 'https://example.com/legacy.git', 'owner', 'repo')",
    )
    .await
    .unwrap();
    db.execute_unprepared(
        "INSERT INTO sync_items (id, source_url, repo_url, branch, source_path, item_type, mirror, exclude_patterns, current_state, created_at) VALUES ('legacy-matched', '', 'https://example.com/legacy.git', 'main', '', 'source', 0, '[]', 'idle', '2025-01-01 00:00:00')",
    )
    .await
    .unwrap();

    Migrator::up(&db, None).await.unwrap();
    // Applying the full chain again (or re-running the data UPDATE) must be
    // a stable no-op, not an error or a value flip.
    Migrator::up(&db, None).await.unwrap();
    db.execute_unprepared(BACKFILL_SQL).await.unwrap();

    assert_eq!(
        repo_id_of(&db, "legacy-matched").await.as_deref(),
        Some("repo-1"),
        "the backfill must be idempotent"
    );
}

async fn table_exists(db: &DatabaseConnection, table: &str) -> bool {
    db.query_all_raw(sea_orm::Statement::from_string(
        sea_orm::DatabaseBackend::Sqlite,
        format!("SELECT name FROM sqlite_master WHERE type='table' AND name='{table}'"),
    ))
    .await
    .unwrap()
    .len()
        == 1
}

/// `name` and `unique` flag of every index on `table`, ordered by name.
async fn index_list(db: &DatabaseConnection, table: &str) -> Vec<(String, i64)> {
    let mut indexes: Vec<(String, i64)> = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            format!("PRAGMA index_list({table})"),
        ))
        .await
        .unwrap()
        .into_iter()
        .map(|row| {
            (
                row.try_get::<String>("", "name").unwrap(),
                row.try_get::<i64>("", "unique").unwrap(),
            )
        })
        .collect();
    indexes.sort();
    indexes
}

async fn count_rows(db: &DatabaseConnection, table: &str) -> i64 {
    let rows = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            format!("SELECT COUNT(*) AS cnt FROM {table}"),
        ))
        .await
        .unwrap();
    rows[0].try_get("", "cnt").unwrap()
}

/// Every column of `storage_snapshots`, so an upgrade can be checked for
/// leaving the existing rows untouched.
async fn storage_snapshot_rows(db: &DatabaseConnection) -> Vec<String> {
    db.query_all_raw(sea_orm::Statement::from_string(
        sea_orm::DatabaseBackend::Sqlite,
        "SELECT id, dock_id, snapshot_date, dock_path_size, sync_items_size, source_size, release_size, files_count, sync_items_count, created_at FROM storage_snapshots ORDER BY id".to_string(),
    ))
    .await
    .unwrap()
    .into_iter()
    .map(|row| format!("{row:?}"))
    .collect()
}

#[tokio::test]
async fn test_repo_storage_snapshots_migration_creates_table_and_unique_index() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    assert!(table_exists(&db, "repo_storage_snapshots").await);

    let columns: Vec<(String, String, i64, Option<String>)> = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "PRAGMA table_info(repo_storage_snapshots)".to_string(),
        ))
        .await
        .unwrap()
        .into_iter()
        .map(|row| {
            (
                row.try_get::<String>("", "name").unwrap(),
                row.try_get::<String>("", "type").unwrap(),
                row.try_get::<i64>("", "notnull").unwrap(),
                row.try_get::<Option<String>>("", "dflt_value").unwrap(),
            )
        })
        .collect();
    let column = |name: &str, ty: &str, not_null: bool, default: Option<&str>| {
        (
            name.to_string(),
            ty.to_string(),
            i64::from(not_null),
            default.map(str::to_string),
        )
    };
    // SQLite reports sea-query's `big_integer` as INTEGER, its 64-bit type.
    assert_eq!(
        columns,
        vec![
            column("id", "INTEGER", true, None),
            column("snapshot_date", "TEXT", true, None),
            column("repo_id", "TEXT", true, None),
            column("dock_id", "TEXT", true, None),
            column("storage_size", "INTEGER", true, Some("0")),
            column("source_size", "INTEGER", true, Some("0")),
            column("release_size", "INTEGER", true, Some("0")),
            column("created_at", "TEXT", true, Some("CURRENT_TIMESTAMP")),
        ],
        "columns, types, NOT NULL flags and defaults must follow the design"
    );

    let indexes = index_list(&db, "repo_storage_snapshots").await;
    assert!(
        indexes.contains(&("idx_repo_storage_snapshots_date_repo_dock".to_string(), 1)),
        "the unique index must exist, got {indexes:?}"
    );

    let index_columns: Vec<String> = db
        .query_all_raw(sea_orm::Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "PRAGMA index_info(idx_repo_storage_snapshots_date_repo_dock)".to_string(),
        ))
        .await
        .unwrap()
        .into_iter()
        .map(|row| row.try_get::<String>("", "name").unwrap())
        .collect();
    assert_eq!(
        index_columns,
        vec!["snapshot_date", "repo_id", "dock_id"],
        "the index columns must follow the design order"
    );

    // Re-applying must be a no-op: once through the migrator (which skips
    // the recorded migration) and once by running the migration itself
    // (which relies on `if_not_exists`).
    Migrator::up(&db, None).await.unwrap();
    let manager = sea_orm_migration::SchemaManager::new(&db);
    repoharbor_core::db::migration::M20261216RepoStorageSnapshots
        .up(&manager)
        .await
        .unwrap();
    assert_eq!(
        index_list(&db, "repo_storage_snapshots").await,
        indexes,
        "re-running the migration must not create a second index"
    );
    assert_eq!(count_rows(&db, "repo_storage_snapshots").await, 0);
}

#[tokio::test]
async fn test_repo_storage_snapshots_migration_down_drops_table() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    let manager = sea_orm_migration::SchemaManager::new(&db);
    repoharbor_core::db::migration::M20261216RepoStorageSnapshots
        .down(&manager)
        .await
        .unwrap();
    assert!(
        !table_exists(&db, "repo_storage_snapshots").await,
        "down must drop the table together with its index"
    );

    repoharbor_core::db::migration::M20261216RepoStorageSnapshots
        .up(&manager)
        .await
        .unwrap();
    assert!(table_exists(&db, "repo_storage_snapshots").await);
}

#[tokio::test]
async fn test_repo_storage_snapshots_migration_keeps_existing_storage_snapshots() {
    let db = setup_memory_db().await;
    // Apply everything except the new table: the first 21 migrations end
    // at m20261214_backfill_sync_item_repo_id.
    Migrator::up(&db, Some(21)).await.unwrap();
    assert!(table_exists(&db, "storage_snapshots").await);
    assert!(!table_exists(&db, "repo_storage_snapshots").await);

    db.execute_unprepared(
        "INSERT INTO storage_snapshots (dock_id, snapshot_date, dock_path_size, sync_items_size, source_size, release_size, files_count, sync_items_count) VALUES (NULL, '2026-01-05', 1000, 800, 500, 300, 100, 10)",
    )
    .await
    .unwrap();
    db.execute_unprepared(
        "INSERT INTO storage_snapshots (dock_id, snapshot_date, dock_path_size, sync_items_size, source_size, release_size, files_count, sync_items_count) VALUES ('dock-1', '2026-01-05', 600, 400, 300, 100, 60, 6)",
    )
    .await
    .unwrap();
    db.execute_unprepared(
        "INSERT INTO storage_snapshots (dock_id, snapshot_date, dock_path_size, sync_items_size, source_size, release_size, files_count, sync_items_count) VALUES ('dock-1', '2026-01-06', 700, 500, 300, 200, 70, 7)",
    )
    .await
    .unwrap();
    let before = storage_snapshot_rows(&db).await;
    assert_eq!(before.len(), 3);

    Migrator::up(&db, None).await.unwrap();

    assert!(table_exists(&db, "repo_storage_snapshots").await);
    assert_eq!(
        count_rows(&db, "repo_storage_snapshots").await,
        0,
        "the new table must start empty"
    );
    assert_eq!(
        storage_snapshot_rows(&db).await,
        before,
        "existing storage_snapshots rows must be left untouched"
    );
}
