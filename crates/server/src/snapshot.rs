use crate::state::AppState;
use repoharbor_core::models::{StorageSnapshot, StorageStatsCache};
use repoharbor_core::paths;
use std::collections::HashMap;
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
            tracing::error!("snapshot: failed to list docks: {}", e);
            return;
        }
    };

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

    for dock in &docks {
        if state.shutdown_flag.load(Ordering::SeqCst) {
            return;
        }

        let dock_path = PathBuf::from(&dock.root_path);
        let (files_count, total_size, _errors) =
            tokio::task::spawn_blocking(move || paths::count_files_and_size_unbounded(&dock_path))
                .await
                .unwrap_or((0, 0, 0));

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
                "snapshot: failed to upsert snapshot for dock {}: {}",
                dock.id,
                e
            );
        }
    }

    if state.shutdown_flag.load(Ordering::SeqCst) {
        return;
    }

    let refresh_start = std::time::Instant::now();
    let items = state.sync_item_repo.list_all().await.unwrap_or_default();
    let git_repos = state.git_repo.list().await.unwrap_or_default();
    let repo_map: HashMap<String, repoharbor_core::models::GitRepository> = git_repos
        .iter()
        .map(|r| (r.id.clone(), r.clone()))
        .collect();
    let dock_map: HashMap<String, repoharbor_core::models::Dock> =
        docks.iter().map(|d| (d.id.clone(), d.clone())).collect();

    let mut skipped = 0u64;
    for item in &items {
        if state.shutdown_flag.load(Ordering::SeqCst) {
            return;
        }
        let Some(dock) = dock_map.get(&item.dock_id) else {
            skipped += 1;
            continue;
        };
        let Some(repo) = repo_map.get(&item.repo_id) else {
            skipped += 1;
            continue;
        };
        let dest_path = paths::resolve_dest_path(dock, repo, item);
        if !dest_path.exists() {
            continue;
        }
        let item_id = item.id.clone();
        let (count, size, _errors) =
            tokio::task::spawn_blocking(move || paths::count_files_and_size_unbounded(&dest_path))
                .await
                .unwrap_or((0, 0, 0));
        let _ = count;
        if let Err(e) = state
            .sync_item_repo
            .update_storage_size(&item_id, size as i64)
            .await
        {
            tracing::warn!(
                "snapshot: failed to update storage_size for item {}: {}",
                item_id,
                e
            );
        }
    }
    tracing::info!(
        "snapshot: storage_size refresh took {:?}, {} items processed, {} skipped",
        refresh_start.elapsed(),
        items.len(),
        skipped
    );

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
        tracing::error!("snapshot: failed to upsert global snapshot: {}", e);
    }

    let cutoff_date = (chrono::Utc::now().date_naive() - chrono::Duration::days(90))
        .format("%Y-%m-%d")
        .to_string();
    if let Err(e) = state
        .storage_snapshot_repo
        .delete_before_date(&cutoff_date)
        .await
    {
        tracing::warn!("snapshot: failed to cleanup old snapshots: {}", e);
    }

    *state
        .last_snapshot_at
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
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
    tokio::select! {
        _ = tokio::time::sleep(Duration::from_secs(30)) => {}
        _ = wait_for_shutdown_or_pause(&shutdown_flag, &is_paused) => { return; }
    }

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let has_any = state
        .storage_snapshot_repo
        .has_any_snapshot()
        .await
        .unwrap_or(false);
    let has_today = state
        .storage_snapshot_repo
        .has_snapshot_for_date(&today)
        .await
        .unwrap_or(false);

    if !has_any || !has_today {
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

    let docks = state.dock_repo.list().await.unwrap_or_default();
    let total_docks = docks.len() as i32;
    let total_repos = state.git_repo.list().await.unwrap_or_default().len() as i32;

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
            .unwrap_or(0);
        total_sync_items += count;
        let breakdown = state
            .sync_item_repo
            .get_storage_breakdown(Some(&dock.id))
            .await
            .unwrap_or_default();
        global_source_size += breakdown.source_size;
        global_release_size += breakdown.release_size;
    }
    let global_sync_items_size = global_source_size + global_release_size;

    let snapshots = state
        .storage_snapshot_repo
        .query_trend(30, None)
        .await
        .unwrap_or_default();
    let fallback_dock_path_size = snapshots.last().map(|s| s.dock_path_size).unwrap_or(0);

    let mut scan_tasks = tokio::task::JoinSet::new();
    for dock in &docks {
        let dock_path = PathBuf::from(&dock.root_path);
        let dock_id = dock.id.clone();
        scan_tasks.spawn(async move {
            let (f, s, _e) = tokio::task::spawn_blocking(move || {
                paths::count_files_and_size_unbounded(&dock_path)
            })
            .await
            .unwrap_or((0, 0, 0));
            (dock_id, f, s)
        });
    }
    let mut dock_scan_results: Vec<(String, u64)> = Vec::new();
    let mut any_zero = false;
    while let Some(res) = scan_tasks.join_next().await {
        match res {
            Ok((_dock_id, _files, size)) => {
                if size == 0 {
                    tracing::warn!(
                        "stats_cache: dock {} scan returned 0, will use fallback",
                        _dock_id
                    );
                    any_zero = true;
                }
                dock_scan_results.push((_dock_id, size));
            }
            Err(e) => {
                tracing::warn!("stats_cache: dock scan task failed: {e}, will use fallback");
                any_zero = true;
            }
        }
    }
    let global_dock_path_size: i64 = if any_zero && fallback_dock_path_size > 0 {
        tracing::warn!(
            "stats_cache: using global fallback dock_path_size due to zero-size dock scans"
        );
        fallback_dock_path_size
    } else {
        dock_scan_results.iter().map(|(_, s)| *s as i64).sum()
    };

    let cache_dir = state.cache_dir.clone();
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
        dock_path_size: global_dock_path_size,
        total_docks,
        total_repos,
        total_sync_items,
        disk_total_bytes: disk_usage.total_bytes as i64,
        disk_used_bytes: disk_usage.used_bytes as i64,
        disk_available_bytes: disk_usage.available_bytes as i64,
        data_dir_path: state.data_dir.to_string_lossy().to_string(),
        cache_dir_path: state.cache_dir.to_string_lossy().to_string(),
        collected_at: now_str,
    };

    if let Err(e) = state.storage_stats_cache_repo.upsert(cache).await {
        tracing::error!("stats_cache: failed to upsert: {}", e);
    }

    let cutoff_90d = (chrono::Utc::now().date_naive() - chrono::Duration::days(90))
        .format("%Y-%m-%d")
        .to_string();
    if let Err(e) = state
        .storage_snapshot_repo
        .delete_before_date(&cutoff_90d)
        .await
    {
        tracing::warn!("stats_cache: failed to cleanup old snapshots: {}", e);
    }

    let cutoff_24h = (chrono::Utc::now() - chrono::Duration::hours(24))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();
    if let Err(e) = state
        .storage_stats_cache_repo
        .delete_before(&cutoff_24h)
        .await
    {
        tracing::warn!("stats_cache: failed to cleanup old cache rows: {}", e);
    }

    tracing::info!("stats_cache: collected and cached storage stats");
}

pub async fn spawn_stats_cache_task(
    state: Arc<AppState>,
    shutdown_flag: Arc<std::sync::atomic::AtomicBool>,
    is_paused: Arc<std::sync::atomic::AtomicBool>,
) {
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
