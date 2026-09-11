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
            .ok_or_else(|| ApiError::NotFound(format!("dock {} not found", dock_id)))?;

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
    let mut disk_tasks = tokio::task::JoinSet::new();
    for dock in &docks {
        let dock_path = PathBuf::from(&dock.root_path);
        disk_tasks.spawn(async move {
            disk_space::get_disk_usage(&dock_path)
        });
    }
    let mut disk_results: Vec<disk_space::DiskUsage> = Vec::new();
    while let Some(res) = disk_tasks.join_next().await {
        disk_results.push(res.unwrap_or_default());
    }

    for (i, dock) in docks.iter().enumerate() {
        let usage = disk_results.get(i).cloned().unwrap_or_default();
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_disk_usage_info_default() {
        let info = DiskUsageInfo::default();
        assert_eq!(info.total_bytes, 0);
        assert_eq!(info.used_bytes, 0);
        assert_eq!(info.available_bytes, 0);
    }

    #[test]
    fn test_disk_usage_info_from_disk_usage() {
        let usage = disk_space::DiskUsage {
            total_bytes: 1000,
            used_bytes: 300,
            available_bytes: 700,
        };
        let info = DiskUsageInfo::from(usage);
        assert_eq!(info.total_bytes, 1000);
        assert_eq!(info.used_bytes, 300);
        assert_eq!(info.available_bytes, 700);
    }

    #[test]
    fn test_disk_usage_query_deserialize_no_dock_id() {
        let json = r#"{}"#;
        let query: DiskUsageQuery = serde_json::from_str(json).unwrap();
        assert!(query.dock_id.is_none());
    }

    #[test]
    fn test_disk_usage_query_deserialize_with_dock_id() {
        let json = r#"{"dock_id":"dock-123"}"#;
        let query: DiskUsageQuery = serde_json::from_str(json).unwrap();
        assert_eq!(query.dock_id.as_deref(), Some("dock-123"));
    }

    #[test]
    fn test_disk_usage_response_serialize_structure() {
        let response = DiskUsageResponse {
            total_bytes: 1000,
            used_bytes: 300,
            available_bytes: 700,
            docks: vec![DockDiskUsage {
                dock_id: "dock-1".to_string(),
                dock_name: "Test Dock".to_string(),
                root_path: "/tmp/dock1".to_string(),
                total_bytes: 1000,
                used_bytes: 300,
                available_bytes: 700,
            }],
            cache: DiskUsageInfo {
                total_bytes: 500,
                used_bytes: 100,
                available_bytes: 400,
            },
        };
        let json = serde_json::to_string(&response).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();

        assert_eq!(v["total_bytes"], 1000);
        assert_eq!(v["used_bytes"], 300);
        assert_eq!(v["available_bytes"], 700);
        assert!(v["docks"].is_array());
        assert_eq!(v["docks"][0]["dock_id"], "dock-1");
        assert_eq!(v["docks"][0]["dock_name"], "Test Dock");
        assert_eq!(v["docks"][0]["root_path"], "/tmp/dock1");
        assert_eq!(v["cache"]["total_bytes"], 500);
        assert_eq!(v["cache"]["used_bytes"], 100);
        assert_eq!(v["cache"]["available_bytes"], 400);
    }

    #[test]
    fn test_disk_usage_response_empty_docks() {
        let response = DiskUsageResponse {
            total_bytes: 0,
            used_bytes: 0,
            available_bytes: 0,
            docks: vec![],
            cache: DiskUsageInfo::default(),
        };
        let json = serde_json::to_string(&response).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert!(v["docks"].as_array().unwrap().is_empty());
        assert_eq!(v["cache"]["total_bytes"], 0);
    }

    #[test]
    fn test_dock_disk_usage_serialize() {
        let dock_usage = DockDiskUsage {
            dock_id: "dock-abc".to_string(),
            dock_name: "My Dock".to_string(),
            root_path: "/var/docks/abc".to_string(),
            total_bytes: 2000,
            used_bytes: 800,
            available_bytes: 1200,
        };
        let json = serde_json::to_string(&dock_usage).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["dock_id"], "dock-abc");
        assert_eq!(v["dock_name"], "My Dock");
        assert_eq!(v["root_path"], "/var/docks/abc");
        assert_eq!(v["total_bytes"], 2000);
        assert_eq!(v["used_bytes"], 800);
        assert_eq!(v["available_bytes"], 1200);
    }
}
