use crate::state::AppState;
use repoharbor_core::models::StorageSnapshot;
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

    let timeout_result = tokio::time::timeout(
        Duration::from_secs(300),
        async {
            loop {
                if state.task_manager.running_count().await == 0 {
                    break;
                }
                if state.shutdown_flag.load(Ordering::SeqCst) {
                    break;
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        },
    )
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

    let today = chrono::Utc::now().date_naive().format("%Y-%m-%d").to_string();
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
        let (files_count, total_size) = tokio::task::spawn_blocking(move || {
            paths::count_files_and_size_unbounded(&dock_path)
        }).await.unwrap_or((0, 0));

        let sync_items_count = state.sync_item_repo.count_by_dock(&dock.id).await.unwrap_or(0);
        let breakdown = state.sync_item_repo.get_storage_breakdown(Some(&dock.id)).await.unwrap_or(
            repoharbor_core::models::StorageBreakdown {
                total_size: 0,
                source_size: 0,
                release_size: 0,
                source_count: 0,
                release_count: 0,
            },
        );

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
            tracing::error!("snapshot: failed to upsert snapshot for dock {}: {}", dock.id, e);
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
        tracing::error!("snapshot: failed to upsert global snapshot: {}", e);
    }

    let cutoff_date = (chrono::Utc::now().date_naive() - chrono::Duration::days(90))
        .format("%Y-%m-%d")
        .to_string();
    if let Err(e) = state.storage_snapshot_repo.delete_before_date(&cutoff_date).await {
        tracing::warn!("snapshot: failed to cleanup old snapshots: {}", e);
    }

    *state.last_snapshot_at.lock().unwrap() = Some(std::time::Instant::now());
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

pub async fn spawn_snapshot_task(state: Arc<AppState>, shutdown_flag: Arc<std::sync::atomic::AtomicBool>) {
    let has_snapshot = state.storage_snapshot_repo.has_any_snapshot().await.unwrap_or(false);

    if !has_snapshot {
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(30)) => {}
            _ = wait_for_shutdown(&shutdown_flag) => { return; }
        }
        try_collect_snapshot(&state).await;
    } else {
        let now = chrono::Utc::now();
        let next_midnight = now
            .date_naive()
            .succ_opt()
            .unwrap_or(now.date_naive())
            .and_hms_opt(0, 0, 0)
            .unwrap()
            .and_utc();
        let duration_until_midnight = next_midnight - now;

        tokio::select! {
            _ = tokio::time::sleep(duration_until_midnight.to_std().unwrap_or(Duration::from_secs(86400))) => {}
            _ = wait_for_shutdown(&shutdown_flag) => { return; }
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
                try_collect_snapshot(&state).await;
            }
            _ = wait_for_shutdown(&shutdown_flag) => { break; }
        }
    }
}

async fn wait_for_shutdown(flag: &Arc<std::sync::atomic::AtomicBool>) {
    loop {
        if flag.load(Ordering::SeqCst) {
            return;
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
        self.state.snapshot_in_progress.store(false, Ordering::SeqCst);
    }
}
