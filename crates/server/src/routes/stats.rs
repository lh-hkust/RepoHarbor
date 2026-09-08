use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    Json,
};
use repoharbor_core::models::ItemFilter;
use repoharbor_core::paths;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Serialize)]
pub struct DockStorageStats {
    pub dock_id: String,
    pub dock_name: String,
    pub sync_items_count: i64,
    pub files_count: u64,
    pub total_size: u64,
    pub last_synced_at: Option<String>,
}

#[derive(Serialize)]
pub struct StorageStatsResponse {
    pub total_docks: usize,
    pub total_sync_items: i64,
    pub total_files: u64,
    pub total_size: u64,
    pub cache_size: u64,
    pub docks: Vec<DockStorageStats>,
}

#[derive(Deserialize)]
pub struct StorageStatsQuery {
    pub dock_id: Option<String>,
}

pub async fn get_storage_stats(
    State(state): State<Arc<AppState>>,
    Query(query): Query<StorageStatsQuery>,
) -> Result<Json<StorageStatsResponse>, ApiError> {
    let docks = state.dock_repo.list().await?;

    if let Some(dock_id) = query.dock_id {
        let dock = state.dock_repo.get(&dock_id).await?
            .ok_or_else(|| ApiError::NotFound(format!("dock {} 不存在", dock_id)))?;

        let sync_items_count = state.sync_item_repo.count_by_dock(&dock_id).await?;

        let items = state.sync_item_repo.list(ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        }).await?;

        let last_synced_at = items.iter()
            .filter_map(|i| i.last_synced_at.as_ref())
            .max()
            .map(|dt| dt.to_rfc3339());

        let dock_path = PathBuf::from(&dock.root_path);
        let (files_count, total_size) = tokio::task::spawn_blocking(move || {
            paths::count_files_and_size_unbounded(&dock_path)
        }).await.unwrap_or((0, 0));

        let dock_stats = DockStorageStats {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            sync_items_count,
            files_count,
            total_size,
            last_synced_at,
        };

        return Ok(Json(StorageStatsResponse {
            total_docks: 1,
            total_sync_items: sync_items_count,
            total_files: files_count,
            total_size,
            cache_size: 0,
            docks: vec![dock_stats],
        }));
    }

    let mut dock_stats_list = Vec::new();
    let mut total_files = 0u64;
    let mut total_size = 0u64;
    let mut total_sync_items = 0i64;

    for dock in &docks {
        let sync_items_count = state.sync_item_repo.count_by_dock(&dock.id).await?;

        let items = state.sync_item_repo.list(ItemFilter {
            dock_id: Some(dock.id.clone()),
            ..Default::default()
        }).await?;

        let last_synced_at = items.iter()
            .filter_map(|i| i.last_synced_at.as_ref())
            .max()
            .map(|dt| dt.to_rfc3339());

        let dock_path = PathBuf::from(&dock.root_path);
        let (files_count, size) = tokio::task::spawn_blocking(move || {
            paths::count_files_and_size_unbounded(&dock_path)
        }).await.unwrap_or((0, 0));

        total_files += files_count;
        total_size += size;
        total_sync_items += sync_items_count;

        dock_stats_list.push(DockStorageStats {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            sync_items_count,
            files_count,
            total_size: size,
            last_synced_at,
        });
    }

    let cache_dir = state.cache_dir.clone();
    let cache_size = tokio::task::spawn_blocking(move || {
        paths::count_files_and_size_unbounded(&cache_dir).1
    }).await.unwrap_or(0);

    Ok(Json(StorageStatsResponse {
        total_docks: docks.len(),
        total_sync_items,
        total_files,
        total_size,
        cache_size,
        docks: dock_stats_list,
    }))
}
