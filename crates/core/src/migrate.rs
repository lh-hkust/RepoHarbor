use sqlx::sqlite::SqlitePool;
use sqlx::Row;
use tracing;

async fn ensure_column_exists(pool: &SqlitePool, table: &str, column: &str) -> bool {
    let result = sqlx::query("SELECT name FROM pragma_table_info(?)")
        .bind(table)
        .fetch_all(pool)
        .await;
    match result {
        Ok(rows) => rows.iter().any(|r| {
            let name: String = r.get("name");
            name == column
        }),
        Err(_) => false,
    }
}

async fn run_data_migration_v2(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    if !ensure_column_exists(pool, "sync_items", "release_filter").await {
        tracing::info!("release_filter column missing, applying ALTER TABLE");
        sqlx::query("ALTER TABLE sync_items ADD COLUMN release_filter TEXT")
            .execute(pool)
            .await?;
    } else {
        tracing::info!("release_filter column already exists, skipping ALTER TABLE");
    }
    Ok(())
}

async fn run_data_migration_v3(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    // Create new domain tables if they don't exist (fallback when sqlx::migrate! fails)
    let table_defs: [(&str, &str); 4] = [
        (
            "git_repositories",
            r#"CREATE TABLE IF NOT EXISTS git_repositories (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    protocol TEXT NOT NULL DEFAULT 'https',
    platform TEXT NOT NULL DEFAULT 'github',
    owner TEXT NOT NULL,
    repo TEXT NOT NULL,
    repo_created_at TEXT,
    repo_updated_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)"#,
        ),
        (
            "docks",
            r#"CREATE TABLE IF NOT EXISTS docks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root_path TEXT NOT NULL,
    naming_strategy TEXT NOT NULL DEFAULT '{owner}/{repo}',
    default_proxy TEXT,
    default_sync_frequency TEXT,
    scheduler_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(root_path)
)"#,
        ),
        (
            "dock_repositories",
            r#"CREATE TABLE IF NOT EXISTS dock_repositories (
    dock_id TEXT NOT NULL REFERENCES docks(id) ON DELETE CASCADE,
    repo_id TEXT NOT NULL REFERENCES git_repositories(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (dock_id, repo_id)
)"#,
        ),
        (
            "sync_tasks",
            r#"CREATE TABLE IF NOT EXISTS sync_tasks (
    id TEXT PRIMARY KEY,
    sync_item_id TEXT NOT NULL,
    dock_id TEXT,
    status TEXT NOT NULL,
    "commit" TEXT,
    files_added INTEGER NOT NULL DEFAULT 0,
    files_modified INTEGER NOT NULL DEFAULT 0,
    files_deleted INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)"#,
        ),
    ];
    for (table, ddl) in &table_defs {
        let exists: Option<i64> =
            sqlx::query_scalar("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?")
                .bind(table)
                .fetch_one(pool)
                .await?;
        if exists.unwrap_or(0) == 0 {
            tracing::info!(table, "creating missing domain table");
            sqlx::query(*ddl).execute(pool).await?;
        }
    }
    // Ensure dock_id/repo_id columns exist on sync_items
    if !ensure_column_exists(pool, "sync_items", "dock_id").await {
        tracing::info!("adding dock_id column to sync_items");
        sqlx::query("ALTER TABLE sync_items ADD COLUMN dock_id TEXT")
            .execute(pool)
            .await?;
    }
    if !ensure_column_exists(pool, "sync_items", "repo_id").await {
        tracing::info!("adding repo_id column to sync_items");
        sqlx::query("ALTER TABLE sync_items ADD COLUMN repo_id TEXT")
            .execute(pool)
            .await?;
    }
    if !ensure_column_exists(pool, "sync_items", "local_path_override").await {
        tracing::info!("adding local_path_override column to sync_items");
        sqlx::query("ALTER TABLE sync_items ADD COLUMN local_path_override TEXT")
            .execute(pool)
            .await?;
    }
    if !ensure_column_exists(pool, "sync_items", "sync_frequency").await {
        tracing::info!("adding sync_frequency column to sync_items");
        sqlx::query("ALTER TABLE sync_items ADD COLUMN sync_frequency TEXT")
            .execute(pool)
            .await?;
    }
    if !ensure_column_exists(pool, "sync_items", "updated_at").await {
        tracing::info!("adding updated_at column to sync_items");
        sqlx::query("ALTER TABLE sync_items ADD COLUMN updated_at TEXT")
            .execute(pool)
            .await?;
        sqlx::query(
            "UPDATE sync_items SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL",
        )
        .execute(pool)
        .await?;
    }
    Ok(())
}

async fn run_data_migration_v5(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    if !ensure_column_exists(pool, "sync_items", "current_state").await {
        tracing::info!("adding current_state column to sync_items");
        sqlx::query("ALTER TABLE sync_items ADD COLUMN current_state TEXT NOT NULL DEFAULT 'idle'")
            .execute(pool)
            .await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "source").await {
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'")
            .execute(pool)
            .await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "cancel_requested").await {
        sqlx::query(
            "ALTER TABLE sync_tasks ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0",
        )
        .execute(pool)
        .await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "progress_phase").await {
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN progress_phase TEXT")
            .execute(pool)
            .await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "progress_current").await {
        sqlx::query(
            "ALTER TABLE sync_tasks ADD COLUMN progress_current INTEGER NOT NULL DEFAULT 0",
        )
        .execute(pool)
        .await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "progress_total").await {
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN progress_total INTEGER NOT NULL DEFAULT 0")
            .execute(pool)
            .await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "error_category").await {
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN error_category TEXT")
            .execute(pool)
            .await?;
    }
    sqlx::query(
        "CREATE INDEX IF NOT EXISTS idx_sync_tasks_started_at ON sync_tasks(started_at DESC)",
    )
    .execute(pool)
    .await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS idx_sync_tasks_dock_id ON sync_tasks(dock_id)")
        .execute(pool)
        .await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS idx_sync_tasks_status ON sync_tasks(status)")
        .execute(pool)
        .await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS idx_sync_tasks_source ON sync_tasks(source)")
        .execute(pool)
        .await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS idx_sync_tasks_cancel_requested ON sync_tasks(cancel_requested)")
        .execute(pool).await?;
    Ok(())
}

async fn run_data_migration_v6(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    if !ensure_column_exists(pool, "sync_tasks", "dock_snapshot").await {
        tracing::info!("adding dock_snapshot column to sync_tasks");
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN dock_snapshot TEXT")
            .execute(pool)
            .await?;
    }
    Ok(())
}

async fn run_data_migration_v7(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    if !ensure_column_exists(pool, "docks", "scheduler_enabled").await {
        tracing::info!("adding scheduler_enabled column to docks");
        sqlx::query("ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER NOT NULL DEFAULT 1")
            .execute(pool)
            .await?;
    }
    Ok(())
}

struct DataMigration {
    version: i64,
    name: &'static str,
    run: fn(
        &SqlitePool,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = Result<(), sqlx::Error>> + Send + '_>,
    >,
}

const DATA_MIGRATIONS: &[DataMigration] = &[
    DataMigration {
        version: 2,
        name: "add_release_filter",
        run: |pool| Box::pin(run_data_migration_v2(pool)),
    },
    DataMigration {
        version: 3,
        name: "domain_redesign",
        run: |pool| Box::pin(run_data_migration_v3(pool)),
    },
    DataMigration {
        version: 5,
        name: "async_task_manager",
        run: |pool| Box::pin(run_data_migration_v5(pool)),
    },
    DataMigration {
        version: 6,
        name: "dock_snapshot",
        run: |pool| Box::pin(run_data_migration_v6(pool)),
    },
    DataMigration {
        version: 7,
        name: "dock_scheduler_toggle",
        run: |pool| Box::pin(run_data_migration_v7(pool)),
    },
];

pub async fn run_migrations(pool: &SqlitePool) -> Result<(), crate::error::DbError> {
    let migrator = sqlx::migrate!("./migrations");

    match migrator.run(pool).await {
        Ok(()) => {
            tracing::info!("schema migrations applied successfully");
        }
        Err(sqlx::migrate::MigrateError::VersionMismatch(id)) => {
            tracing::warn!(
                version = id,
                "migration version mismatch, clearing ALL migration records and retrying"
            );
            sqlx::query("DELETE FROM _sqlx_migrations")
                .execute(pool)
                .await?;
            tracing::info!("cleared all migration records, retrying schema migration");
            match migrator.run(pool).await {
                Ok(()) => tracing::info!("schema migrations applied after clearing records"),
                Err(e) => {
                    tracing::error!(error = %e, "migration still failed after clearing records, falling back to data migration only");
                }
            }
        }
        Err(e) => {
            tracing::error!(error = %e, "schema migration failed, falling back to data migration");
        }
    }

    // Always run data migrations — they are idempotent (use ensure_column_exists)
    // and handle column additions that SQL migrations cannot do idempotently
    // (SQLite lacks ALTER TABLE ADD COLUMN IF NOT EXISTS).
    run_data_migrations(pool).await?;

    Ok(())
}

async fn run_data_migrations(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    for dm in DATA_MIGRATIONS {
        tracing::info!(
            version = dm.version,
            name = dm.name,
            "running data migration"
        );
        (dm.run)(pool).await?;
        tracing::info!(version = dm.version, "data migration completed");
    }
    Ok(())
}
