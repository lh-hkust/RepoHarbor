use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    Json,
};
use chrono::Utc;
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
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Serialize)]
pub struct StorageStatsResponse {
    pub total_docks: usize,
    pub total_sync_items: i64,
    pub total_files: u64,
    pub total_size: u64,
    pub cache_size: u64,
    pub docks: Vec<DockStorageStats>,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
    pub scanned_at: String,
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

        let breakdown = state.sync_item_repo.get_storage_breakdown(Some(&dock_id)).await?;

        let dock_stats = DockStorageStats {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            sync_items_count,
            files_count,
            total_size,
            last_synced_at,
            source_size: breakdown.source_size,
            release_size: breakdown.release_size,
            source_count: breakdown.source_count,
            release_count: breakdown.release_count,
        };

        return Ok(Json(StorageStatsResponse {
            total_docks: 1,
            total_sync_items: sync_items_count,
            total_files: files_count,
            total_size,
            cache_size: 0,
            docks: vec![dock_stats],
            source_size: breakdown.source_size,
            release_size: breakdown.release_size,
            source_count: breakdown.source_count,
            release_count: breakdown.release_count,
            scanned_at: Utc::now().to_rfc3339(),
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

        let dock_breakdown = state.sync_item_repo.get_storage_breakdown(Some(&dock.id)).await?;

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
            source_size: dock_breakdown.source_size,
            release_size: dock_breakdown.release_size,
            source_count: dock_breakdown.source_count,
            release_count: dock_breakdown.release_count,
        });
    }

    let cache_dir = state.cache_dir.clone();
    let cache_size = tokio::task::spawn_blocking(move || {
        paths::count_files_and_size_unbounded(&cache_dir).1
    }).await.unwrap_or(0);

    let global_breakdown = state.sync_item_repo.get_storage_breakdown(None).await?;

    Ok(Json(StorageStatsResponse {
        total_docks: docks.len(),
        total_sync_items,
        total_files,
        total_size,
        cache_size,
        docks: dock_stats_list,
        source_size: global_breakdown.source_size,
        release_size: global_breakdown.release_size,
        source_count: global_breakdown.source_count,
        release_count: global_breakdown.release_count,
        scanned_at: Utc::now().to_rfc3339(),
    }))
}

#[derive(Serialize)]
pub struct StorageAnalysisGlobal {
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Serialize)]
pub struct StorageAnalysisDockItem {
    pub dock_id: String,
    pub dock_name: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Serialize)]
pub struct StorageAnalysisRepoItem {
    pub repo_id: String,
    pub repo_owner: String,
    pub repo_name: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Serialize)]
pub struct StorageAnalysisDockRepoItem {
    pub dock_id: String,
    pub dock_name: String,
    pub repo_id: String,
    pub repo_owner: String,
    pub repo_name: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
}

#[derive(Deserialize)]
pub struct StorageAnalysisQuery {
    pub group_by: Option<String>,
    pub dock_id: Option<String>,
}

pub async fn get_storage_analysis(
    State(state): State<Arc<AppState>>,
    Query(query): Query<StorageAnalysisQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let dock_id = query.dock_id.as_deref();

    match query.group_by.as_deref() {
        Some("dock") => {
            let rows = state
                .sync_item_repo
                .get_storage_breakdown_by_dock(dock_id)
                .await?;
            let items: Vec<StorageAnalysisDockItem> = rows
                .into_iter()
                .map(|r| StorageAnalysisDockItem {
                    dock_id: r.dock_id,
                    dock_name: r.dock_name,
                    total_size: r.total_size,
                    source_size: r.source_size,
                    release_size: r.release_size,
                    source_count: r.source_count,
                    release_count: r.release_count,
                })
                .collect();
            Ok(Json(serde_json::to_value(items).unwrap()))
        }
        Some("repository") => {
            let rows = state
                .sync_item_repo
                .get_storage_breakdown_by_repo(dock_id)
                .await?;
            let items: Vec<StorageAnalysisRepoItem> = rows
                .into_iter()
                .map(|r| StorageAnalysisRepoItem {
                    repo_id: r.repo_id,
                    repo_owner: r.repo_owner,
                    repo_name: r.repo_name,
                    total_size: r.total_size,
                    source_size: r.source_size,
                    release_size: r.release_size,
                    source_count: r.source_count,
                    release_count: r.release_count,
                })
                .collect();
            Ok(Json(serde_json::to_value(items).unwrap()))
        }
        Some("dock_repository") => {
            let rows = state
                .sync_item_repo
                .get_storage_breakdown_by_dock_repo(dock_id)
                .await?;
            let items: Vec<StorageAnalysisDockRepoItem> = rows
                .into_iter()
                .map(|r| StorageAnalysisDockRepoItem {
                    dock_id: r.dock_id,
                    dock_name: r.dock_name,
                    repo_id: r.repo_id,
                    repo_owner: r.repo_owner,
                    repo_name: r.repo_name,
                    total_size: r.total_size,
                    source_size: r.source_size,
                    release_size: r.release_size,
                })
                .collect();
            Ok(Json(serde_json::to_value(items).unwrap()))
        }
        _ => {
            let breakdown = state
                .sync_item_repo
                .get_storage_breakdown(dock_id)
                .await?;
            let global = StorageAnalysisGlobal {
                total_size: breakdown.total_size,
                source_size: breakdown.source_size,
                release_size: breakdown.release_size,
                source_count: breakdown.source_count,
                release_count: breakdown.release_count,
            };
            Ok(Json(serde_json::to_value(global).unwrap()))
        }
    }
}
