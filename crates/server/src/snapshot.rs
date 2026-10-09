use crate::state::AppState;
use repoharbor_core::models::{StorageSnapshot, StorageStatsCache};
use repoharbor_core::paths;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

pub async fn collect_snapshot(state: &AppState) {
    let _guard = SnapshotGuard::new(state);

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
            tracing::error!(error = %e, "snapshot: failed to list docks");
            return;
        }
    };

    let total_docks = docks.len() as u64;
    let snapshot_start = std::time::Instant::now();
    state
        .event_broadcaster
        .broadcast_sync_progress("", "snapshot", "snapshot", 0, total_docks);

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

    for (i, dock) in docks.iter().enumerate() {
        if state.shutdown_flag.load(Ordering::SeqCst) {
            return;
        }

        let dock_path = PathBuf::from(&dock.root_path);
        let (files_count, total_size) =
            tokio::task::spawn_blocking(move || paths::count_files_and_size_unbounded(&dock_path))
                .await
                .unwrap_or((0, 0));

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

        state.event_broadcaster.broadcast_sync_progress(
            &dock.id,
            "snapshot",
            "snapshot",
            (i + 1) as u64,
            total_docks,
        );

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
    state
        .event_broadcaster
        .broadcast_sync_completed("", "snapshot", "snapshot", duration_secs);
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
    collect_snapshot(state).await;
}

pub async fn spawn_snapshot_task(
    state: Arc<AppState>,
    shutdown_flag: Arc<std::sync::atomic::AtomicBool>,
    is_paused: Arc<std::sync::atomic::AtomicBool>,
) {
    let has_snapshot = state
        .storage_snapshot_repo
        .has_any_snapshot()
        .await
        .unwrap_or(false);

    if !has_snapshot {
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(30)) => {}
            _ = wait_for_shutdown_or_pause(&shutdown_flag, &is_paused) => { return; }
        }
        try_collect_snapshot(&state).await;
    } else {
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
    }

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
    let (program_data_size, cache_size) = tokio::task::spawn_blocking(move || {
        let data_size = paths::count_files_and_size_unbounded(&data_dir).1;
        let cache = paths::count_files_and_size_unbounded(&cache_dir).1;
        (data_size.saturating_sub(cache) as i64, cache as i64)
    })
    .await
    .unwrap_or((0, 0));

    let disk_usage = {
        let data_dir = state.data_dir.clone();
        tokio::task::spawn_blocking(move || repoharbor_core::disk_space::get_disk_usage(&data_dir))
            .await
            .unwrap_or_default()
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
