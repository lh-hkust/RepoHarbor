use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    Json,
};
use chrono::Utc;
use repoharbor_core::models::{Dock, ItemFilter};
use repoharbor_core::paths;
use repoharbor_core::repository::StorageSnapshotRepository;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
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

/// Dock directory usage: (file count, byte size, source).
/// Prefers the dock's latest disk-scan snapshot ("db"); when the dock has no
/// snapshot yet, walks the dock root once for this request ("fallback")
/// without writing the result back to `docks.path_size`.
async fn dock_path_usage(
    snapshot_repo: &dyn StorageSnapshotRepository,
    dock: &Dock,
) -> (u64, u64, &'static str) {
    if let Some(s) = snapshot_repo
        .latest_snapshot(Some(&dock.id))
        .await
        .unwrap_or(None)
    {
        return (
            s.files_count.max(0) as u64,
            s.dock_path_size.max(0) as u64,
            "db",
        );
    }
    let dock_path = PathBuf::from(&dock.root_path);
    let (f, s) =
        tokio::task::spawn_blocking(move || paths::count_files_and_size_unbounded(&dock_path))
            .await
            .unwrap_or((0, 0));
    (f, s, "fallback")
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
            dock_path_usage(state.storage_snapshot_repo.as_ref(), &dock).await;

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
            data_source: data_source.to_string(),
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
    let snapshot_repo = state.storage_snapshot_repo.clone();

    let mut tasks = tokio::task::JoinSet::new();
    for dock in docks {
        let sir = sync_item_repo.clone();
        let sr = snapshot_repo.clone();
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

            let (files_count, size, _) = dock_path_usage(sr.as_ref(), &dock).await;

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
    /// Write time of the newest completed disk-scan snapshot, formatted
    /// `YYYY-MM-DD HH:MM:SS` (UTC), same format as `last_snapshot_at`;
    /// `None` when no snapshot exists.
    pub snapshot_taken_at: Option<String>,
}

/// `per_dock_trends`: same-disk docks' snapshots from the last 30 days, each
/// sorted by date ascending. A dock must have at least 3 points to count.
/// Growth is the merged series' last total minus first total divided by the
/// calendar days between them. Returns `None` when the data is insufficient,
/// available space is zero, or the merged growth is not positive.
fn compute_days_until_full(
    per_dock_trends: &[Vec<repoharbor_core::models::StorageSnapshot>],
    available: u64,
) -> Option<u64> {
    if available == 0 {
        return None;
    }
    let mut by_date: std::collections::BTreeMap<&str, i64> = std::collections::BTreeMap::new();
    for trend in per_dock_trends {
        if trend.len() < 3 {
            continue;
        }
        for snap in trend {
            *by_date.entry(snap.snapshot_date.as_str()).or_insert(0) += snap.dock_path_size;
        }
    }
    if by_date.len() < 3 {
        return None;
    }
    let first_date = chrono::NaiveDate::parse_from_str(by_date.keys().next()?, "%Y-%m-%d").ok()?;
    let last_date =
        chrono::NaiveDate::parse_from_str(by_date.keys().next_back()?, "%Y-%m-%d").ok()?;
    let days = (last_date - first_date).num_days();
    if days <= 0 {
        return None;
    }
    let first_total = *by_date.values().next()?;
    let last_total = *by_date.values().next_back()?;
    let growth = (last_total - first_total) as f64 / days as f64;
    if growth <= 0.0 {
        return None;
    }
    Some(((available as f64 / growth) as u64).min(36500))
}

/// Whether two paths are on the same volume (drive).
/// Windows: compares the drive-letter prefix case-insensitively.
/// Unix: compares the device number of each path's nearest existing ancestor.
fn same_volume(a: &Path, b: &Path) -> bool {
    #[cfg(windows)]
    {
        drive_prefix(a).eq_ignore_ascii_case(&drive_prefix(b))
    }
    #[cfg(not(windows))]
    {
        nearest_existing_dev(a) == nearest_existing_dev(b)
    }
}

#[cfg(windows)]
fn drive_prefix(path: &Path) -> String {
    match path.components().next() {
        Some(std::path::Component::Prefix(p)) => p.as_os_str().to_string_lossy().to_lowercase(),
        _ => String::new(),
    }
}

#[cfg(not(windows))]
fn nearest_existing_dev(path: &Path) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    let mut current = path.to_path_buf();
    loop {
        match std::fs::metadata(&current) {
            Ok(meta) => return Some(meta.dev()),
            Err(_) => {
                if !current.pop() {
                    return None;
                }
            }
        }
    }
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

    let snapshot_taken_at = match state.storage_snapshot_repo.latest_snapshot(None).await {
        Ok(row) => row.map(|s| s.created_at),
        Err(e) => {
            tracing::warn!(error = %e, "stats: failed to load latest snapshot");
            None
        }
    };

    let response = if let Some(c) = cache {
        let snapshot_age =
            chrono::NaiveDateTime::parse_from_str(&c.collected_at, "%Y-%m-%d %H:%M:%S")
                .ok()
                .map(|dt| {
                    let now = chrono::Utc::now();
                    let dt_utc = dt.and_utc();
                    (now - dt_utc).num_seconds().max(0) as u64
                });

        let disk_available = c.disk_available_bytes.max(0) as u64;
        let days_until_full = {
            let disk_path = Path::new(&c.data_dir_path);
            let mut per_dock_trends = Vec::new();
            for d in &docks {
                if !same_volume(Path::new(&d.root_path), disk_path) {
                    continue;
                }
                per_dock_trends.push(
                    state
                        .storage_snapshot_repo
                        .query_trend(30, Some(&d.id))
                        .await
                        .unwrap_or_default(),
                );
            }
            compute_days_until_full(&per_dock_trends, disk_available)
        };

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
            snapshot_taken_at: snapshot_taken_at.clone(),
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
            snapshot_taken_at: snapshot_taken_at.clone(),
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
        return Err(ApiError::ConflictCode {
            code: "snapshot_in_progress",
            message: "snapshot already in progress".to_string(),
        });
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

#[cfg(test)]
mod tests {
    use super::*;
    use repoharbor_core::models::StorageSnapshot;

    fn days_ago(n: i64) -> String {
        let date = chrono::Utc::now().date_naive() - chrono::Duration::days(n);
        date.format("%Y-%m-%d").to_string()
    }

    fn make_snapshot(date: &str, dock_path_size: i64) -> StorageSnapshot {
        StorageSnapshot {
            id: 0,
            dock_id: None,
            snapshot_date: date.to_string(),
            dock_path_size,
            sync_items_size: 0,
            source_size: 0,
            release_size: 0,
            files_count: 0,
            sync_items_count: 0,
            created_at: format!("{} 00:00:00", date),
        }
    }

    #[test]
    fn test_days_until_full_positive_growth() {
        let trend = vec![
            make_snapshot(&days_ago(2), 0),
            make_snapshot(&days_ago(1), 1000),
            make_snapshot(&days_ago(0), 2000),
        ];
        assert_eq!(compute_days_until_full(&[trend], 5000), Some(5));
    }

    #[test]
    fn test_days_until_full_insufficient_points_returns_none() {
        // Empty input.
        assert_eq!(compute_days_until_full(&[], 5000), None);
        // A single point.
        let one = vec![make_snapshot(&days_ago(0), 1000)];
        assert_eq!(compute_days_until_full(&[one], 5000), None);
        // Only two points.
        let two = vec![
            make_snapshot(&days_ago(1), 1000),
            make_snapshot(&days_ago(0), 2000),
        ];
        assert_eq!(compute_days_until_full(&[two], 5000), None);
        // Three points all on the same day.
        let same_day = vec![
            make_snapshot(&days_ago(0), 1000),
            make_snapshot(&days_ago(0), 2000),
            make_snapshot(&days_ago(0), 3000),
        ];
        assert_eq!(compute_days_until_full(&[same_day], 5000), None);
    }

    #[test]
    fn test_days_until_full_negative_growth_returns_none() {
        let trend = vec![
            make_snapshot(&days_ago(2), 2000),
            make_snapshot(&days_ago(1), 1500),
            make_snapshot(&days_ago(0), 1000),
        ];
        assert_eq!(compute_days_until_full(&[trend], 5000), None);
    }

    #[test]
    fn test_days_until_full_available_zero_returns_none() {
        let trend = vec![
            make_snapshot(&days_ago(2), 0),
            make_snapshot(&days_ago(1), 1000),
            make_snapshot(&days_ago(0), 2000),
        ];
        assert_eq!(compute_days_until_full(&[trend], 0), None);
    }

    #[test]
    fn test_days_until_full_caps_at_36500() {
        let trend = vec![
            make_snapshot(&days_ago(2), 0),
            make_snapshot(&days_ago(1), 1),
            make_snapshot(&days_ago(0), 2),
        ];
        assert_eq!(compute_days_until_full(&[trend], 1_000_000), Some(36500));
    }

    #[test]
    fn test_days_until_full_sums_growth_across_docks() {
        let dock_a = vec![
            make_snapshot(&days_ago(2), 0),
            make_snapshot(&days_ago(1), 1000),
            make_snapshot(&days_ago(0), 2000),
        ];
        let dock_b = vec![
            make_snapshot(&days_ago(2), 0),
            make_snapshot(&days_ago(1), 500),
            make_snapshot(&days_ago(0), 1000),
        ];
        // Merged series: 0, 1500, 3000 over 2 days -> growth 1500/day.
        assert_eq!(compute_days_until_full(&[dock_a, dock_b], 3000), Some(2));
    }

    #[test]
    fn test_days_until_full_ignores_dock_with_single_point() {
        let dock_a = vec![
            make_snapshot(&days_ago(2), 0),
            make_snapshot(&days_ago(1), 1000),
            make_snapshot(&days_ago(0), 2000),
        ];
        let dock_b = vec![make_snapshot(&days_ago(1), 500)];
        assert_eq!(compute_days_until_full(&[dock_a, dock_b], 5000), Some(5));
    }

    #[test]
    fn test_same_volume_same_path_is_true() {
        let dir = tempfile::tempdir().unwrap();
        assert!(same_volume(dir.path(), dir.path()));
    }

    #[test]
    fn test_same_volume_child_of_existing_dir_is_true() {
        let dir = tempfile::tempdir().unwrap();
        let child = dir.path().join("not-yet-created");
        assert!(same_volume(dir.path(), &child));
    }

    #[cfg(windows)]
    #[test]
    fn test_same_volume_different_drive_letters_is_false() {
        assert!(!same_volume(Path::new("C:\\x"), Path::new("Z:\\x")));
    }

    #[test]
    fn test_storage_overview_response_field_contract() {
        let response = StorageOverviewResponse {
            total_docks: 1,
            total_repos: 2,
            total_sync_items: 3,
            program_data_size: 4,
            cache_size: 5,
            disk_total_bytes: 6,
            disk_used_bytes: 7,
            disk_available_bytes: 8,
            data_source: "snapshot".to_string(),
            data_dir_path: "/data".to_string(),
            cache_dir_path: "/cache".to_string(),
            last_snapshot_at: None,
            snapshot_age_seconds: None,
            days_until_full: None,
            snapshot_taken_at: None,
        };
        let v = serde_json::to_value(&response).unwrap();
        let obj = v.as_object().unwrap();
        let expected = [
            "total_docks",
            "total_repos",
            "total_sync_items",
            "program_data_size",
            "cache_size",
            "disk_total_bytes",
            "disk_used_bytes",
            "disk_available_bytes",
            "data_source",
            "data_dir_path",
            "cache_dir_path",
            "last_snapshot_at",
            "snapshot_age_seconds",
            "days_until_full",
            "snapshot_taken_at",
        ];
        assert_eq!(obj.len(), expected.len());
        for key in &expected {
            assert!(obj.contains_key(*key), "missing key {key}");
        }
        for key in [
            "total_docks",
            "total_repos",
            "total_sync_items",
            "program_data_size",
            "cache_size",
            "disk_total_bytes",
            "disk_used_bytes",
            "disk_available_bytes",
        ] {
            assert!(v[key].is_number(), "{key} should serialize as a number");
        }
        for key in ["data_source", "data_dir_path", "cache_dir_path"] {
            assert!(v[key].is_string(), "{key} should serialize as a string");
        }
        for key in [
            "last_snapshot_at",
            "snapshot_age_seconds",
            "days_until_full",
            "snapshot_taken_at",
        ] {
            assert!(v[key].is_null(), "{key} should serialize as null when None");
        }
    }
}
