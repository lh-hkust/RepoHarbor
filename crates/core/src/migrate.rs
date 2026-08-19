use sqlx::sqlite::SqlitePool;
use sqlx::Row;
use tracing;

async fn get_applied_migration_versions(pool: &SqlitePool) -> Vec<i64> {
    let result = sqlx::query("SELECT version FROM _sqlx_migrations ORDER BY version")
        .fetch_all(pool)
        .await;
    match result {
        Ok(rows) => rows.iter().map(|r| r.get::<i64, _>("version")).collect(),
        Err(_) => vec![],
    }
}

async fn delete_migration_record(pool: &SqlitePool, version: i64) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM _sqlx_migrations WHERE version = ?")
        .bind(version)
        .execute(pool)
        .await?;
    tracing::warn!(version, "deleted stale migration record");
    Ok(())
}

async fn ensure_column_exists(pool: &SqlitePool, table: &str, column: &str) -> bool {
    let result = sqlx::query(&format!("PRAGMA table_info({})", table))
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

struct DataMigration {
    version: i64,
    name: &'static str,
    run: fn(&SqlitePool) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), sqlx::Error>> + Send + '_>>,
}

const DATA_MIGRATIONS: &[DataMigration] = &[
    DataMigration {
        version: 2,
        name: "add_release_filter",
        run: |pool| Box::pin(run_data_migration_v2(pool)),
    },
];

pub async fn run_migrations(pool: &SqlitePool) -> Result<(), crate::error::DbError> {
    let migrator = sqlx::migrate!("./migrations");

    match migrator.run(pool).await {
        Ok(()) => {
            tracing::info!("schema migrations applied successfully");
        }
        Err(sqlx::migrate::MigrateError::VersionMismatch(id)) => {
            tracing::warn!(version = id, "migration version mismatch, deleting stale record and retrying");
            delete_migration_record(pool, id as i64).await?;
            match migrator.run(pool).await {
                Ok(()) => tracing::info!("schema migrations applied after repair"),
                Err(e) => {
                    tracing::error!(error = %e, "migration still failed after repair, falling back to data migration");
                    run_data_migrations_fallback(pool).await?;
                }
            }
        }
        Err(e) => {
            tracing::error!(error = %e, "schema migration failed, falling back to data migration");
            run_data_migrations_fallback(pool).await?;
        }
    }

    Ok(())
}

async fn run_data_migrations_fallback(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let applied_versions = get_applied_migration_versions(pool).await;
    let current_version = applied_versions.iter().copied().max().unwrap_or(0);

    for dm in DATA_MIGRATIONS {
        if dm.version > current_version {
            tracing::info!(version = dm.version, name = dm.name, "running data migration");
            (dm.run)(pool).await?;
            tracing::info!(version = dm.version, "data migration completed");
        }
    }
    Ok(())
}