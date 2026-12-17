use crate::event_broadcaster::EventBroadcaster;
use crate::scan_progress::{self, ScanOutcomeGuard};
use crate::state::AppState;
use repoharbor_core::disk_space::DiskUsage;
use repoharbor_core::models::{Dock, RepoStorageSnapshot, StorageSnapshot, StorageStatsCache};
use repoharbor_core::paths;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

/// A dock size enumeration: `(files, bytes)` under the dock's root path.
type DockEnumeration = (u64, u64);

/// The consumer of a size enumeration; it names the entities in the log line
/// of a failure.
#[derive(Clone, Copy)]
enum EnumerationFor<'a> {
    /// A dock root, measured for the storage snapshot that runs as `task_id`.
    SnapshotDock { task_id: &'a str, dock_id: &'a str },
    /// The data and cache directories, measured for the statistics cache.
    StatsCache,
    /// The disk holding the data directory, read for the statistics cache.
    StatsCacheDisk,
}

impl EnumerationFor<'_> {
    /// Logs an enumeration that panicked or was cancelled — no measurement
    /// exists — and returns the text that describes the failure.
    fn report_failure(self, error: &tokio::task::JoinError) -> String {
        match self {
            Self::SnapshotDock { task_id, dock_id } => {
                tracing::error!(
                    task_id = %task_id,
                    dock_id = %dock_id,
                    panicked = error.is_panic(),
                    error = %error,
                    "snapshot: dock size enumeration failed, aborting collection"
                );
                format!("the size of dock {dock_id} could not be measured ({error})")
            }
            Self::StatsCache => {
                tracing::error!(
                    panicked = error.is_panic(),
                    error = %error,
                    "stats_cache: directory size enumeration failed, skipping the cache update"
                );
                format!("the data and cache directories could not be measured ({error})")
            }
            Self::StatsCacheDisk => {
                tracing::error!(
                    panicked = error.is_panic(),
                    error = %error,
                    "stats_cache: disk usage measurement failed, skipping the cache update"
                );
                format!("the usage of the data disk could not be measured ({error})")
            }
        }
    }
}

/// Settles a blocking size enumeration.
///
/// `Ok` passes the measurement through. A `JoinError` means the enumeration
/// panicked or was cancelled, so no measurement exists: the failure is logged
/// for `purpose` and the text that describes it is returned for the caller to
/// drop the round with. The error must never be turned into a number — zeros
/// would be stored as real sizes and read as "nothing is used".
fn settle_enumeration<T>(
    purpose: EnumerationFor<'_>,
    result: Result<T, tokio::task::JoinError>,
) -> Result<T, String> {
    match result {
        Ok(measured) => Ok(measured),
        Err(e) => Err(purpose.report_failure(&e)),
    }
}

/// Reads the usage of the disk that holds the data directory for the
/// statistics cache.
///
/// `Ok` is a measurement with a capacity. The text of an `Err` describes a
/// measurement that does not exist — the blocking task panicked or was
/// cancelled, or the capacity of the disk could not be read — so the caller
/// drops the round with it instead of caching zeros.
async fn measure_data_disk_usage(data_dir: PathBuf) -> Result<DiskUsage, String> {
    let measured = settle_enumeration(
        EnumerationFor::StatsCacheDisk,
        tokio::task::spawn_blocking(move || repoharbor_core::disk_space::get_disk_usage(&data_dir))
            .await,
    )?;
    disk_usage_with_capacity(measured)
}

/// Passes a disk usage that carries a capacity through.
///
/// [`repoharbor_core::disk_space::get_disk_usage`] reports a failed capacity
/// query as zeros, and no disk is 0 bytes large: such a reading is no
/// measurement, so it is logged and rejected for the caller to drop the
/// round with. Zeros would be cached as a disk without space.
fn disk_usage_with_capacity(usage: DiskUsage) -> Result<DiskUsage, String> {
    if usage.total_bytes > 0 {
        return Ok(usage);
    }
    tracing::error!(
        available_bytes = %usage.available_bytes,
        "stats_cache: disk usage of the data directory reported no capacity, skipping the cache update"
    );
    Err(
        "the usage of the data disk could not be measured (its capacity was not reported)"
            .to_string(),
    )
}

/// Tells the storage page that the snapshot round was aborted without a
/// snapshot, so a scan started there ends instead of staying "in progress"
/// until the page is reloaded. The abort is announced as the `sync_failed`
/// event of the pseudo item `snapshot`, the item its progress and completion
/// events already use.
fn announce_aborted_snapshot(broadcaster: &EventBroadcaster, dock_id: &str, reason: &str) {
    broadcaster.broadcast_sync_failed(
        dock_id,
        "snapshot",
        "snapshot",
        &format!("storage snapshot aborted: {reason}"),
    );
}

/// How a disk scan measures one dock folder: walks `root`, reports the samples
/// of the walk to `on_progress` and stops when it returns `false`. Every scan
/// uses [`paths::count_files_and_size_with_progress`]; tests substitute a walk
/// that fails.
pub type DockWalk = fn(
    root: &Path,
    on_progress: &mut dyn FnMut(paths::WalkProgress<'_>) -> bool,
) -> paths::WalkResult;

/// Measures every dock folder, writes the storage snapshot and reports the scan
/// under `task_id`: its progress and its outcome on the event stream, and its
/// record for the status endpoint.
pub async fn collect_snapshot(state: &AppState, task_id: &str) {
    collect_snapshot_with(state, task_id, paths::count_files_and_size_with_progress).await;
}

/// [`collect_snapshot`], measuring every dock folder with `walk` instead of
/// the directory walk.
pub async fn collect_snapshot_with(state: &AppState, task_id: &str, walk: DockWalk) {
    let _guard = SnapshotGuard::new(state);
    let mut scan = ScanOutcomeGuard::begin(state, task_id);

    if state.shutdown_flag.load(Ordering::SeqCst) {
        return;
    }

    let timeout_result = tokio::time::timeout(Duration::from_secs(300), async {
        loop {
            if state.task_manager.running_count().await == 0 {
                break;
            }
            if state.shutdown_flag.load(Ordering::SeqCst) {
                break;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    })
    .await;

    if timeout_result.is_err() {
        tracing::warn!("snapshot: timed out waiting for running tasks, proceeding with collection");
    }

    if state.shutdown_flag.load(Ordering::SeqCst) {
        return;
    }

    let docks = match state.dock_repo.list().await {
        Ok(d) => d,
        Err(e) => {
            tracing::error!(task_id = %task_id, error = %e, "snapshot: failed to list docks");
            let reason = format!("the docks could not be listed ({e})");
            announce_aborted_snapshot(&state.event_broadcaster, "", &reason);
            scan.finish_failed(
                scan_progress::error_code::LIST_DOCKS_FAILED,
                &reason,
                None,
                0.0,
            );
            return;
        }
    };

    let total_docks = docks.len() as u64;
    let snapshot_start = std::time::Instant::now();
    state
        .event_broadcaster
        .broadcast_sync_progress("", "snapshot", "snapshot", 0, total_docks);

    // The previous snapshots tell how much there is to measure. The estimate
    // only serves the progress percentage; no stored number is derived from it.
    let total_bytes_expected = expected_total_bytes(state, task_id, &docks).await;
    scan.enter_scanning(total_docks, total_bytes_expected, snapshot_start);

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let now_str = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

    let mut global_dock_path_size: i64 = 0;
    let mut global_sync_items_size: i64 = 0;
    let mut global_source_size: i64 = 0;
    let mut global_release_size: i64 = 0;
    let mut global_files_count: i64 = 0;
    let mut global_sync_items_count: i32 = 0;

    // Every dock is measured before anything is written: a failed enumeration
    // aborts the round here, so the previous snapshot stays whole instead of
    // being replaced by a mix of new rows and stale ones.
    let mut measurements: Vec<DockEnumeration> = Vec::with_capacity(docks.len());
    for (i, dock) in docks.iter().enumerate() {
        if state.shutdown_flag.load(Ordering::SeqCst) {
            return;
        }

        let dock_path = PathBuf::from(&dock.root_path);
        let mut progress = scan.enter_dock(dock, i as u64);
        let shutdown_flag = state.shutdown_flag.clone();
        let enumeration = tokio::task::spawn_blocking(move || {
            walk(&dock_path, &mut |sample| {
                // Stopping the walk answers the service shutting down; a scan
                // cannot be cancelled by the user.
                if shutdown_flag.load(Ordering::SeqCst) {
                    return false;
                }
                progress.on_progress(sample);
                true
            })
        })
        .await;
        // A walk stopped by the shutdown measured only part of the dock.
        if state.shutdown_flag.load(Ordering::SeqCst) {
            return;
        }
        // A panicked or cancelled enumeration yields no measurement: abort the
        // round so the previous snapshot stays instead of a 0-byte one, and
        // tell the page that the scan ended without a result.
        let measured = match settle_enumeration(
            EnumerationFor::SnapshotDock {
                task_id,
                dock_id: &dock.id,
            },
            enumeration,
        ) {
            Ok(measured) => measured,
            Err(reason) => {
                abort_round_for_dock(
                    state,
                    &mut scan,
                    &reason,
                    &dock.id,
                    snapshot_start.elapsed().as_secs_f64(),
                );
                return;
            }
        };
        // A dock folder that cannot be read at all — it is missing, cannot be
        // listed or lies on a disk that is not mounted — yields no measurement
        // either. Recording its 0 files and 0 bytes would read as "nothing is
        // used", so the round aborts the same way instead.
        if measured.root_unreadable {
            let detail = measured
                .last_error
                .as_deref()
                .unwrap_or("the folder could not be read");
            tracing::error!(
                task_id = %task_id,
                dock_id = %dock.id,
                error = %detail,
                "snapshot: dock folder could not be read, aborting collection"
            );
            let reason = format!(
                "the folder of dock {} could not be read ({detail})",
                dock.id
            );
            abort_round_for_dock(
                state,
                &mut scan,
                &reason,
                &dock.id,
                snapshot_start.elapsed().as_secs_f64(),
            );
            return;
        }
        measurements.push((measured.files_count, measured.total_size));
        scan.dock_measured(&measured);

        state.event_broadcaster.broadcast_sync_progress(
            &dock.id,
            "snapshot",
            "snapshot",
            (i + 1) as u64,
            total_docks,
        );
    }

    scan.enter_finalizing();

    // Every dock was measured, so the round can be written for all of them.
    for (dock, (files_count, total_size)) in docks.iter().zip(measurements.iter().copied()) {
        if state.shutdown_flag.load(Ordering::SeqCst) {
            return;
        }

        let sync_items_count = state
            .sync_item_repo
            .count_by_dock(&dock.id)
            .await
            .unwrap_or(0);
        let breakdown = state
            .sync_item_repo
            .get_storage_breakdown(Some(&dock.id))
            .await
            .unwrap_or(repoharbor_core::models::StorageBreakdown {
                total_size: 0,
                source_size: 0,
                release_size: 0,
                source_count: 0,
                release_count: 0,
            });

        let sync_items_size = breakdown.source_size + breakdown.release_size;

        global_dock_path_size += total_size as i64;
        global_sync_items_size += sync_items_size;
        global_source_size += breakdown.source_size;
        global_release_size += breakdown.release_size;
        global_files_count += files_count as i64;
        global_sync_items_count += sync_items_count as i32;

        let snapshot = StorageSnapshot {
            id: 0,
            dock_id: Some(dock.id.clone()),
            snapshot_date: today.clone(),
            dock_path_size: total_size as i64,
            sync_items_size,
            source_size: breakdown.source_size,
            release_size: breakdown.release_size,
            files_count: files_count as i64,
            sync_items_count: sync_items_count as i32,
            created_at: now_str.clone(),
        };

        if let Err(e) = state.storage_snapshot_repo.upsert(snapshot).await {
            tracing::error!(
                dock_id = %dock.id,
                error = %e,
                "snapshot: failed to upsert snapshot"
            );
        }
    }

    if state.shutdown_flag.load(Ordering::SeqCst) {
        return;
    }

    let global_snapshot = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: global_dock_path_size,
        sync_items_size: global_sync_items_size,
        source_size: global_source_size,
        release_size: global_release_size,
        files_count: global_files_count,
        sync_items_count: global_sync_items_count,
        created_at: now_str.clone(),
    };

    if let Err(e) = state.storage_snapshot_repo.upsert(global_snapshot).await {
        tracing::error!(error = %e, "snapshot: failed to upsert global snapshot");
    }

    collect_repo_snapshot(state).await;

    let cutoff_date = (chrono::Utc::now().date_naive() - chrono::Duration::days(90))
        .format("%Y-%m-%d")
        .to_string();
    if let Err(e) = state
        .storage_snapshot_repo
        .delete_before_date(&cutoff_date)
        .await
    {
        tracing::warn!(error = %e, "snapshot: failed to cleanup old snapshots");
    }

    *state
        .last_snapshot_at
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());

    let duration_secs = snapshot_start.elapsed().as_secs_f64();
    scan.finish_success(duration_secs);
    state
        .event_broadcaster
        .broadcast_sync_completed("", "snapshot", "snapshot", duration_secs);
}

/// Ends the round for the dock `dock_id`, whose measurement failed for `reason`:
/// nothing is written, so the previous snapshot stays, and the page learns
/// that the scan ended without a result.
fn abort_round_for_dock(
    state: &AppState,
    scan: &mut ScanOutcomeGuard<'_>,
    reason: &str,
    dock_id: &str,
    elapsed_secs: f64,
) {
    announce_aborted_snapshot(&state.event_broadcaster, dock_id, reason);
    scan.finish_failed(
        scan_progress::error_code::WALK_FAILED,
        reason,
        Some(dock_id),
        elapsed_secs,
    );
}

/// The size a scan expects to measure: the latest stored snapshot size of
/// every dock added up. `None` when a dock has no snapshot yet or its
/// snapshot cannot be read; the scan then reports no estimate.
async fn expected_total_bytes(state: &AppState, task_id: &str, docks: &[Dock]) -> Option<u64> {
    let mut total = 0u64;
    for dock in docks {
        match state
            .storage_snapshot_repo
            .latest_snapshot(Some(&dock.id))
            .await
        {
            Ok(Some(snapshot)) => {
                total = total.saturating_add(snapshot.dock_path_size.max(0) as u64);
            }
            Ok(None) => return None,
            Err(e) => {
                tracing::warn!(
                    task_id = %task_id,
                    dock_id = %dock.id,
                    error = %e,
                    "snapshot: failed to read the latest snapshot of a dock, reporting no size estimate"
                );
                return None;
            }
        }
    }
    Some(total)
}

/// Records one row per repository-and-dock combination for the current UTC
/// day in `repo_storage_snapshots`. Reads the database only: every size is
/// the summed `storage_size` of the combination's sync items, the same
/// figure the storage ranking reports, so the two never disagree.
pub async fn collect_repo_snapshot(state: &AppState) {
    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let now_str = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

    let breakdown = match state
        .sync_item_repo
        .get_storage_breakdown_by_dock_repo(None)
        .await
    {
        Ok(breakdown) => breakdown,
        Err(e) => {
            tracing::warn!(
                error = %e,
                snapshot_date = %today,
                "snapshot: failed to load per-repository sizes"
            );
            return;
        }
    };

    let rows: Vec<RepoStorageSnapshot> = breakdown
        .into_iter()
        .map(|item| RepoStorageSnapshot {
            id: 0,
            snapshot_date: today.clone(),
            repo_id: item.repo_id,
            dock_id: item.dock_id,
            storage_size: item.total_size,
            source_size: item.source_size,
            release_size: item.release_size,
            created_at: now_str.clone(),
        })
        .collect();
    let row_count = rows.len();

    // Replacing the whole day keeps one row per combination and drops the
    // combinations whose sync items were all removed or moved. A failed
    // write rolls back, so the day keeps the rows of the previous round.
    if let Err(e) = state
        .repo_storage_snapshot_repo
        .replace_date(&today, rows)
        .await
    {
        tracing::warn!(
            error = %e,
            snapshot_date = %today,
            row_count = row_count,
            "snapshot: failed to write per-repository snapshot"
        );
    }

    let cutoff_date = (chrono::Utc::now().date_naive() - chrono::Duration::days(90))
        .format("%Y-%m-%d")
        .to_string();
    if let Err(e) = state
        .repo_storage_snapshot_repo
        .delete_before_date(&cutoff_date)
        .await
    {
        tracing::warn!(
            error = %e,
            "snapshot: failed to cleanup old per-repository snapshots"
        );
    }
}

async fn try_collect_snapshot(state: &AppState) {
    let acquired = state
        .snapshot_in_progress
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok();
    if !acquired {
        tracing::info!("snapshot: already in progress, skipping scheduled collection");
        return;
    }
    // A scheduled collection reports under its own task id, like a triggered one.
    let task_id = uuid::Uuid::new_v4().to_string();
    collect_snapshot(state, &task_id).await;
}

/// Decides whether the snapshot task should collect right after startup:
/// `true` when no snapshot exists yet (`latest_date` is `None`) or when the
/// newest one predates `today`, so a day on which the application was not
/// running at midnight still gets its snapshot. Both dates are `YYYY-MM-DD`
/// strings, which compare like the dates they encode.
pub fn should_collect_at_startup(latest_date: Option<&str>, today: &str) -> bool {
    latest_date.is_none_or(|latest| latest < today)
}

/// Startup check of the snapshot task: collects a disk snapshot when the
/// newest stored one predates today (UTC) and leaves the daily schedule to
/// the caller. The newest date is read from the global rows because every
/// collection writes its global row last, so that date tells whether a
/// collection completed that day. An unreadable newest date counts as "no
/// snapshot": the most a failed read costs is one redundant collection.
pub async fn collect_snapshot_at_startup(state: &AppState) {
    let latest_date = match state.storage_snapshot_repo.latest_snapshot(None).await {
        Ok(latest) => latest.map(|snapshot| snapshot.snapshot_date),
        Err(e) => {
            tracing::warn!(error = %e, "snapshot: failed to read the latest snapshot date");
            None
        }
    };
    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    if should_collect_at_startup(latest_date.as_deref(), &today) {
        try_collect_snapshot(state).await;
    }
}

pub async fn spawn_snapshot_task(
    state: Arc<AppState>,
    shutdown_flag: Arc<std::sync::atomic::AtomicBool>,
    is_paused: Arc<std::sync::atomic::AtomicBool>,
) {
    // An application that is not running at midnight would never record the
    // current day, so the first collection happens shortly after startup
    // whenever the newest snapshot predates today.
    tokio::select! {
        _ = tokio::time::sleep(Duration::from_secs(30)) => {}
        _ = wait_for_shutdown_or_pause(&shutdown_flag, &is_paused) => { return; }
    }
    collect_snapshot_at_startup(&state).await;

    let now = chrono::Utc::now();
    let next_date = now.date_naive().succ_opt().unwrap_or(now.date_naive());
    let next_midnight = next_date
        .and_hms_opt(0, 0, 0)
        .expect("midnight (00:00:00) is always a valid time")
        .and_utc();
    let duration_until_midnight = next_midnight - now;

    tokio::select! {
        _ = tokio::time::sleep(duration_until_midnight.to_std().unwrap_or(Duration::from_secs(86400))) => {}
        _ = wait_for_shutdown_or_pause(&shutdown_flag, &is_paused) => { return; }
    }
    try_collect_snapshot(&state).await;

    let mut interval = tokio::time::interval(Duration::from_secs(86400));
    interval.tick().await;

    loop {
        tokio::select! {
            _ = interval.tick() => {
                if shutdown_flag.load(Ordering::SeqCst) {
                    break;
                }
                if is_paused.load(Ordering::SeqCst) {
                    return;
                }
                try_collect_snapshot(&state).await;
            }
            _ = wait_for_shutdown_or_pause(&shutdown_flag, &is_paused) => {
                tracing::info!("snapshot: task exiting due to pause");
                return;
            }
        }
    }
}

async fn wait_for_shutdown_or_pause(
    flag: &Arc<std::sync::atomic::AtomicBool>,
    is_paused: &Arc<std::sync::atomic::AtomicBool>,
) -> bool {
    loop {
        if flag.load(Ordering::SeqCst) {
            return true;
        }
        if is_paused.load(Ordering::SeqCst) {
            return false;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

struct SnapshotGuard<'a> {
    state: &'a AppState,
}

impl<'a> SnapshotGuard<'a> {
    fn new(state: &'a AppState) -> Self {
        Self { state }
    }
}

impl<'a> Drop for SnapshotGuard<'a> {
    fn drop(&mut self) {
        self.state
            .snapshot_in_progress
            .store(false, Ordering::SeqCst);
    }
}

pub async fn collect_stats_cache(state: &AppState) {
    if state.shutdown_flag.load(Ordering::SeqCst) {
        return;
    }
    if state.is_paused.load(Ordering::SeqCst) {
        return;
    }

    let now_str = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

    let docks = state.dock_repo.list().await.unwrap_or_else(|e| {
        tracing::warn!(error = %e, "stats_cache: failed to list docks");
        Vec::new()
    });
    let total_docks = docks.len() as i32;
    let total_repos = state
        .git_repo
        .list()
        .await
        .unwrap_or_else(|e| {
            tracing::warn!(error = %e, "stats_cache: failed to list repos");
            Vec::new()
        })
        .len() as i32;

    let mut total_sync_items = 0i64;
    let mut global_source_size = 0i64;
    let mut global_release_size = 0i64;
    for dock in &docks {
        if state.shutdown_flag.load(Ordering::SeqCst) {
            return;
        }
        let count = state
            .sync_item_repo
            .count_by_dock(&dock.id)
            .await
            .unwrap_or_else(|e| {
                tracing::warn!(dock_id = %dock.id, error = %e, "stats_cache: failed to count items");
                0
            });
        total_sync_items += count;
        let breakdown = state
            .sync_item_repo
            .get_storage_breakdown(Some(&dock.id))
            .await
            .unwrap_or_else(|e| {
                tracing::warn!(dock_id = %dock.id, error = %e, "stats_cache: failed to get storage breakdown");
                repoharbor_core::models::StorageBreakdown {
                    total_size: 0,
                    source_size: 0,
                    release_size: 0,
                    source_count: 0,
                    release_count: 0,
                }
            });
        global_source_size += breakdown.source_size;
        global_release_size += breakdown.release_size;
    }
    let global_sync_items_size = global_source_size + global_release_size;

    let snapshots = state
        .storage_snapshot_repo
        .query_trend(30, None)
        .await
        .unwrap_or_else(|e| {
            tracing::warn!(error = %e, "stats_cache: failed to query trend");
            Vec::new()
        });
    let dock_path_size = snapshots.last().map(|s| s.dock_path_size).unwrap_or(0);

    let cache_dir = state
        .cache_dir
        .read()
        .unwrap_or_else(|e| {
            tracing::warn!("snapshot: cache_dir RwLock poisoned, recovering");
            e.into_inner()
        })
        .clone();
    let data_dir = state.data_dir.clone();
    let sizes = tokio::task::spawn_blocking(move || {
        let data_size = paths::count_files_and_size_unbounded(&data_dir).1;
        let cache = paths::count_files_and_size_unbounded(&cache_dir).1;
        (data_size.saturating_sub(cache) as i64, cache as i64)
    })
    .await;
    // Without a measurement there is no update: skipping the round keeps the
    // previous cache row instead of storing 0 bytes of program data and cache.
    let Ok((program_data_size, cache_size)) = settle_enumeration(EnumerationFor::StatsCache, sizes)
    else {
        return;
    };

    // The same holds for the usage of the data disk: without a measurement
    // the round is dropped, so the previous cache row keeps its figures
    // instead of a total of 0 bytes.
    let Ok(disk_usage) = measure_data_disk_usage(state.data_dir.clone()).await else {
        return;
    };

    let cache = StorageStatsCache {
        cache_size,
        program_data_size,
        source_size: global_source_size,
        release_size: global_release_size,
        sync_items_size: global_sync_items_size,
        dock_path_size,
        total_docks,
        total_repos,
        total_sync_items,
        disk_total_bytes: disk_usage.total_bytes as i64,
        disk_used_bytes: disk_usage.used_bytes as i64,
        disk_available_bytes: disk_usage.available_bytes as i64,
        data_dir_path: state.data_dir.to_string_lossy().to_string(),
        cache_dir_path: {
            let cd = state.cache_dir.read().unwrap_or_else(|e| {
                tracing::warn!("snapshot: cache_dir RwLock poisoned, recovering");
                e.into_inner()
            });
            cd.to_string_lossy().to_string()
        },
        collected_at: now_str,
    };

    if let Err(e) = state.storage_stats_cache_repo.upsert(cache).await {
        tracing::error!(error = %e, "stats_cache: failed to upsert");
    }

    let cutoff_90d = (chrono::Utc::now().date_naive() - chrono::Duration::days(90))
        .format("%Y-%m-%d")
        .to_string();
    if let Err(e) = state
        .storage_snapshot_repo
        .delete_before_date(&cutoff_90d)
        .await
    {
        tracing::warn!(error = %e, "stats_cache: failed to cleanup old snapshots");
    }

    let cutoff_24h = (chrono::Utc::now() - chrono::Duration::hours(24))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();
    if let Err(e) = state
        .storage_stats_cache_repo
        .delete_before(&cutoff_24h)
        .await
    {
        tracing::warn!(error = %e, "stats_cache: failed to cleanup old cache rows");
    }

    // A manual disk scan is writing the day's rows at this moment; a second
    // writer would only make one of the two transactions fail.
    if state.snapshot_in_progress.load(Ordering::SeqCst) {
        tracing::debug!("stats_cache: skipped per-repository snapshot, a disk scan is in progress");
    } else {
        collect_repo_snapshot(state).await;
    }

    tracing::debug!("stats_cache: collected and cached storage stats");
}

pub async fn spawn_stats_cache_task(
    state: Arc<AppState>,
    shutdown_flag: Arc<std::sync::atomic::AtomicBool>,
    is_paused: Arc<std::sync::atomic::AtomicBool>,
) {
    tokio::select! {
        _ = tokio::time::sleep(Duration::from_secs(5)) => {}
        _ = wait_for_shutdown_or_pause(&shutdown_flag, &is_paused) => { return; }
    }
    collect_stats_cache(&state).await;

    let mut interval = tokio::time::interval(Duration::from_secs(1800));
    interval.tick().await;

    loop {
        tokio::select! {
            _ = interval.tick() => {
                if shutdown_flag.load(Ordering::SeqCst) {
                    break;
                }
                if is_paused.load(Ordering::SeqCst) {
                    return;
                }
                collect_stats_cache(&state).await;
            }
            _ = wait_for_shutdown_or_pause(&shutdown_flag, &is_paused) => {
                tracing::info!("stats_cache: task exiting due to pause");
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io;
    use std::sync::{Arc, Mutex};

    /// Collects what the code under test logs while a test runs.
    #[derive(Clone, Default)]
    struct LogBuffer(Arc<Mutex<Vec<u8>>>);

    impl io::Write for LogBuffer {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl LogBuffer {
        fn text(&self) -> String {
            String::from_utf8_lossy(&self.0.lock().unwrap()).into_owned()
        }
    }

    /// Runs `work` with every `error!` it emits on this thread captured, so a
    /// test can read the log the settlement wrote.
    fn capturing_errors<T>(work: impl FnOnce() -> T) -> (String, T) {
        let buffer = LogBuffer::default();
        let subscriber = tracing_subscriber::fmt()
            .with_ansi(false)
            .with_max_level(tracing::Level::ERROR)
            .with_writer({
                let buffer = buffer.clone();
                move || buffer.clone()
            })
            .finish();
        let output = tracing::subscriber::with_default(subscriber, work);
        (buffer.text(), output)
    }

    /// The `JoinError` a blocking task leaves behind when it panics: the same
    /// failure the snapshot loop sees when an enumeration thread dies.
    fn panicked_enumeration() -> tokio::task::JoinError {
        tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("test runtime must build")
            .block_on(async {
                tokio::task::spawn_blocking(|| panic!("injected enumeration panic")).await
            })
            .expect_err("a panicked blocking task must not return a value")
    }

    #[test]
    fn settle_enumeration_keeps_a_successful_measurement() {
        let (log, outcome) = capturing_errors(|| {
            settle_enumeration(
                EnumerationFor::SnapshotDock {
                    task_id: "task-1",
                    dock_id: "dock-1",
                },
                Ok((7, 4096)),
            )
        });

        assert_eq!(outcome, Ok((7, 4096)));
        assert!(
            log.is_empty(),
            "a successful enumeration must not log, log: {log}"
        );
    }

    #[test]
    fn settle_enumeration_logs_a_panicked_dock_measurement_and_yields_no_number() {
        let join_error = panicked_enumeration();
        assert!(join_error.is_panic());
        let failed: Result<DockEnumeration, tokio::task::JoinError> = Err(join_error);

        let (log, outcome) = capturing_errors(|| {
            settle_enumeration(
                EnumerationFor::SnapshotDock {
                    task_id: "task-1",
                    dock_id: "dock-1",
                },
                failed,
            )
        });

        // Nothing stands in for the failed measurement: the caller gets the
        // text that explains the abort instead.
        let reason = outcome.expect_err("a failed enumeration must not yield a measurement");
        assert!(reason.contains("dock-1"), "reason: {reason}");
        assert!(
            reason.contains("injected enumeration panic"),
            "reason: {reason}"
        );
        assert!(log.contains("ERROR"), "log: {log}");
        assert!(
            log.contains("snapshot: dock size enumeration failed, aborting collection"),
            "log: {log}"
        );
        assert!(log.contains("task_id=task-1"), "log: {log}");
        assert!(log.contains("dock_id=dock-1"), "log: {log}");
        assert!(log.contains("panicked=true"), "log: {log}");
        assert!(log.contains("injected enumeration panic"), "log: {log}");
    }

    #[test]
    fn settle_enumeration_logs_a_cancelled_dock_measurement_and_yields_no_number() {
        // A task aborted before it first runs fails with a cancellation, the
        // other way a `spawn_blocking` handle can come back as `Err`.
        let join_error = tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("test runtime must build")
            .block_on(async {
                let handle = tokio::spawn(std::future::pending::<DockEnumeration>());
                handle.abort();
                handle
                    .await
                    .expect_err("an aborted task must not return a value")
            });
        assert!(join_error.is_cancelled());
        let failed: Result<DockEnumeration, tokio::task::JoinError> = Err(join_error);

        let (log, outcome) = capturing_errors(|| {
            settle_enumeration(
                EnumerationFor::SnapshotDock {
                    task_id: "task-2",
                    dock_id: "dock-2",
                },
                failed,
            )
        });

        let reason = outcome.expect_err("a cancelled enumeration must not yield a measurement");
        assert!(reason.contains("dock-2"), "reason: {reason}");
        assert!(
            log.contains("snapshot: dock size enumeration failed, aborting collection"),
            "log: {log}"
        );
        assert!(log.contains("task_id=task-2"), "log: {log}");
        assert!(log.contains("dock_id=dock-2"), "log: {log}");
        assert!(log.contains("panicked=false"), "log: {log}");
    }

    #[test]
    fn settle_enumeration_keeps_a_successful_stats_cache_measurement() {
        let (log, outcome) =
            capturing_errors(|| settle_enumeration(EnumerationFor::StatsCache, Ok((128, 256))));

        assert_eq!(outcome, Ok((128, 256)));
        assert!(
            log.is_empty(),
            "a successful enumeration must not log, log: {log}"
        );
    }

    #[test]
    fn settle_enumeration_logs_a_failed_stats_cache_measurement_and_yields_no_number() {
        let join_error = panicked_enumeration();
        let failed: Result<(i64, i64), tokio::task::JoinError> = Err(join_error);

        let (log, outcome) =
            capturing_errors(|| settle_enumeration(EnumerationFor::StatsCache, failed));

        // The round is dropped, so the previous cache row survives.
        let reason = outcome.expect_err("a failed enumeration must not yield a measurement");
        assert!(
            reason.contains("injected enumeration panic"),
            "reason: {reason}"
        );
        assert!(
            log.contains(
                "stats_cache: directory size enumeration failed, skipping the cache update"
            ),
            "log: {log}"
        );
        assert!(log.contains("panicked=true"), "log: {log}");
        assert!(
            !log.contains("dock_id="),
            "the cache has no dock to name, log: {log}"
        );
    }

    #[test]
    fn settle_enumeration_logs_a_failed_data_disk_measurement_and_yields_no_number() {
        let join_error = panicked_enumeration();
        let failed: Result<DiskUsage, tokio::task::JoinError> = Err(join_error);

        let (log, outcome) =
            capturing_errors(|| settle_enumeration(EnumerationFor::StatsCacheDisk, failed));

        // The round is dropped, so the previous disk figures survive.
        let reason = outcome.expect_err("a failed measurement must not yield a disk usage");
        assert!(
            reason.contains("injected enumeration panic"),
            "reason: {reason}"
        );
        assert!(
            log.contains("stats_cache: disk usage measurement failed, skipping the cache update"),
            "log: {log}"
        );
        assert!(log.contains("panicked=true"), "log: {log}");
    }

    #[test]
    fn disk_usage_without_a_capacity_is_no_measurement_and_logs_the_skip() {
        // What get_disk_usage returns when the capacity query failed: zeros.
        let (log, outcome) = capturing_errors(|| disk_usage_with_capacity(DiskUsage::default()));

        let reason = outcome.expect_err("a disk usage without a capacity must not be cached");
        assert!(reason.contains("capacity"), "reason: {reason}");
        assert!(log.contains("ERROR"), "log: {log}");
        assert!(
            log.contains(
                "stats_cache: disk usage of the data directory reported no capacity, skipping the cache update"
            ),
            "log: {log}"
        );
        assert!(log.contains("available_bytes=0"), "log: {log}");

        // A reading with a capacity passes through unchanged, silently.
        let (quiet, kept) = capturing_errors(|| {
            disk_usage_with_capacity(DiskUsage {
                total_bytes: 100,
                used_bytes: 60,
                available_bytes: 40,
            })
        });
        let kept = kept.expect("a disk usage with a capacity is a measurement");
        assert_eq!(
            (kept.total_bytes, kept.used_bytes, kept.available_bytes),
            (100, 60, 40)
        );
        assert!(quiet.is_empty(), "a measurement must not log, log: {quiet}");
    }

    #[test]
    fn data_disk_usage_of_a_readable_disk_is_a_measurement() {
        // The data directory of an installation on a disk that answers: the
        // read goes through the blocking task and comes back as it was taken.
        let (log, outcome) = capturing_errors(|| {
            tokio::runtime::Builder::new_current_thread()
                .build()
                .expect("test runtime must build")
                .block_on(measure_data_disk_usage(std::env::temp_dir()))
        });

        let usage = outcome.expect("a readable disk must yield its usage");
        assert!(usage.total_bytes > 0, "total_bytes: {}", usage.total_bytes);
        assert!(log.is_empty(), "a measurement must not log, log: {log}");
    }

    #[test]
    fn data_disk_usage_of_a_disk_that_reports_no_capacity_yields_no_number() {
        // An empty path names no volume, so the capacity query fails as it
        // does for a disk that is not mounted: the read comes back as zeros
        // and is rejected, with the skip in the log.
        let (log, outcome) = capturing_errors(|| {
            tokio::runtime::Builder::new_current_thread()
                .build()
                .expect("test runtime must build")
                .block_on(measure_data_disk_usage(PathBuf::new()))
        });

        assert!(
            outcome.is_err(),
            "a disk without a capacity must not yield a disk usage, got {outcome:?}"
        );
        assert!(
            log.contains("reported no capacity, skipping the cache update"),
            "log: {log}"
        );
    }

    #[test]
    fn announce_aborted_snapshot_publishes_the_failure_of_the_snapshot_item() {
        let broadcaster = EventBroadcaster::new(16);
        let mut events = broadcaster.subscribe();

        announce_aborted_snapshot(
            &broadcaster,
            "dock-1",
            "the size of dock dock-1 could not be measured",
        );

        // One event, addressed to the item the storage page scans under.
        let event = events
            .try_recv()
            .expect("the aborted round must be announced");
        assert_eq!(event.event_type, "sync_failed");
        assert_eq!(event.data["item_id"], "snapshot");
        assert_eq!(event.data["dock_id"], "dock-1");
        assert_eq!(
            event.data["error"],
            "storage snapshot aborted: the size of dock dock-1 could not be measured"
        );
        assert!(events.try_recv().is_err(), "no second event must follow");
    }

    #[test]
    fn startup_collects_when_no_snapshot_exists() {
        assert!(should_collect_at_startup(None, "2026-12-16"));
    }

    #[test]
    fn startup_collects_when_the_newest_snapshot_predates_today() {
        assert!(should_collect_at_startup(Some("2026-12-15"), "2026-12-16"));
        assert!(
            should_collect_at_startup(Some("2025-12-31"), "2026-01-01"),
            "dates order across a year boundary"
        );
    }

    #[test]
    fn startup_skips_when_today_is_already_recorded() {
        assert!(!should_collect_at_startup(Some("2026-12-16"), "2026-12-16"));
    }

    #[test]
    fn startup_skips_when_the_newest_snapshot_is_dated_in_the_future() {
        // A clock set back can leave a row newer than today; collecting
        // again would not add a day.
        assert!(!should_collect_at_startup(Some("2026-12-17"), "2026-12-16"));
    }
}
