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
use std::sync::atomic::Ordering;
use std::sync::Arc;

#[derive(Serialize, Clone)]
pub struct DockPathSize {
    pub files_count: u64,
    pub total_size: u64,
}

#[derive(Serialize, Clone)]
pub struct SyncItemsSize {
    pub total: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Serialize, Clone)]
pub struct DockStorageStats {
    pub dock_id: String,
    pub dock_name: String,
    pub sync_items_count: i64,
    pub dock_path_size: DockPathSize,
    pub sync_items_size: SyncItemsSize,
    pub last_synced_at: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct StorageStatsResponse {
    pub total_docks: usize,
    pub total_repos: usize,
    pub total_sync_items: i64,
    pub dock_path_size: DockPathSize,
    pub sync_items_size: SyncItemsSize,
    pub cache_size: u64,
    pub docks: Vec<DockStorageStats>,
    pub scanned_at: String,
    pub data_source: String,
}

#[derive(Deserialize)]
pub struct StorageStatsQuery {
    pub dock_id: Option<String>,
}
pub async fn get_storage_stats(
    State(state): State<Arc<AppState>>,
    Query(query): Query<StorageStatsQuery>,
) -> Result<Json<StorageStatsResponse>, ApiError> {
    if let Some(dock_id) = query.dock_id {
        let dock = state
            .dock_repo
            .get(&dock_id)
            .await?
            .ok_or_else(|| ApiError::NotFound(format!("dock {} 不存在", dock_id)))?;

        let sync_items_count = state.sync_item_repo.count_by_dock(&dock_id).await?;

        let items = state
            .sync_item_repo
            .list(ItemFilter {
                dock_id: Some(dock_id.clone()),
                ..Default::default()
            })
            .await?;

        let last_synced_at = items
            .iter()
            .filter_map(|i| i.last_synced_at.as_ref())
            .max()
            .map(|dt| dt.to_rfc3339());

        let (files_count, total_size, data_source) =
            if let (Some(ps), Some(fc)) = (dock.path_size, dock.path_files_count) {
                if ps > 0 {
                    (fc as u64, ps as u64, "db".to_string())
                } else {
                    let dock_path = PathBuf::from(&dock.root_path);
                    let (f, s) = tokio::task::spawn_blocking(move || {
                        paths::count_files_and_size_unbounded(&dock_path)
                    })
                    .await
                    .unwrap_or((0, 0));
                    let _ = state
                        .dock_repo
                        .update_path_size(&dock.id, s as i64, f as i64)
                        .await;
                    (f, s, "fallback".to_string())
                }
            } else {
                let dock_path = PathBuf::from(&dock.root_path);
                let (f, s) = tokio::task::spawn_blocking(move || {
                    paths::count_files_and_size_unbounded(&dock_path)
                })
                .await
                .unwrap_or((0, 0));
                let _ = state
                    .dock_repo
                    .update_path_size(&dock.id, s as i64, f as i64)
                    .await;
                (f, s, "fallback".to_string())
            };

        let breakdown = state
            .sync_item_repo
            .get_storage_breakdown(Some(&dock_id))
            .await?;

        let dock_stats = DockStorageStats {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            sync_items_count,
            dock_path_size: DockPathSize {
                files_count,
                total_size,
            },
            sync_items_size: SyncItemsSize {
                total: breakdown.source_size + breakdown.release_size,
                source_size: breakdown.source_size,
                release_size: breakdown.release_size,
                source_count: breakdown.source_count,
                release_count: breakdown.release_count,
            },
            last_synced_at,
        };

        return Ok(Json(StorageStatsResponse {
            total_docks: 1,
            total_repos: 0,
            total_sync_items: sync_items_count,
            dock_path_size: DockPathSize {
                files_count,
                total_size,
            },
            sync_items_size: SyncItemsSize {
                total: breakdown.source_size + breakdown.release_size,
                source_size: breakdown.source_size,
                release_size: breakdown.release_size,
                source_count: breakdown.source_count,
                release_count: breakdown.release_count,
            },
            cache_size: 0,
            docks: vec![dock_stats],
            scanned_at: Utc::now().to_rfc3339(),
            data_source,
        }));
    }

    let cache = state
        .storage_stats_cache_repo
        .get_latest()
        .await
        .map_err(|e| ApiError::Internal(format!("failed to read stats cache: {e}")))?;

    let docks = state.dock_repo.list().await?;
    let repos = state.git_repo.list().await?;
    let sync_item_repo = state.sync_item_repo.clone();
    let dock_repo = state.dock_repo.clone();

    let mut tasks = tokio::task::JoinSet::new();
    for dock in docks {
        let sir = sync_item_repo.clone();
        let dr = dock_repo.clone();
        tasks.spawn(async move {
            let sync_items_count = sir.count_by_dock(&dock.id).await?;
            let items = sir
                .list(ItemFilter {
                    dock_id: Some(dock.id.clone()),
                    ..Default::default()
                })
                .await?;

            let last_synced_at = items
                .iter()
                .filter_map(|i| i.last_synced_at.as_ref())
                .max()
                .map(|dt| dt.to_rfc3339());

            let (files_count, size) =
                if let (Some(ps), Some(fc)) = (dock.path_size, dock.path_files_count) {
                    if ps > 0 {
                        (fc as u64, ps as u64)
                    } else {
                        let dock_path = PathBuf::from(&dock.root_path);
                        let (f, s) = tokio::task::spawn_blocking(move || {
                            paths::count_files_and_size_unbounded(&dock_path)
                        })
                        .await
                        .unwrap_or((0, 0));
                        if let Err(e) = dr.update_path_size(&dock.id, s as i64, f as i64).await {
                            tracing::warn!(dock_id = %dock.id, error = %e, "stats: failed to update path_size");
                        }
                        (f, s)
                    }
                } else {
                    let dock_path = PathBuf::from(&dock.root_path);
                    let (f, s) = tokio::task::spawn_blocking(move || {
                        paths::count_files_and_size_unbounded(&dock_path)
                    })
                    .await
                    .unwrap_or((0, 0));
                    if let Err(e) = dr.update_path_size(&dock.id, s as i64, f as i64).await {
                        tracing::warn!(dock_id = %dock.id, error = %e, "stats: failed to update path_size");
                    }
                    (f, s)
                };

            let dock_breakdown = sir.get_storage_breakdown(Some(&dock.id)).await?;

            Ok::<_, ApiError>((
                dock,
                files_count,
                size,
                sync_items_count,
                dock_breakdown,
                last_synced_at,
            ))
        });
    }

    let mut dock_stats_list = Vec::new();
    let mut total_files = 0u64;
    let mut total_size = 0u64;
    let mut total_sync_items = 0i64;

    while let Some(res) = tasks.join_next().await {
        match res {
            Ok(Ok((dock, files_count, size, sync_items_count, dock_breakdown, last_synced_at))) => {
                total_files += files_count;
                total_size += size;
                total_sync_items += sync_items_count;
                dock_stats_list.push(DockStorageStats {
                    dock_id: dock.id,
                    dock_name: dock.name,
                    sync_items_count,
                    dock_path_size: DockPathSize {
                        files_count,
                        total_size: size,
                    },
                    sync_items_size: SyncItemsSize {
                        total: dock_breakdown.source_size + dock_breakdown.release_size,
                        source_size: dock_breakdown.source_size,
                        release_size: dock_breakdown.release_size,
                        source_count: dock_breakdown.source_count,
                        release_count: dock_breakdown.release_count,
                    },
                    last_synced_at,
                });
            }
            Ok(Err(e)) => return Err(e),
            Err(e) => {
                tracing::error!(error = %e, "stats: dock processing task failed");
                return Err(ApiError::Internal(format!("dock processing failed: {e}")));
            }
        }
    }

    let (cache_size, data_source) = match &cache {
        Some(c) => (c.cache_size as u64, "snapshot".to_string()),
        None => (0, "empty".to_string()),
    };

    let global_breakdown = state.sync_item_repo.get_storage_breakdown(None).await?;

    let response = StorageStatsResponse {
        total_docks: dock_stats_list.len(),
        total_repos: repos.len(),
        total_sync_items,
        dock_path_size: DockPathSize {
            files_count: total_files,
            total_size,
        },
        sync_items_size: SyncItemsSize {
            total: global_breakdown.source_size + global_breakdown.release_size,
            source_size: global_breakdown.source_size,
            release_size: global_breakdown.release_size,
            source_count: global_breakdown.source_count,
            release_count: global_breakdown.release_count,
        },
        cache_size,
        docks: dock_stats_list,
        scanned_at: Utc::now().to_rfc3339(),
        data_source,
    };

    Ok(Json(response))
}

#[derive(Serialize, Clone)]
pub struct StorageOverviewResponse {
    pub total_docks: usize,
    pub total_repos: usize,
    pub total_sync_items: i64,
    pub program_data_size: u64,
    pub cache_size: u64,
    pub disk_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub disk_available_bytes: u64,
    pub data_source: String,
    pub data_dir_path: String,
    pub cache_dir_path: String,
    pub last_snapshot_at: Option<String>,
    pub snapshot_age_seconds: Option<u64>,
    pub days_until_full: Option<u64>,
}

fn compute_days_until_full(
    trend: &[repoharbor_core::models::StorageSnapshot],
    available: u64,
) -> Option<u64> {
    if trend.len() < 2 || available == 0 {
        return None;
    }
    let first = &trend[0];
    let last = &trend[trend.len() - 1];
    let first_date = chrono::NaiveDate::parse_from_str(&first.snapshot_date, "%Y-%m-%d").ok()?;
    let last_date = chrono::NaiveDate::parse_from_str(&last.snapshot_date, "%Y-%m-%d").ok()?;
    let days = (last_date - first_date).num_days();
    if days <= 0 {
        return None;
    }
    let daily_avg_growth = (last.dock_path_size - first.dock_path_size) as f64 / days as f64;
    if daily_avg_growth <= 0.0 {
        return None;
    }
    let result = (available as f64 / daily_avg_growth) as u64;
    Some(result.min(36500))
}

pub async fn get_storage_overview(
    State(state): State<Arc<AppState>>,
) -> Result<Json<StorageOverviewResponse>, ApiError> {
    let cache = state.storage_stats_cache_repo.get_latest().await?;

    let docks = state.dock_repo.list().await?;
    let repos = state.git_repo.list().await?;
    let mut total_sync_items = 0i64;
    for d in &docks {
        total_sync_items += state.sync_item_repo.count_by_dock(&d.id).await.unwrap_or(0);
    }

    let response = if let Some(c) = cache {
        let snapshot_age =
            chrono::NaiveDateTime::parse_from_str(&c.collected_at, "%Y-%m-%d %H:%M:%S")
                .ok()
                .map(|dt| {
                    let now = chrono::Utc::now();
                    let dt_utc = dt.and_utc();
                    (now - dt_utc).num_seconds().max(0) as u64
                });

        let trend = state
            .storage_snapshot_repo
            .query_trend(7, None)
            .await
            .unwrap_or_default();
        let disk_available = c.disk_available_bytes.max(0) as u64;
        let days_until_full = compute_days_until_full(&trend, disk_available);

        StorageOverviewResponse {
            total_docks: docks.len(),
            total_repos: repos.len(),
            total_sync_items,
            program_data_size: c.program_data_size as u64,
            cache_size: c.cache_size as u64,
            disk_total_bytes: c.disk_total_bytes as u64,
            disk_used_bytes: c.disk_used_bytes as u64,
            disk_available_bytes: disk_available,
            data_source: "snapshot".to_string(),
            data_dir_path: c.data_dir_path,
            cache_dir_path: c.cache_dir_path,
            last_snapshot_at: Some(c.collected_at),
            snapshot_age_seconds: snapshot_age,
            days_until_full,
        }
    } else {
        StorageOverviewResponse {
            total_docks: docks.len(),
            total_repos: repos.len(),
            total_sync_items,
            program_data_size: 0,
            cache_size: 0,
            disk_total_bytes: 0,
            disk_used_bytes: 0,
            disk_available_bytes: 0,
            data_source: "empty".to_string(),
            data_dir_path: state.data_dir.to_string_lossy().to_string(),
            cache_dir_path: {
                let cd = state.cache_dir.read().unwrap_or_else(|e| {
                    tracing::warn!("stats: cache_dir RwLock poisoned, recovering");
                    e.into_inner()
                });
                cd.to_string_lossy().to_string()
            },
            last_snapshot_at: None,
            snapshot_age_seconds: None,
            days_until_full: None,
        }
    };

    Ok(Json(response))
}

pub async fn trigger_snapshot(
    State(state): State<Arc<AppState>>,
) -> Result<(axum::http::StatusCode, Json<serde_json::Value>), ApiError> {
    let acquired = state
        .snapshot_in_progress
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok();

    if !acquired {
        return Err(ApiError::Conflict(
            "snapshot already in progress".to_string(),
        ));
    }

    let task_id = uuid::Uuid::new_v4().to_string();
    let snapshot_state = state.clone();
    let snapshot_broadcaster = state.event_broadcaster.clone();
    crate::event_broadcaster::spawn_with_panic_recovery(
        task_id.clone(),
        String::new(),
        snapshot_broadcaster,
        async move {
            crate::snapshot::collect_snapshot(&snapshot_state).await;
        },
    );
    Ok((
        axum::http::StatusCode::ACCEPTED,
        Json(serde_json::json!({"status": "accepted", "task_id": task_id})),
    ))
}

#[derive(Deserialize)]
pub struct StorageTrendQuery {
    pub days: Option<String>,
    pub dock_id: Option<String>,
}

#[derive(Serialize)]
pub struct StorageTrendPoint {
    pub date: String,
    pub total_dock_path_size: i64,
    pub total_sync_items_size: i64,
    pub total_source_size: i64,
    pub total_release_size: i64,
    pub total_files_count: i64,
    pub total_sync_items_count: i32,
    pub growth_rate: Option<f64>,
    pub anomaly: bool,
    pub anomaly_type: Option<String>,
}

pub async fn get_storage_trend(
    State(state): State<Arc<AppState>>,
    Query(query): Query<StorageTrendQuery>,
) -> Result<Json<Vec<StorageTrendPoint>>, ApiError> {
    let days = match query.days {
        None => 30,
        Some(s) => s
            .parse::<u32>()
            .map_err(|_| ApiError::BadRequest("days must be a positive integer".to_string()))?,
    };
    if days == 0 {
        return Err(ApiError::BadRequest(
            "days must be greater than 0".to_string(),
        ));
    }
    let dock_id = query.dock_id.as_deref();

    let snapshots = state
        .storage_snapshot_repo
        .query_trend(days, dock_id)
        .await?;

    let mut points: Vec<StorageTrendPoint> = Vec::with_capacity(snapshots.len());
    let mut prev: Option<&repoharbor_core::models::StorageSnapshot> = None;
    let threshold = state
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .anomaly_threshold_percent;

    for snap in &snapshots {
        let total_size = snap.dock_path_size;

        let (growth_rate, anomaly, anomaly_type) = match prev {
            None => (None, false, None),
            Some(prev_snap) => {
                let prev_total = prev_snap.dock_path_size;

                let prev_date =
                    chrono::NaiveDate::parse_from_str(&prev_snap.snapshot_date, "%Y-%m-%d").ok();
                let curr_date =
                    chrono::NaiveDate::parse_from_str(&snap.snapshot_date, "%Y-%m-%d").ok();

                match (prev_date, curr_date) {
                    (Some(p), Some(c)) => {
                        let diff = c - p;
                        let days_between = diff.num_days();
                        if days_between == 0 || diff.num_hours() > 168 || prev_total == 0 {
                            (None, false, None)
                        } else {
                            let rate = ((total_size as f64 - prev_total as f64)
                                / prev_total as f64)
                                * 100.0;
                            let normalized = rate / days_between as f64;
                            let anom = normalized.abs() > threshold;
                            let atype = if anom {
                                if normalized > 0.0 {
                                    Some("growth".to_string())
                                } else {
                                    Some("shrink".to_string())
                                }
                            } else {
                                None
                            };
                            (Some(normalized), anom, atype)
                        }
                    }
                    _ => (None, false, None),
                }
            }
        };

        points.push(StorageTrendPoint {
            date: snap.snapshot_date.clone(),
            total_dock_path_size: snap.dock_path_size,
            total_sync_items_size: snap.sync_items_size,
            total_source_size: snap.source_size,
            total_release_size: snap.release_size,
            total_files_count: snap.files_count,
            total_sync_items_count: snap.sync_items_count,
            growth_rate,
            anomaly,
            anomaly_type,
        });

        prev = Some(snap);
    }

    Ok(Json(points))
}

#[derive(Serialize)]
pub struct StorageByPlatformItem {
    pub platform: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
    pub repo_count: i64,
}

#[derive(Deserialize)]
pub struct StorageByPlatformQuery {
    pub dock_id: Option<String>,
}

pub async fn get_storage_by_platform(
    State(state): State<Arc<AppState>>,
    Query(query): Query<StorageByPlatformQuery>,
) -> Result<Json<Vec<StorageByPlatformItem>>, ApiError> {
    let dock_id = query.dock_id.as_deref();
    let rows = state
        .sync_item_repo
        .get_storage_by_platform(dock_id)
        .await?;

    let items: Vec<StorageByPlatformItem> = rows
        .into_iter()
        .map(|r| StorageByPlatformItem {
            platform: r.platform,
            total_size: r.total_size,
            source_size: r.source_size,
            release_size: r.release_size,
            source_count: r.source_count,
            release_count: r.release_count,
            repo_count: r.repo_count,
        })
        .collect();

    Ok(Json(items))
}

#[derive(Serialize)]
pub struct StorageTopRepoItem {
    pub repo_id: String,
    pub repo_name: String,
    pub repo_owner: String,
    pub dock_id: String,
    pub dock_name: String,
    pub platform: String,
    pub storage_size: i64,
    pub sync_items_count: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Deserialize)]
pub struct StorageTopReposQuery {
    pub dock_id: Option<String>,
    pub limit: Option<String>,
}

pub async fn get_storage_top_repos(
    State(state): State<Arc<AppState>>,
    Query(query): Query<StorageTopReposQuery>,
) -> Result<Json<Vec<StorageTopRepoItem>>, ApiError> {
    let limit = match query.limit.as_deref() {
        None => 10,
        Some(s) => {
            let parsed = s.parse::<u32>().map_err(|_| {
                ApiError::BadRequest("limit must be a positive integer".to_string())
            })?;
            if parsed == 0 {
                return Err(ApiError::BadRequest(
                    "limit must be greater than 0".to_string(),
                ));
            }
            parsed.min(1000)
        }
    };

    let dock_id = query.dock_id.as_deref();
    let rows = state
        .sync_item_repo
        .get_storage_top_repos(dock_id, limit)
        .await?;

    let items: Vec<StorageTopRepoItem> = rows
        .into_iter()
        .map(|r| StorageTopRepoItem {
            repo_id: r.repo_id,
            repo_name: r.repo_name,
            repo_owner: r.repo_owner,
            dock_id: r.dock_id,
            dock_name: r.dock_name,
            platform: r.platform,
            storage_size: r.storage_size,
            sync_items_count: r.sync_items_count,
            source_count: r.source_count,
            release_count: r.release_count,
        })
        .collect();

    Ok(Json(items))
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
            Ok(Json(
                serde_json::to_value(items).unwrap_or(serde_json::Value::Null),
            ))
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
            Ok(Json(
                serde_json::to_value(items).unwrap_or(serde_json::Value::Null),
            ))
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
            Ok(Json(
                serde_json::to_value(items).unwrap_or(serde_json::Value::Null),
            ))
        }
        _ => {
            let breakdown = state.sync_item_repo.get_storage_breakdown(dock_id).await?;
            let global = StorageAnalysisGlobal {
                total_size: breakdown.total_size,
                source_size: breakdown.source_size,
                release_size: breakdown.release_size,
                source_count: breakdown.source_count,
                release_count: breakdown.release_count,
            };
            Ok(Json(
                serde_json::to_value(global).unwrap_or(serde_json::Value::Null),
            ))
        }
    }
}
