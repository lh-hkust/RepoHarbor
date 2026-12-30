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
        "collections",
        "dock_repositories",
        "docks",
        "destinations",
        "folder_groups",
        "git_repositories",
        "notifications",
        "platform_account_lists",
        "platform_account_repos",
        "platform_accounts",
        "platform_tokens",
        "repo_collections",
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
        "all 21 tables should exist after migration"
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

// Platform accounts: three tables added by m20261223_platform_accounts.

/// One column as `PRAGMA table_info` reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ColumnInfo {
    name: String,
    sql_type: String,
    not_null: i64,
    default: Option<String>,
    /// Position in the primary key, counted from 1; 0 outside the key.
    primary_key: i64,
}

async fn table_columns(db: &DatabaseConnection, table: &str) -> Vec<ColumnInfo> {
    db.query_all_raw(sea_orm::Statement::from_string(
        sea_orm::DatabaseBackend::Sqlite,
        format!("PRAGMA table_info({table})"),
    ))
    .await
    .unwrap()
    .into_iter()
    .map(|row| ColumnInfo {
        name: row.try_get::<String>("", "name").unwrap(),
        sql_type: row.try_get::<String>("", "type").unwrap(),
        not_null: row.try_get::<i64>("", "notnull").unwrap(),
        default: row.try_get::<Option<String>>("", "dflt_value").unwrap(),
        primary_key: row.try_get::<i64>("", "pk").unwrap(),
    })
    .collect()
}

/// Whether `table` has a column named `column`.
async fn has_column(db: &DatabaseConnection, table: &str, column: &str) -> bool {
    table_columns(db, table)
        .await
        .iter()
        .any(|info| info.name == column)
}

fn column(
    name: &str,
    sql_type: &str,
    not_null: bool,
    default: Option<&str>,
    primary_key: i64,
) -> ColumnInfo {
    ColumnInfo {
        name: name.to_string(),
        sql_type: sql_type.to_string(),
        not_null: i64::from(not_null),
        default: default.map(str::to_string),
        primary_key,
    }
}

fn text(name: &str, primary_key: i64) -> ColumnInfo {
    column(name, "TEXT", true, None, primary_key)
}

fn nullable_text(name: &str) -> ColumnInfo {
    column(name, "TEXT", false, None, 0)
}

/// A boolean stored as 0 or 1.
fn flag(name: &str) -> ColumnInfo {
    column(name, "INTEGER", true, Some("0"), 0)
}

/// Names of the columns of index `index`, in the index's order.
async fn index_columns(db: &DatabaseConnection, index: &str) -> Vec<String> {
    db.query_all_raw(sea_orm::Statement::from_string(
        sea_orm::DatabaseBackend::Sqlite,
        format!("PRAGMA index_info({index})"),
    ))
    .await
    .unwrap()
    .into_iter()
    .map(|row| row.try_get::<String>("", "name").unwrap())
    .collect()
}

const ACCOUNT_IDENTITY_INDEX: &str = "idx_platform_accounts_platform_remote_id";
const ACCOUNT_TABLES: [&str; 3] = [
    "platform_accounts",
    "platform_account_lists",
    "platform_account_repos",
];

#[tokio::test]
async fn test_platform_account_tables_follow_the_contract() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    // SQLite reports sea-query's `big_integer` as INTEGER, its 64-bit type.
    // `account_type` was appended by its own migration, so it sits at the
    // end of the table, whatever position it holds in the entity.
    assert_eq!(
        table_columns(&db, "platform_accounts").await,
        vec![
            text("id", 1),
            text("platform", 0),
            column("remote_id", "INTEGER", true, None, 0),
            text("login", 0),
            nullable_text("display_name"),
            nullable_text("avatar_url"),
            nullable_text("profile_url"),
            text("token", 0),
            text("created_at", 0),
            text("updated_at", 0),
            nullable_text("last_verified_at"),
            column("account_type", "TEXT", true, Some("'user'"), 0),
            nullable_text("oauth_expires_at"),
            nullable_text("oauth_refresh_token"),
        ]
    );

    assert_eq!(
        table_columns(&db, "platform_account_lists").await,
        vec![
            text("account_id", 1),
            text("list_kind", 2),
            text("synced_at", 0),
            column("item_count", "INTEGER", true, None, 0),
            flag("truncated"),
        ],
        "the composite key is (account_id, list_kind) in this order"
    );

    assert_eq!(
        table_columns(&db, "platform_account_repos").await,
        vec![
            text("account_id", 1),
            text("list_kind", 2),
            column("remote_id", "INTEGER", true, None, 3),
            text("owner", 0),
            text("repo", 0),
            text("full_name", 0),
            text("html_url", 0),
            nullable_text("description"),
            flag("is_private"),
            flag("is_archived"),
            flag("is_fork"),
            nullable_text("default_branch"),
            nullable_text("listed_at"),
        ],
        "the composite key is (account_id, list_kind, remote_id) in this order"
    );
    // A composite primary key is backed by SQLite's own automatic index;
    // the contract adds no index beyond it.
    for table in ["platform_account_repos", "platform_account_lists"] {
        let indexes = index_list(&db, table).await;
        assert!(
            indexes
                .iter()
                .all(|(name, _)| name.starts_with("sqlite_autoindex_")),
            "{table} carries no index but its primary key, got {indexes:?}"
        );
    }
}

#[tokio::test]
async fn test_platform_accounts_have_one_unique_identity_index() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    let indexes = index_list(&db, "platform_accounts").await;
    assert!(
        indexes.contains(&(ACCOUNT_IDENTITY_INDEX.to_string(), 1)),
        "the unique index must exist, got {indexes:?}"
    );
    assert_eq!(
        index_columns(&db, ACCOUNT_IDENTITY_INDEX).await,
        vec!["platform", "remote_id"],
        "the index columns must follow the contract order"
    );

    // Re-applying must be a no-op: once through the migrator (which skips
    // the recorded migration) and once by running the migration itself
    // (which relies on `if_not_exists`).
    Migrator::up(&db, None).await.unwrap();
    let manager = sea_orm_migration::SchemaManager::new(&db);
    repoharbor_core::db::migration::M20261223PlatformAccounts
        .up(&manager)
        .await
        .unwrap();
    assert_eq!(
        index_list(&db, "platform_accounts").await,
        indexes,
        "re-running the migration must not create a second index"
    );

    // The index is what makes the same identity one account.
    db.execute_unprepared(
        "INSERT INTO platform_accounts (id, platform, remote_id, login, token, created_at, updated_at) VALUES ('a', 'github', 1, 'octocat', 't', '2026-12-23 00:00:00', '2026-12-23 00:00:00')",
    )
    .await
    .unwrap();
    let duplicate = db
        .execute_unprepared(
            "INSERT INTO platform_accounts (id, platform, remote_id, login, token, created_at, updated_at) VALUES ('b', 'github', 1, 'renamed', 't', '2026-12-23 00:00:00', '2026-12-23 00:00:00')",
        )
        .await;
    assert!(duplicate.is_err(), "(platform, remote_id) is unique");
    db.execute_unprepared(
        "INSERT INTO platform_accounts (id, platform, remote_id, login, token, created_at, updated_at) VALUES ('c', 'gitlab', 1, 'octocat', 't', '2026-12-23 00:00:00', '2026-12-23 00:00:00')",
    )
    .await
    .unwrap();
}

#[tokio::test]
async fn test_platform_accounts_migration_down_drops_tables_and_up_restores_them() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    db.execute_unprepared(
        "INSERT INTO platform_accounts (id, platform, remote_id, login, token, created_at, updated_at) VALUES ('account-1', 'github', 1, 'octocat', 't', '2026-12-23 00:00:00', '2026-12-23 00:00:00')",
    )
    .await
    .unwrap();
    db.execute_unprepared(
        "INSERT INTO platform_account_lists (account_id, list_kind, synced_at, item_count) VALUES ('account-1', 'starred', '2026-12-23 00:00:00', 1)",
    )
    .await
    .unwrap();
    db.execute_unprepared(
        "INSERT INTO platform_account_repos (account_id, list_kind, remote_id, owner, repo, full_name, html_url) VALUES ('account-1', 'starred', 10, 'octocat', 'hello', 'octocat/hello', 'https://github.com/octocat/hello')",
    )
    .await
    .unwrap();
    // Rows of tables the migration does not own must survive both directions.
    db.execute_unprepared(
        "INSERT INTO platform_tokens (platform, token, updated_at) VALUES ('github', 'platform-token', '2026-12-23 00:00:00')",
    )
    .await
    .unwrap();

    let manager = sea_orm_migration::SchemaManager::new(&db);
    repoharbor_core::db::migration::M20261223PlatformAccounts
        .down(&manager)
        .await
        .unwrap();
    for table in ACCOUNT_TABLES {
        assert!(!table_exists(&db, table).await, "down must drop {table}");
    }
    assert_eq!(
        count_rows(&db, "platform_tokens").await,
        1,
        "rows of other tables must survive down"
    );
    assert_eq!(count_rows(&db, "settings").await, 6);

    repoharbor_core::db::migration::M20261223PlatformAccounts
        .up(&manager)
        .await
        .unwrap();
    for table in ACCOUNT_TABLES {
        assert!(table_exists(&db, table).await, "up must restore {table}");
        assert_eq!(
            count_rows(&db, table).await,
            0,
            "{table} starts empty again"
        );
    }
    assert_eq!(count_rows(&db, "platform_tokens").await, 1);
    assert!(!index_list(&db, "platform_accounts").await.is_empty());
}

#[tokio::test]
async fn test_account_type_migration_down_drops_the_column_and_up_restores_it() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    db.execute_unprepared(
        "INSERT INTO platform_accounts (id, platform, remote_id, login, account_type, token, created_at, updated_at) VALUES ('account-1', 'github', 1, 'octocat', 'organization', 't', '2026-12-24 00:00:00', '2026-12-24 00:00:00')",
    )
    .await
    .unwrap();

    let manager = sea_orm_migration::SchemaManager::new(&db);
    repoharbor_core::db::migration::M20261224AccountType
        .down(&manager)
        .await
        .unwrap();
    assert!(
        !has_column(&db, "platform_accounts", "account_type").await,
        "down must drop the column"
    );
    // The row survives the column's removal, like every other column of it.
    assert_eq!(
        count_rows(&db, "platform_accounts").await,
        1,
        "the row must survive the column's removal"
    );

    repoharbor_core::db::migration::M20261224AccountType
        .up(&manager)
        .await
        .unwrap();
    assert!(
        has_column(&db, "platform_accounts", "account_type").await,
        "up must restore the column"
    );
    // The restored column comes back with its default: the value the down
    // step dropped does not return with the column.
    let restored = table_columns(&db, "platform_accounts")
        .await
        .into_iter()
        .find(|column| column.name == "account_type")
        .expect("the restored column");
    assert_eq!(restored.sql_type, "TEXT");
    assert_eq!(restored.not_null, 1);
    assert_eq!(restored.default, Some("'user'".to_string()));
    assert_eq!(
        count_rows(&db, "platform_accounts").await,
        1,
        "the row must survive the round trip"
    );
}

#[tokio::test]
async fn test_platform_accounts_migration_leaves_existing_rows_untouched() {
    let db = setup_memory_db().await;
    // Apply everything except the new tables: the first 22 migrations end
    // at m20261216_repo_storage_snapshots.
    Migrator::up(&db, Some(22)).await.unwrap();
    for table in ACCOUNT_TABLES {
        assert!(!table_exists(&db, table).await);
    }
    db.execute_unprepared(
        "INSERT INTO platform_tokens (platform, token, updated_at) VALUES ('github', 'platform-token', '2026-12-23 00:00:00')",
    )
    .await
    .unwrap();
    db.execute_unprepared(
        "INSERT INTO git_repositories (id, url, owner, repo) VALUES ('repo-1', 'https://github.com/owner/repo', 'owner', 'repo')",
    )
    .await
    .unwrap();
    let settings_before = count_rows(&db, "settings").await;

    Migrator::up(&db, None).await.unwrap();

    for table in ACCOUNT_TABLES {
        assert!(table_exists(&db, table).await);
        assert_eq!(count_rows(&db, table).await, 0, "{table} starts empty");
    }
    assert_eq!(count_rows(&db, "platform_tokens").await, 1);
    assert_eq!(count_rows(&db, "git_repositories").await, 1);
    assert_eq!(count_rows(&db, "settings").await, settings_before);
}

#[tokio::test]
async fn test_oauth_refresh_migration_adds_and_removes_columns() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    // Both columns are nullable and start absent before the migration — but
    // the migrator already applied it, so verify presence and nullability.
    assert!(
        has_column(&db, "platform_accounts", "oauth_expires_at").await,
        "up must add oauth_expires_at"
    );
    assert!(
        has_column(&db, "platform_accounts", "oauth_refresh_token").await,
        "up must add oauth_refresh_token"
    );
    for col in ["oauth_expires_at", "oauth_refresh_token"] {
        let info = table_columns(&db, "platform_accounts")
            .await
            .into_iter()
            .find(|c| c.name == col)
            .expect("the column");
        assert_eq!(info.sql_type, "TEXT");
        assert_eq!(info.not_null, 0, "{col} is nullable");
    }

    // A row with the new columns set survives a down-up round trip.
    db.execute_unprepared(
        "INSERT INTO platform_accounts (id, platform, remote_id, login, account_type, token, created_at, updated_at, oauth_expires_at, oauth_refresh_token) \
         VALUES ('acct-refresh', 'github', 42, 'octocat', 'user', 't', '2026-12-25 00:00:00', '2026-12-25 00:00:00', '2026-12-25 08:00:00', 'ghr_refresh')",
    )
    .await
    .unwrap();

    let manager = sea_orm_migration::SchemaManager::new(&db);
    repoharbor_core::db::migration::M20261225OauthRefresh
        .down(&manager)
        .await
        .unwrap();
    assert!(
        !has_column(&db, "platform_accounts", "oauth_expires_at").await,
        "down must drop oauth_expires_at"
    );
    assert!(
        !has_column(&db, "platform_accounts", "oauth_refresh_token").await,
        "down must drop oauth_refresh_token"
    );
    // The row survives — the columns were nullable.
    assert_eq!(
        count_rows(&db, "platform_accounts").await,
        1,
        "the row must survive the columns' removal"
    );

    repoharbor_core::db::migration::M20261225OauthRefresh
        .up(&manager)
        .await
        .unwrap();
    assert!(
        has_column(&db, "platform_accounts", "oauth_expires_at").await,
        "up must restore oauth_expires_at"
    );
    assert!(
        has_column(&db, "platform_accounts", "oauth_refresh_token").await,
        "up must restore oauth_refresh_token"
    );
    // The restored columns come back as NULL — the values the down step
    // dropped do not return with them.
    assert_eq!(
        count_rows(&db, "platform_accounts").await,
        1,
        "the row must survive the round trip"
    );
}

// Collections: two tables added by m20261230_collections.

const COLLECTIONS_PARENT_INDEX: &str = "idx_collections_parent";
const REPO_COLLECTIONS_COLLECTION_INDEX: &str = "idx_repo_collections_collection";
const COLLECTION_TABLES: [&str; 2] = ["collections", "repo_collections"];

#[tokio::test]
async fn test_collections_tables_follow_the_contract() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    assert_eq!(
        table_columns(&db, "collections").await,
        vec![
            text("id", 1),
            nullable_text("parent_id"),
            text("name", 0),
            column("position", "INTEGER", true, Some("0"), 0),
            text("created_at", 0),
            text("updated_at", 0),
        ],
        "collections columns, types, NOT NULL flags and defaults must follow the design"
    );

    assert_eq!(
        table_columns(&db, "repo_collections").await,
        vec![
            text("repo_id", 1),
            text("collection_id", 2),
            text("added_at", 0),
        ],
        "repo_collections composite key is (repo_id, collection_id) in this order"
    );

    let collections_indexes = index_list(&db, "collections").await;
    assert!(
        collections_indexes.contains(&(COLLECTIONS_PARENT_INDEX.to_string(), 0)),
        "the parent index must exist, got {collections_indexes:?}"
    );
    assert_eq!(
        index_columns(&db, COLLECTIONS_PARENT_INDEX).await,
        vec!["parent_id"],
        "the parent index columns must follow the contract order"
    );

    let membership_indexes = index_list(&db, "repo_collections").await;
    assert!(
        membership_indexes.contains(&(REPO_COLLECTIONS_COLLECTION_INDEX.to_string(), 0)),
        "the collection index must exist, got {membership_indexes:?}"
    );
    assert_eq!(
        index_columns(&db, REPO_COLLECTIONS_COLLECTION_INDEX).await,
        vec!["collection_id"],
        "the collection index columns must follow the contract order"
    );
    // Each table carries exactly one index of its own beyond the
    // composite-key automatic index.
    for (table, indexes) in [
        ("collections", &collections_indexes),
        ("repo_collections", &membership_indexes),
    ] {
        let own: Vec<_> = indexes
            .iter()
            .filter(|(name, _)| !name.starts_with("sqlite_autoindex_"))
            .collect();
        assert_eq!(own.len(), 1, "{table} carries one index of its own");
    }
}

#[tokio::test]
async fn test_repo_collections_composite_key_rejects_duplicate_membership() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    db.execute_unprepared(
        "INSERT INTO repo_collections (repo_id, collection_id, added_at) VALUES ('repo-1', 'c1', '2026-12-30 00:00:00')",
    )
    .await
    .unwrap();
    let duplicate = db
        .execute_unprepared(
            "INSERT INTO repo_collections (repo_id, collection_id, added_at) VALUES ('repo-1', 'c1', '2026-12-30 01:00:00')",
        )
        .await;
    assert!(
        duplicate.is_err(),
        "(repo_id, collection_id) is the primary key and rejects duplicates"
    );
    // The same repository may join any number of collections (N:N).
    db.execute_unprepared(
        "INSERT INTO repo_collections (repo_id, collection_id, added_at) VALUES ('repo-1', 'c2', '2026-12-30 01:00:00')",
    )
    .await
    .unwrap();
}

#[tokio::test]
async fn test_collections_migration_is_idempotent() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    let collections_indexes = index_list(&db, "collections").await;
    let membership_indexes = index_list(&db, "repo_collections").await;

    // Re-applying must be a no-op: once through the migrator (which
    // skips the recorded migration) and once by running the migration
    // itself (which relies on `if_not_exists`).
    Migrator::up(&db, None).await.unwrap();
    let manager = sea_orm_migration::SchemaManager::new(&db);
    repoharbor_core::db::migration::M20261230Collections
        .up(&manager)
        .await
        .unwrap();
    assert_eq!(
        index_list(&db, "collections").await,
        collections_indexes,
        "re-running the migration must not create a second index"
    );
    assert_eq!(
        index_list(&db, "repo_collections").await,
        membership_indexes,
        "re-running the migration must not create a second index"
    );
    assert_eq!(count_rows(&db, "collections").await, 0);
    assert_eq!(count_rows(&db, "repo_collections").await, 0);
}

#[tokio::test]
async fn test_collections_migration_down_drops_tables_and_up_restores_them() {
    let db = setup_memory_db().await;
    Migrator::up(&db, None).await.unwrap();

    db.execute_unprepared(
        "INSERT INTO collections (id, parent_id, name, position, created_at, updated_at) VALUES ('c1', NULL, 'firmware', 0, '2026-12-30 00:00:00', '2026-12-30 00:00:00')",
    )
    .await
    .unwrap();
    db.execute_unprepared(
        "INSERT INTO repo_collections (repo_id, collection_id, added_at) VALUES ('repo-1', 'c1', '2026-12-30 00:00:00')",
    )
    .await
    .unwrap();
    // Rows of tables the migration does not own must survive both
    // directions.
    db.execute_unprepared(
        "INSERT INTO platform_tokens (platform, token, updated_at) VALUES ('github', 'platform-token', '2026-12-30 00:00:00')",
    )
    .await
    .unwrap();

    let manager = sea_orm_migration::SchemaManager::new(&db);
    repoharbor_core::db::migration::M20261230Collections
        .down(&manager)
        .await
        .unwrap();
    for table in COLLECTION_TABLES {
        assert!(!table_exists(&db, table).await, "down must drop {table}");
    }
    assert_eq!(
        count_rows(&db, "platform_tokens").await,
        1,
        "rows of other tables must survive down"
    );
    assert_eq!(count_rows(&db, "settings").await, 6);

    repoharbor_core::db::migration::M20261230Collections
        .up(&manager)
        .await
        .unwrap();
    for table in COLLECTION_TABLES {
        assert!(table_exists(&db, table).await, "up must restore {table}");
        assert_eq!(
            count_rows(&db, table).await,
            0,
            "{table} starts empty again"
        );
    }
    assert_eq!(count_rows(&db, "platform_tokens").await, 1);
    assert!(!index_list(&db, "collections").await.is_empty());
}

#[tokio::test]
async fn test_collections_migration_leaves_existing_rows_untouched() {
    let db = setup_memory_db().await;
    // Apply everything except the new tables: the first 25 migrations
    // end at m20261225_oauth_refresh.
    Migrator::up(&db, Some(25)).await.unwrap();
    for table in COLLECTION_TABLES {
        assert!(!table_exists(&db, table).await);
    }
    db.execute_unprepared(
        "INSERT INTO git_repositories (id, url, owner, repo) VALUES ('repo-1', 'https://github.com/owner/repo', 'owner', 'repo')",
    )
    .await
    .unwrap();
    let settings_before = count_rows(&db, "settings").await;

    Migrator::up(&db, None).await.unwrap();

    for table in COLLECTION_TABLES {
        assert!(table_exists(&db, table).await);
        assert_eq!(count_rows(&db, table).await, 0, "{table} starts empty");
    }
    assert_eq!(count_rows(&db, "git_repositories").await, 1);
    assert_eq!(count_rows(&db, "settings").await, settings_before);
}
