use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    Json,
};
use repoharbor_core::disk_space;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Serialize)]
pub struct DiskUsageInfo {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
}

impl Default for DiskUsageInfo {
    fn default() -> Self {
        Self { total_bytes: 0, used_bytes: 0, available_bytes: 0 }
    }
}

impl From<disk_space::DiskUsage> for DiskUsageInfo {
    fn from(d: disk_space::DiskUsage) -> Self {
        Self {
            total_bytes: d.total_bytes,
            used_bytes: d.used_bytes,
            available_bytes: d.available_bytes,
        }
    }
}

#[derive(Serialize)]
pub struct DockDiskUsage {
    pub dock_id: String,
    pub dock_name: String,
    pub root_path: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
}

#[derive(Serialize)]
pub struct DiskUsageResponse {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub docks: Vec<DockDiskUsage>,
    pub cache: DiskUsageInfo,
}

#[derive(Deserialize)]
pub struct DiskUsageQuery {
    pub dock_id: Option<String>,
}

pub async fn get_disk_usage(
    State(state): State<Arc<AppState>>,
    Query(query): Query<DiskUsageQuery>,
) -> Result<Json<DiskUsageResponse>, ApiError> {
    let docks = state.dock_repo.list().await?;

    if let Some(dock_id) = query.dock_id {
        let dock = state.dock_repo.get(&dock_id).await?
            .ok_or_else(|| ApiError::NotFound(format!("dock {} 不存在", dock_id)))?;

        let dock_path = PathBuf::from(&dock.root_path);
        let usage = tokio::task::spawn_blocking(move || {
            disk_space::get_disk_usage(&dock_path)
        })
        .await
        .unwrap_or_default();

        let dock_usage = DockDiskUsage {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            root_path: dock.root_path.clone(),
            total_bytes: usage.total_bytes,
            used_bytes: usage.used_bytes,
            available_bytes: usage.available_bytes,
        };

        return Ok(Json(DiskUsageResponse {
            total_bytes: usage.total_bytes,
            used_bytes: usage.used_bytes,
            available_bytes: usage.available_bytes,
            docks: vec![dock_usage],
            cache: DiskUsageInfo::default(),
        }));
    }

    let mut dock_usages = Vec::new();
    for dock in &docks {
        let dock_path = PathBuf::from(&dock.root_path);
        let usage = tokio::task::spawn_blocking(move || {
            disk_space::get_disk_usage(&dock_path)
        })
        .await
        .unwrap_or_default();

        dock_usages.push(DockDiskUsage {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            root_path: dock.root_path.clone(),
            total_bytes: usage.total_bytes,
            used_bytes: usage.used_bytes,
            available_bytes: usage.available_bytes,
        });
    }

    let cache_dir = state.cache_dir.clone();
    let cache_usage = tokio::task::spawn_blocking(move || {
        disk_space::get_disk_usage(&cache_dir)
    })
    .await
    .unwrap_or_default();

    Ok(Json(DiskUsageResponse {
        total_bytes: cache_usage.total_bytes,
        used_bytes: cache_usage.used_bytes,
        available_bytes: cache_usage.available_bytes,
        docks: dock_usages,
        cache: cache_usage.into(),
    }))
}
