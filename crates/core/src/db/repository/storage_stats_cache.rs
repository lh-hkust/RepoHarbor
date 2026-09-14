use async_trait::async_trait;
use sea_orm::*;

use crate::repository::StorageStatsCacheRepository;
use crate::error::DbError;
use crate::models::StorageStatsCache;

#[derive(FromQueryResult)]
struct StatsCacheRow {
    cache_size: i64,
    program_data_size: i64,
    source_size: i64,
    release_size: i64,
    sync_items_size: i64,
    dock_path_size: i64,
    total_docks: i32,
    total_repos: i32,
    total_sync_items: i64,
    disk_total_bytes: i64,
    disk_used_bytes: i64,
    disk_available_bytes: i64,
    data_dir_path: String,
    cache_dir_path: String,
    collected_at: String,
}

fn row_to_cache(r: StatsCacheRow) -> StorageStatsCache {
    StorageStatsCache {
        cache_size: r.cache_size,
        program_data_size: r.program_data_size,
        source_size: r.source_size,
        release_size: r.release_size,
        sync_items_size: r.sync_items_size,
        dock_path_size: r.dock_path_size,
        total_docks: r.total_docks,
        total_repos: r.total_repos,
        total_sync_items: r.total_sync_items,
        disk_total_bytes: r.disk_total_bytes,
        disk_used_bytes: r.disk_used_bytes,
        disk_available_bytes: r.disk_available_bytes,
        data_dir_path: r.data_dir_path,
        cache_dir_path: r.cache_dir_path,
        collected_at: r.collected_at,
    }
}

pub struct StorageStatsCacheRepo {
    db: DatabaseConnection,
}

impl StorageStatsCacheRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

#[async_trait]
impl StorageStatsCacheRepository for StorageStatsCacheRepo {
    async fn upsert(&self, cache: StorageStatsCache) -> Result<(), DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"UPDATE storage_stats_cache SET
            cache_size = ?, program_data_size = ?, source_size = ?, release_size = ?,
            sync_items_size = ?, dock_path_size = ?, total_docks = ?, total_repos = ?,
            total_sync_items = ?, disk_total_bytes = ?, disk_used_bytes = ?,
            disk_available_bytes = ?, data_dir_path = ?, cache_dir_path = ?, collected_at = ?
            WHERE id = 1"#,
            [
                Value::BigInt(Some(cache.cache_size)),
                Value::BigInt(Some(cache.program_data_size)),
                Value::BigInt(Some(cache.source_size)),
                Value::BigInt(Some(cache.release_size)),
                Value::BigInt(Some(cache.sync_items_size)),
                Value::BigInt(Some(cache.dock_path_size)),
                Value::Int(Some(cache.total_docks)),
                Value::Int(Some(cache.total_repos)),
                Value::BigInt(Some(cache.total_sync_items)),
                Value::BigInt(Some(cache.disk_total_bytes)),
                Value::BigInt(Some(cache.disk_used_bytes)),
                Value::BigInt(Some(cache.disk_available_bytes)),
                Value::String(Some(cache.data_dir_path)),
                Value::String(Some(cache.cache_dir_path)),
                Value::String(Some(cache.collected_at)),
            ],
        );
        self.db.execute_raw(stmt).await?;
        Ok(())
    }

    async fn get_latest(&self) -> Result<Option<StorageStatsCache>, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT * FROM storage_stats_cache WHERE id = 1",
            [],
        );
        let row = StatsCacheRow::find_by_statement(stmt)
            .one(&self.db)
            .await?;
        Ok(row.map(row_to_cache))
    }

    async fn delete_before(&self, cutoff: &str) -> Result<u64, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "DELETE FROM storage_stats_cache WHERE collected_at < ? AND id != 1",
            [Value::String(Some(cutoff.to_string()))],
        );
        let result = self.db.execute_raw(stmt).await?;
        Ok(result.rows_affected())
    }
}
