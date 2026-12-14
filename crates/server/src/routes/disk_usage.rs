use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    Json,
};
use repoharbor_core::disk_space;
use repoharbor_core::models::Dock;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Serialize, Default)]
pub struct DiskUsageInfo {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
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

/// Pair per-dock disk usage results with the dock list in dock order,
/// without relying on the completion order of the concurrent measurements.
/// A dock whose measurement failed (missing from `results`) gets default
/// usage.
fn pair_dock_usages(
    docks: &[Dock],
    results: &[(String, disk_space::DiskUsage)],
) -> Vec<DockDiskUsage> {
    let by_id: std::collections::HashMap<&str, &disk_space::DiskUsage> = results
        .iter()
        .map(|(id, usage)| (id.as_str(), usage))
        .collect();
    docks
        .iter()
        .map(|d| {
            let usage = by_id
                .get(d.id.as_str())
                .copied()
                .cloned()
                .unwrap_or_default();
            DockDiskUsage {
                dock_id: d.id.clone(),
                dock_name: d.name.clone(),
                root_path: d.root_path.clone(),
                total_bytes: usage.total_bytes,
                used_bytes: usage.used_bytes,
                available_bytes: usage.available_bytes,
            }
        })
        .collect()
}

pub async fn get_disk_usage(
    State(state): State<Arc<AppState>>,
    Query(query): Query<DiskUsageQuery>,
) -> Result<Json<DiskUsageResponse>, ApiError> {
    let docks = state.dock_repo.list().await?;

    if let Some(dock_id) = query.dock_id {
        let dock = state
            .dock_repo
            .get(&dock_id)
            .await?
            .ok_or_else(|| ApiError::NotFound(format!("dock {} not found", dock_id)))?;

        let dock_path = PathBuf::from(&dock.root_path);
        let usage = tokio::task::spawn_blocking(move || disk_space::get_disk_usage(&dock_path))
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

    let mut disk_tasks = tokio::task::JoinSet::new();
    for dock in &docks {
        let dock_id = dock.id.clone();
        let dock_path = PathBuf::from(&dock.root_path);
        disk_tasks.spawn(async move {
            let usage = tokio::task::spawn_blocking(move || disk_space::get_disk_usage(&dock_path))
                .await
                .unwrap_or_default();
            (dock_id, usage)
        });
    }
    let mut disk_results: Vec<(String, disk_space::DiskUsage)> = Vec::new();
    while let Some(res) = disk_tasks.join_next().await {
        disk_results.push(res.unwrap_or_default());
    }

    let dock_usages = pair_dock_usages(&docks, &disk_results);

    let cache_dir = state
        .cache_dir
        .read()
        .unwrap_or_else(|e| {
            tracing::warn!("disk_usage: cache_dir RwLock poisoned, recovering");
            e.into_inner()
        })
        .clone();
    let cache_usage = tokio::task::spawn_blocking(move || disk_space::get_disk_usage(&cache_dir))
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

#[derive(Serialize)]
pub struct DiskSpaceCheck {
    pub available_bytes: u64,
    pub threshold_bytes: u64,
    pub is_low: bool,
    pub dock_id: Option<String>,
    pub dock_path: Option<String>,
}

pub async fn check_disk_space(
    State(state): State<Arc<AppState>>,
    Path(dock_id): Path<String>,
) -> Result<Json<DiskSpaceCheck>, ApiError> {
    let dock = state
        .dock_repo
        .get(&dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("dock {} not found", dock_id)))?;

    let dock_path = PathBuf::from(&dock.root_path);
    let usage = tokio::task::spawn_blocking(move || disk_space::get_disk_usage(&dock_path))
        .await
        .unwrap_or_default();

    let (threshold_gb, notif_disk_warnings) = {
        let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
        (
            settings.disk_space_threshold_gb,
            settings.notif_disk_warnings,
        )
    };
    let threshold_bytes = threshold_gb * 1024 * 1024 * 1024;
    let is_low = usage.available_bytes < threshold_bytes;

    if is_low && notif_disk_warnings != Some(false) {
        state.event_broadcaster.broadcast_disk_warning(
            &dock.root_path,
            usage.available_bytes / (1024 * 1024),
            threshold_bytes / (1024 * 1024),
        );
    }

    Ok(Json(DiskSpaceCheck {
        available_bytes: usage.available_bytes,
        threshold_bytes,
        is_low,
        dock_id: Some(dock.id),
        dock_path: Some(dock.root_path),
    }))
}

pub async fn check_global_disk_space(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<DiskSpaceCheck>>, ApiError> {
    let docks = state.dock_repo.list().await?;
    let (threshold_gb, notif_disk_warnings) = {
        let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
        (
            settings.disk_space_threshold_gb,
            settings.notif_disk_warnings,
        )
    };
    let threshold_bytes = threshold_gb * 1024 * 1024 * 1024;

    let dock_paths: Vec<(String, String, PathBuf)> = docks
        .into_iter()
        .map(|d| {
            (
                d.id.clone(),
                d.root_path.clone(),
                PathBuf::from(&d.root_path),
            )
        })
        .collect();

    let mut disk_tasks = tokio::task::JoinSet::new();
    for (_, _, path) in &dock_paths {
        let path = path.clone();
        disk_tasks.spawn(async move {
            tokio::task::spawn_blocking(move || disk_space::get_disk_usage(&path))
                .await
                .unwrap_or_default()
        });
    }

    let mut results = Vec::new();
    let mut idx = 0;
    while let Some(res) = disk_tasks.join_next().await {
        let usage = res.unwrap_or_default();
        let (dock_id, dock_path, _) = &dock_paths[idx];
        let is_low = usage.available_bytes < threshold_bytes;
        if is_low && notif_disk_warnings != Some(false) {
            state.event_broadcaster.broadcast_disk_warning(
                dock_path,
                usage.available_bytes / (1024 * 1024),
                threshold_bytes / (1024 * 1024),
            );
        }
        results.push(DiskSpaceCheck {
            available_bytes: usage.available_bytes,
            threshold_bytes,
            is_low,
            dock_id: Some(dock_id.clone()),
            dock_path: Some(dock_path.clone()),
        });
        idx += 1;
    }

    Ok(Json(results))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_dock(id: &str) -> Dock {
        Dock {
            id: id.to_string(),
            name: format!("dock-{id}"),
            root_path: format!("/tmp/{id}"),
            naming_strategy: "flat".to_string(),
            default_proxy: None,
            default_sync_frequency: None,
            scheduler_enabled: true,
            path_size: None,
            path_files_count: None,
            group_name: None,
            created_at: chrono::Utc::now(),
            migration_state: None,
            sort_order: None,
        }
    }

    fn usage(total: u64, used: u64) -> disk_space::DiskUsage {
        disk_space::DiskUsage {
            total_bytes: total,
            used_bytes: used,
            available_bytes: total.saturating_sub(used),
        }
    }

    #[test]
    fn test_pair_dock_usages_out_of_order_results() {
        let docks = vec![test_dock("a"), test_dock("b"), test_dock("c")];
        // Results arrive in completion order, which differs from dock order.
        let results = vec![
            ("c".to_string(), usage(30, 3)),
            ("a".to_string(), usage(10, 1)),
            ("b".to_string(), usage(20, 2)),
        ];
        let paired = pair_dock_usages(&docks, &results);
        assert_eq!(paired.len(), 3);
        assert_eq!(paired[0].dock_id, "a");
        assert_eq!(paired[0].total_bytes, 10);
        assert_eq!(paired[1].dock_id, "b");
        assert_eq!(paired[1].total_bytes, 20);
        assert_eq!(paired[2].dock_id, "c");
        assert_eq!(paired[2].total_bytes, 30);
        assert_eq!(paired[2].available_bytes, 27);
    }

    #[test]
    fn test_pair_dock_usages_failed_measurement_uses_default() {
        let docks = vec![test_dock("a"), test_dock("b")];
        // Dock "b" has no result (its measurement failed), so it gets 0s.
        let results = vec![("a".to_string(), usage(10, 1))];
        let paired = pair_dock_usages(&docks, &results);
        assert_eq!(paired[0].dock_id, "a");
        assert_eq!(paired[0].total_bytes, 10);
        assert_eq!(paired[1].dock_id, "b");
        assert_eq!(paired[1].total_bytes, 0);
        assert_eq!(paired[1].used_bytes, 0);
        assert_eq!(paired[1].available_bytes, 0);
    }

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

    #[test]
    fn test_disk_space_check_serialize_with_dock() {
        let check = DiskSpaceCheck {
            available_bytes: 5_000_000_000,
            threshold_bytes: 1_073_741_824,
            is_low: false,
            dock_id: Some("dock-1".to_string()),
            dock_path: Some("/tmp/dock1".to_string()),
        };
        let json = serde_json::to_string(&check).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["available_bytes"], 5_000_000_000i64);
        assert_eq!(v["threshold_bytes"], 1_073_741_824);
        assert_eq!(v["is_low"], false);
        assert_eq!(v["dock_id"], "dock-1");
        assert_eq!(v["dock_path"], "/tmp/dock1");
    }

    #[test]
    fn test_disk_space_check_serialize_low_space() {
        let check = DiskSpaceCheck {
            available_bytes: 500_000_000,
            threshold_bytes: 1_073_741_824,
            is_low: true,
            dock_id: Some("dock-2".to_string()),
            dock_path: Some("/tmp/dock2".to_string()),
        };
        let json = serde_json::to_string(&check).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["is_low"], true);
        assert_eq!(v["available_bytes"], 500_000_000);
    }

    #[test]
    fn test_disk_space_check_serialize_no_dock() {
        let check = DiskSpaceCheck {
            available_bytes: 0,
            threshold_bytes: 0,
            is_low: false,
            dock_id: None,
            dock_path: None,
        };
        let json = serde_json::to_string(&check).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert!(v["dock_id"].is_null());
        assert!(v["dock_path"].is_null());
    }

    #[test]
    fn test_disk_space_check_list_serialize() {
        let checks = vec![
            DiskSpaceCheck {
                available_bytes: 1_000,
                threshold_bytes: 500,
                is_low: false,
                dock_id: Some("a".to_string()),
                dock_path: Some("/a".to_string()),
            },
            DiskSpaceCheck {
                available_bytes: 100,
                threshold_bytes: 500,
                is_low: true,
                dock_id: Some("b".to_string()),
                dock_path: Some("/b".to_string()),
            },
        ];
        let json = serde_json::to_string(&checks).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert!(v.is_array());
        assert_eq!(v.as_array().unwrap().len(), 2);
        assert_eq!(v[0]["dock_id"], "a");
        assert_eq!(v[0]["is_low"], false);
        assert_eq!(v[1]["dock_id"], "b");
        assert_eq!(v[1]["is_low"], true);
    }
}
