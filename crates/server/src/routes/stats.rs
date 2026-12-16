use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    Json,
};
use chrono::{NaiveDate, Utc};
use repoharbor_core::error::DbError;
use repoharbor_core::models::{Dock, ItemFilter, RepoStorageSnapshot};
use repoharbor_core::paths;
use repoharbor_core::repository::{RepoStorageSnapshotRepository, StorageSnapshotRepository};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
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
    // The record is stored before the task starts, so the status endpoint
    // reports the scan as waiting as soon as this response is sent.
    crate::scan_progress::record_start(&state.scan_progress, &task_id);
    let snapshot_state = state.clone();
    let snapshot_broadcaster = state.event_broadcaster.clone();
    let scan_task_id = task_id.clone();
    crate::event_broadcaster::spawn_with_panic_recovery(
        task_id.clone(),
        String::new(),
        snapshot_broadcaster,
        async move {
            crate::snapshot::collect_snapshot(&snapshot_state, &scan_task_id).await;
        },
    );
    Ok((
        axum::http::StatusCode::ACCEPTED,
        Json(serde_json::json!({"status": "accepted", "task_id": task_id})),
    ))
}

/// `GET /api/stats/storage-snapshot`: the state of the disk scan, read from
/// memory. It never walks a directory, so it is safe to poll.
pub async fn get_storage_snapshot_status(
    State(state): State<Arc<AppState>>,
) -> Json<crate::scan_progress::ScanStatus> {
    Json(crate::scan_progress::status(&state.scan_progress))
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

/// Days a growth window's baseline may lie before its nominal start date, so
/// that weekends or holidays on which the app did not run still leave a row
/// to compare against.
const GROWTH_BASELINE_SLACK_DAYS: i64 = 3;

/// Length in days of the short growth window (serialized as `7d`).
const GROWTH_WINDOW_DAYS_7: i64 = 7;

/// Length in days of the long growth window (serialized as `30d`).
const GROWTH_WINDOW_DAYS_30: i64 = 30;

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
    /// Present only when the request asked for `with_growth=true`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub growth: Option<RepoGrowth>,
}

/// Growth of one "repository × dock" combination over one window, measured
/// between two daily snapshots.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RepoGrowthWindow {
    /// Size on the end date minus size on the start date, in bytes.
    pub delta: i64,
    /// `delta` as a percentage of the start size; `None` when the start size is 0.
    pub rate_pct: Option<f64>,
    /// Snapshot date the growth starts from.
    pub from_date: String,
    /// Snapshot date the growth ends on.
    pub to_date: String,
    /// End date minus start date, plus one.
    pub calendar_days: i64,
}

/// Growth of one "repository × dock" combination over the 7-day and 30-day
/// windows. A window is `None` ("insufficient data") when the combination has
/// no row on the latest snapshot day or no baseline row within the slack.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct RepoGrowth {
    #[serde(rename = "7d")]
    pub d7: Option<RepoGrowthWindow>,
    #[serde(rename = "30d")]
    pub d30: Option<RepoGrowthWindow>,
}

#[derive(Deserialize)]
pub struct StorageTopReposQuery {
    pub dock_id: Option<String>,
    pub limit: Option<String>,
    pub with_growth: Option<String>,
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

    let with_growth = match query.with_growth.as_deref() {
        None | Some("false") => false,
        Some("true") => true,
        Some(_) => {
            return Err(ApiError::BadRequest(
                "with_growth must be true or false".to_string(),
            ))
        }
    };

    let dock_id = query.dock_id.as_deref();
    let rows = state
        .sync_item_repo
        .get_storage_top_repos(dock_id, limit)
        .await?;

    // Only a growth-enabled request pays for reading the snapshot table.
    let growth_by_combo = if with_growth {
        load_repo_growth(state.repo_storage_snapshot_repo.as_ref(), dock_id).await
    } else {
        HashMap::new()
    };

    let items: Vec<StorageTopRepoItem> = rows
        .into_iter()
        .map(|r| {
            let growth = if with_growth {
                Some(
                    growth_by_combo
                        .get(&(r.repo_id.clone(), r.dock_id.clone()))
                        .cloned()
                        .unwrap_or_default(),
                )
            } else {
                None
            };
            StorageTopRepoItem {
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
                growth,
            }
        })
        .collect();

    Ok(Json(items))
}

/// Growth of every combination that has a snapshot row in the 30-day window
/// plus slack, keyed by `(repo_id, dock_id)`. The table is read at most
/// twice: once for its latest date and once for those rows.
///
/// An empty map means "no growth data". That is the normal result for an
/// empty table; a failed read is logged and mapped to the same result, so the
/// ranking still answers with `null` windows instead of failing.
async fn load_repo_growth(
    repo: &dyn RepoStorageSnapshotRepository,
    dock_id: Option<&str>,
) -> HashMap<(String, String), RepoGrowth> {
    let latest_date = match repo.latest_date().await {
        Ok(Some(date)) => date,
        Ok(None) => return HashMap::new(),
        Err(e) => {
            warn_growth_read_failure(dock_id, &e);
            return HashMap::new();
        }
    };
    let Ok(latest) = NaiveDate::parse_from_str(&latest_date, "%Y-%m-%d") else {
        return HashMap::new();
    };

    let from_date =
        latest - chrono::Duration::days(GROWTH_WINDOW_DAYS_30 - 1 + GROWTH_BASELINE_SLACK_DAYS);
    let from_date = from_date.format("%Y-%m-%d").to_string();
    match repo.query_range(&from_date, &latest_date).await {
        Ok(rows) => compute_repo_growth(&rows, &latest_date),
        Err(e) => {
            warn_growth_read_failure(dock_id, &e);
            HashMap::new()
        }
    }
}

/// Reports a failed read of the per-repository snapshots. The ranking keeps
/// working without the growth data, so this is a warning rather than an error.
fn warn_growth_read_failure(dock_id: Option<&str>, e: &DbError) {
    match dock_id {
        Some(dock_id) => tracing::warn!(
            error = %e,
            dock_id = %dock_id,
            "stats: failed to read per-repository storage snapshots"
        ),
        None => tracing::warn!(
            error = %e,
            "stats: failed to read per-repository storage snapshots"
        ),
    }
}

/// Growth of every combination in `rows` that has a row on `latest_date`,
/// keyed by `(repo_id, dock_id)`. `rows` may come in any order.
fn compute_repo_growth(
    rows: &[RepoStorageSnapshot],
    latest_date: &str,
) -> HashMap<(String, String), RepoGrowth> {
    let Ok(latest) = NaiveDate::parse_from_str(latest_date, "%Y-%m-%d") else {
        return HashMap::new();
    };

    let mut by_combo: HashMap<(&str, &str), Vec<&RepoStorageSnapshot>> = HashMap::new();
    for row in rows {
        by_combo
            .entry((row.repo_id.as_str(), row.dock_id.as_str()))
            .or_default()
            .push(row);
    }

    by_combo
        .into_iter()
        .map(|((repo_id, dock_id), mut combo_rows)| {
            combo_rows.sort_by_key(|row| row.snapshot_date.as_str());
            let growth = match combo_rows
                .iter()
                .find(|row| row.snapshot_date == latest_date)
            {
                Some(end) => RepoGrowth {
                    d7: compute_window(&combo_rows, latest, end, GROWTH_WINDOW_DAYS_7),
                    d30: compute_window(&combo_rows, latest, end, GROWTH_WINDOW_DAYS_30),
                },
                None => RepoGrowth::default(),
            };
            ((repo_id.to_string(), dock_id.to_string()), growth)
        })
        .collect()
}

/// Growth of one combination over the `window_days` days ending on `latest`.
/// `combo_rows` is the combination's rows sorted by date ascending and `end`
/// is its row on `latest`.
///
/// The baseline is the row dated within `[S - GROWTH_BASELINE_SLACK_DAYS,
/// D - 1]` that lies closest to the nominal start `S = D - (window_days - 1)`;
/// when two rows are equally close, the earlier one wins. `None` when no row
/// falls in that range.
fn compute_window(
    combo_rows: &[&RepoStorageSnapshot],
    latest: NaiveDate,
    end: &RepoStorageSnapshot,
    window_days: i64,
) -> Option<RepoGrowthWindow> {
    let nominal_start = latest - chrono::Duration::days(window_days - 1);
    let earliest = nominal_start - chrono::Duration::days(GROWTH_BASELINE_SLACK_DAYS);

    // Rows are sorted by date, so the last row before `nominal_start` and the
    // first row at or after it are the closest candidates on either side.
    let (mut before_start, mut at_or_after_start) = (None, None);
    for (row, date) in combo_rows.iter().filter_map(|row| {
        NaiveDate::parse_from_str(&row.snapshot_date, "%Y-%m-%d")
            .ok()
            .map(|date| (*row, date))
    }) {
        if !(earliest..latest).contains(&date) {
            continue;
        }
        if date < nominal_start {
            before_start = Some((row, date));
        } else {
            at_or_after_start = Some((row, date));
            break;
        }
    }

    let (base, base_date) = match (before_start, at_or_after_start) {
        (Some(before), Some(after)) => {
            if (nominal_start - before.1).num_days() <= (after.1 - nominal_start).num_days() {
                before
            } else {
                after
            }
        }
        (Some(base), None) | (None, Some(base)) => base,
        (None, None) => return None,
    };

    let delta = end.storage_size - base.storage_size;
    Some(RepoGrowthWindow {
        delta,
        rate_pct: (base.storage_size > 0).then(|| delta as f64 / base.storage_size as f64 * 100.0),
        from_date: base.snapshot_date.clone(),
        to_date: end.snapshot_date.clone(),
        calendar_days: (latest - base_date).num_days() + 1,
    })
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

    /// Latest snapshot day of the `compute_repo_growth` scenarios: a Friday.
    const LATEST_DATE: &str = "2026-12-18";

    fn snapshot_date(offset_from_latest: i64) -> String {
        let date = NaiveDate::from_ymd_opt(2026, 12, 18).unwrap()
            + chrono::Duration::days(offset_from_latest);
        date.format("%Y-%m-%d").to_string()
    }

    fn growth_row(date: &str, repo_id: &str, dock_id: &str, size: i64) -> RepoStorageSnapshot {
        RepoStorageSnapshot {
            id: 0,
            snapshot_date: date.to_string(),
            repo_id: repo_id.to_string(),
            dock_id: dock_id.to_string(),
            storage_size: size,
            source_size: 0,
            release_size: 0,
            created_at: String::new(),
        }
    }

    fn growth_of(rows: &[RepoStorageSnapshot], repo_id: &str, dock_id: &str) -> RepoGrowth {
        compute_repo_growth(rows, LATEST_DATE)
            .remove(&(repo_id.to_string(), dock_id.to_string()))
            .expect("the combination has rows")
    }

    /// `(delta, rate_pct, from_date, calendar_days)` of one window, or `None`
    /// when the window is missing.
    fn window_summary(
        window: &Option<RepoGrowthWindow>,
    ) -> Option<(i64, Option<f64>, String, i64)> {
        window
            .as_ref()
            .map(|w| (w.delta, w.rate_pct, w.from_date.clone(), w.calendar_days))
    }

    #[test]
    fn test_compute_repo_growth_takes_each_window_baseline_at_its_start() {
        // Rows arrive newest first to show the function does not rely on order.
        let rows: Vec<RepoStorageSnapshot> = (-40..=0)
            .rev()
            .map(|offset| {
                let size = match offset {
                    0 => 1500,
                    -6..=-1 => 1000,
                    _ => 500,
                };
                growth_row(&snapshot_date(offset), "repo-1", "dock-1", size)
            })
            .collect();

        let growth = growth_of(&rows, "repo-1", "dock-1");
        assert_eq!(
            window_summary(&growth.d7),
            Some((500, Some(50.0), snapshot_date(-6), 7))
        );
        assert_eq!(
            window_summary(&growth.d30),
            Some((1000, Some(200.0), snapshot_date(-29), 30))
        );
        assert_eq!(growth.d7.as_ref().unwrap().to_date, LATEST_DATE);
        assert_eq!(growth.d30.as_ref().unwrap().to_date, LATEST_DATE);
    }

    #[test]
    fn test_compute_repo_growth_skips_a_weekend_without_rows() {
        // 2026-12-18 is a Friday: rows on the working days of both weeks and
        // none on Saturday 12-12 and Sunday 12-13.
        let rows: Vec<RepoStorageSnapshot> = [-11, -10, -9, -8, -7, -4, -3, -2, -1, 0]
            .map(|offset| {
                growth_row(
                    &snapshot_date(offset),
                    "repo-1",
                    "dock-1",
                    if offset == 0 { 900 } else { 1000 },
                )
            })
            .into();

        let growth = growth_of(&rows, "repo-1", "dock-1");
        assert_eq!(
            window_summary(&growth.d7),
            Some((-100, Some(-10.0), snapshot_date(-7), 8)),
            "the baseline is the previous Friday"
        );
        assert_eq!(
            window_summary(&growth.d30),
            Some((-100, Some(-10.0), snapshot_date(-11), 12))
        );
    }

    #[test]
    fn test_compute_repo_growth_breaks_a_distance_tie_with_the_earlier_row() {
        // The nominal 7-day start (-6) has no row; -7 and -5 are equally close.
        let rows: Vec<RepoStorageSnapshot> = [-5, 0, -7]
            .map(|offset| growth_row(&snapshot_date(offset), "repo-1", "dock-1", 100))
            .into();

        let growth = growth_of(&rows, "repo-1", "dock-1");
        assert_eq!(
            window_summary(&growth.d7),
            Some((0, Some(0.0), snapshot_date(-7), 8))
        );
    }

    #[test]
    fn test_compute_repo_growth_starts_a_new_combination_at_its_earliest_row() {
        let rows: Vec<RepoStorageSnapshot> = [(-2, 0), (-1, 0), (0, 500)]
            .map(|(offset, size)| growth_row(&snapshot_date(offset), "repo-1", "dock-1", size))
            .into();

        let growth = growth_of(&rows, "repo-1", "dock-1");
        let expected = Some((500, None, snapshot_date(-2), 3));
        assert_eq!(window_summary(&growth.d7), expected);
        assert_eq!(window_summary(&growth.d30), expected);
    }

    #[test]
    fn test_compute_repo_growth_is_none_without_a_row_inside_the_slack() {
        let only_latest = [growth_row(LATEST_DATE, "repo-1", "dock-1", 100)];
        let growth = growth_of(&only_latest, "repo-1", "dock-1");
        assert_eq!(window_summary(&growth.d7), None);
        assert_eq!(window_summary(&growth.d30), None);

        // Four days before the 7-day start: too far for that window, but the
        // nearest row of the 30-day window.
        let before_short_window = [
            growth_row(&snapshot_date(-10), "repo-1", "dock-1", 100),
            growth_row(LATEST_DATE, "repo-1", "dock-1", 100),
        ];
        let growth = growth_of(&before_short_window, "repo-1", "dock-1");
        assert_eq!(window_summary(&growth.d7), None);
        assert_eq!(
            window_summary(&growth.d30),
            Some((0, Some(0.0), snapshot_date(-10), 11))
        );

        // Four days before the 30-day start: too far for both windows.
        let before_long_window = [
            growth_row(&snapshot_date(-33), "repo-1", "dock-1", 100),
            growth_row(LATEST_DATE, "repo-1", "dock-1", 100),
        ];
        let growth = growth_of(&before_long_window, "repo-1", "dock-1");
        assert_eq!(window_summary(&growth.d7), None);
        assert_eq!(window_summary(&growth.d30), None);
    }

    #[test]
    fn test_compute_repo_growth_keeps_combinations_apart() {
        let rows = [
            growth_row(&snapshot_date(-1), "repo-1", "dock-1", 1000),
            growth_row(LATEST_DATE, "repo-1", "dock-1", 1500),
            // No row on the latest day: no end point to measure from.
            growth_row(&snapshot_date(-1), "repo-1", "dock-2", 1000),
            // A different repository in the same dock.
            growth_row(LATEST_DATE, "repo-2", "dock-1", 999),
        ];

        let growth = compute_repo_growth(&rows, LATEST_DATE);
        assert_eq!(growth.len(), 3);
        let grown = &growth[&("repo-1".to_string(), "dock-1".to_string())];
        assert_eq!(
            window_summary(&grown.d7),
            Some((500, Some(50.0), snapshot_date(-1), 2))
        );
        assert_eq!(
            window_summary(&grown.d30),
            Some((500, Some(50.0), snapshot_date(-1), 2))
        );
        for key in [
            ("repo-1".to_string(), "dock-2".to_string()),
            ("repo-2".to_string(), "dock-1".to_string()),
        ] {
            assert_eq!(growth[&key], RepoGrowth::default(), "{key:?}");
        }
    }

    #[test]
    fn test_compute_repo_growth_ignores_an_unparseable_latest_date() {
        let rows = [growth_row(LATEST_DATE, "repo-1", "dock-1", 100)];
        assert!(compute_repo_growth(&rows, "not-a-date").is_empty());
    }

    #[test]
    fn test_storage_top_repo_item_growth_field_contract() {
        fn item(growth: Option<RepoGrowth>) -> StorageTopRepoItem {
            StorageTopRepoItem {
                repo_id: "r".to_string(),
                repo_name: "n".to_string(),
                repo_owner: "o".to_string(),
                dock_id: "d".to_string(),
                dock_name: "dn".to_string(),
                platform: "github".to_string(),
                storage_size: 1,
                sync_items_count: 1,
                source_count: 1,
                release_count: 0,
                growth,
            }
        }
        let legacy = [
            "repo_id",
            "repo_name",
            "repo_owner",
            "dock_id",
            "dock_name",
            "platform",
            "storage_size",
            "sync_items_count",
            "source_count",
            "release_count",
        ];
        let window = RepoGrowthWindow {
            delta: 500,
            rate_pct: Some(50.0),
            from_date: "2026-12-17".to_string(),
            to_date: "2026-12-18".to_string(),
            calendar_days: 2,
        };

        // Without growth the ten legacy fields serialize exactly as before.
        let without = serde_json::to_value(item(None)).unwrap();
        let without = without.as_object().unwrap();
        assert_eq!(without.len(), legacy.len());
        for key in legacy {
            assert!(without.contains_key(key), "missing key {key}");
        }

        let with = serde_json::to_value(item(Some(RepoGrowth {
            d7: Some(window.clone()),
            d30: None,
        })))
        .unwrap();
        assert_eq!(with.as_object().unwrap().len(), legacy.len() + 1);
        assert_eq!(
            with["growth"],
            serde_json::json!({
                "7d": {
                    "delta": 500,
                    "rate_pct": 50.0,
                    "from_date": "2026-12-17",
                    "to_date": "2026-12-18",
                    "calendar_days": 2
                },
                "30d": null
            })
        );

        let empty = serde_json::to_value(item(Some(RepoGrowth::default()))).unwrap();
        assert_eq!(
            empty["growth"],
            serde_json::json!({ "7d": null, "30d": null })
        );

        let mut from_nothing = window.clone();
        from_nothing.rate_pct = None;
        let from_nothing = serde_json::to_value(item(Some(RepoGrowth {
            d7: Some(from_nothing),
            d30: None,
        })))
        .unwrap();
        assert!(from_nothing["growth"]["7d"]["rate_pct"].is_null());
    }
}
