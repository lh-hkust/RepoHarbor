use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformTokenRepo, SettingsRepo,
    StorageSnapshotRepo, StorageStatsCacheRepo, SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::models::*;
use repoharbor_core::platform::{github::GitHubPlatform, gitlab::GitLabPlatform, PlatformRegistry};
use repoharbor_core::repository::{
    ConfigRepository, DestinationRepository, DockRepository, GitRepoRepository,
    PlatformTokenRepository, SettingsRepository, StorageSnapshotRepository,
    StorageStatsCacheRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_core::task_manager::{
    InMemoryTaskManager, TaskError, TaskEvent, TaskManager, TaskSource,
};
use repoharbor_server::scheduler_loop::{cleanup_orphaned_tasks, scheduler_tick};
use repoharbor_server::state::AppState;
use sea_orm::{ConnectionTrait, Database};
use sea_orm_migration::MigratorTrait;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::{broadcast, Mutex};
use tokio::time::{timeout_at, Duration, Instant};

async fn setup_test_state(max_concurrent: usize) -> Arc<AppState> {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db_conn = Database::connect(&format!("sqlite://{}?mode=rwc", path))
        .await
        .unwrap();
    db_conn
        .execute_unprepared("PRAGMA journal_mode=WAL")
        .await
        .unwrap();
    Migrator::up(&db_conn, None).await.unwrap();

    let dock_repo: Arc<dyn DockRepository> = Arc::new(DockRepo::new(db_conn.clone()));
    let git_repo: Arc<dyn GitRepoRepository> = Arc::new(GitRepoRepo::new(db_conn.clone()));
    let sync_item_repo: Arc<dyn SyncItemRepository> = Arc::new(SyncItemRepo::new(db_conn.clone()));
    let sync_task_repo: Arc<dyn SyncTaskRepository> = Arc::new(SyncTaskRepo::new(db_conn.clone()));
    let config_repo: Arc<dyn ConfigRepository> = Arc::new(ConfigRepo::new(db_conn.clone()));
    let destination_repo: Arc<dyn DestinationRepository> =
        Arc::new(DestinationRepo::new(db_conn.clone()));
    let settings_repo: Arc<dyn SettingsRepository> = Arc::new(SettingsRepo::new(db_conn.clone()));
    let platform_token_repo: Arc<dyn PlatformTokenRepository> =
        Arc::new(PlatformTokenRepo::new(db_conn.clone()));
    let storage_snapshot_repo: Arc<dyn StorageSnapshotRepository> =
        Arc::new(StorageSnapshotRepo::new(db_conn.clone()));
    let storage_stats_cache_repo: Arc<dyn StorageStatsCacheRepository> =
        Arc::new(StorageStatsCacheRepo::new(db_conn.clone()));

    let dock = dock_repo
        .create("test-dock", "C:/tmp/test", "flat")
        .await
        .unwrap();
    let repo = git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    git_repo.add_to_dock(&dock.id, &repo.id).await.unwrap();

    let _item = sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "branch".to_string(),
            branch: "main".to_string(),
            source_path: "".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
        })
        .await
        .unwrap();

    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
        sync_item_repo.clone(),
        sync_task_repo.clone(),
        dock_repo.clone(),
        git_repo.clone(),
        cache_dir.clone(),
        settings.clone(),
        preview_cache.clone(),
        max_concurrent,
        dock_migration_locks.clone(),
        repoharbor_core::quota::QuotaTracker::new(),
        platform_token_repo.clone(),
    ));

    Arc::new(AppState {
        dock_repo,
        git_repo,
        sync_item_repo,
        sync_task_repo,
        config_repo,
        destination_repo,
        settings_repo,
        storage_snapshot_repo,
        storage_stats_cache_repo,
        preview_cache,
        settings,
        cache_dir,
        data_dir: std::path::PathBuf::from("/tmp/test_data"),
        snapshot_in_progress: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_snapshot_at: Arc::new(std::sync::Mutex::new(None)),
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager,
        dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
        quota_tracker: repoharbor_core::quota::QuotaTracker::new(),
        platform_quota: repoharbor_core::quota::PlatformQuotaTracker::new(),
        platform_registry: {
            let mut r = PlatformRegistry::new();
            r.register(Box::new(GitHubPlatform));
            r.register(Box::new(GitLabPlatform::new()));
            Arc::new(r)
        },
        platform_token_repo,
        gitlab_instances: vec![],
    })
}

async fn get_item_id(state: &Arc<AppState>) -> String {
    let items = state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap();
    items[0].id.clone()
}

async fn get_dock_id(state: &Arc<AppState>) -> String {
    let docks = state.dock_repo.list().await.unwrap();
    docks[0].id.clone()
}

async fn create_extra_item(state: &Arc<AppState>, branch: &str) -> String {
    let docks = state.dock_repo.list().await.unwrap();
    let repos = state.git_repo.list().await.unwrap();
    let item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repos[0].id.clone(),
            dock_id: docks[0].id.clone(),
            item_type: "branch".to_string(),
            branch: branch.to_string(),
            source_path: "".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
        })
        .await
        .unwrap();
    item.id
}

fn make_new_task(item_id: &str, dock_id: &str, status: &str) -> NewSyncTask {
    NewSyncTask {
        sync_item_id: item_id.to_string(),
        dock_id: Some(dock_id.to_string()),
        status: status.to_string(),
        commit: None,
        files_added: 0,
        files_modified: 0,
        files_deleted: 0,
        error_message: None,
        error_category: None,
        source: "manual".to_string(),
    }
}

async fn wait_for_task_completed(
    rx: &mut broadcast::Receiver<TaskEvent>,
    task_id: &str,
    timeout_secs: u64,
) -> TaskEvent {
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    loop {
        match timeout_at(deadline, rx.recv()).await {
            Ok(Ok(event)) => {
                if event.task_id() == task_id {
                    if matches!(event, TaskEvent::TaskCompleted { .. }) {
                        return event;
                    }
                }
            }
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
            Ok(Err(broadcast::error::RecvError::Closed)) => {
                panic!(
                    "broadcast channel closed before TaskCompleted for task {}",
                    task_id
                );
            }
            Err(_) => {
                panic!(
                    "timeout waiting for TaskCompleted event for task {}",
                    task_id
                );
            }
        }
    }
}

#[tokio::test]
async fn test_manual_source_sync_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    let event = wait_for_task_completed(&mut rx, &task_id, 30).await;
    match event {
        TaskEvent::TaskCompleted { status, .. } => {
            assert_eq!(status, "failed", "task should fail (fake repo URL)");
        }
        _ => unreachable!(),
    }

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 1)
        .await
        .unwrap();
    assert_eq!(tasks[0].status, "failed");

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(item.current_state, "error");
}

#[tokio::test]
async fn test_manual_release_sync_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit_release(item_id.clone(), TaskSource::Manual, None, None)
        .await
        .unwrap();

    let event = wait_for_task_completed(&mut rx, &task_id, 30).await;
    match event {
        TaskEvent::TaskCompleted { status, .. } => {
            assert_eq!(status, "failed", "task should fail (fake repo URL)");
        }
        _ => unreachable!(),
    }

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 1)
        .await
        .unwrap();
    assert_eq!(tasks[0].status, "failed");
}

#[tokio::test]
async fn test_concurrency_limit() {
    let state = setup_test_state(0).await;

    let mut item_ids = vec![get_item_id(&state).await];
    item_ids.push(create_extra_item(&state, "dev").await);
    item_ids.push(create_extra_item(&state, "feature").await);

    for item_id in &item_ids {
        let _ = state
            .task_manager
            .submit(item_id.clone(), TaskSource::Manual)
            .await
            .unwrap();
    }

    assert_eq!(state.task_manager.running_count().await, 3);
    assert_eq!(state.task_manager.available_permits(), 0);
}

#[tokio::test]
async fn test_cancel_e2e() {
    let state = setup_test_state(0).await;
    let item_id = get_item_id(&state).await;

    let task_id = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    state.task_manager.cancel(&task_id).await.unwrap();

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 1)
        .await
        .unwrap();
    assert!(
        tasks[0].cancel_requested,
        "cancel_requested should be true after cancel()"
    );
}

#[tokio::test]
async fn test_duplicate_submission_409_e2e() {
    let state = setup_test_state(0).await;
    let item_id = get_item_id(&state).await;

    let _first = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    let second = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await;

    assert!(
        matches!(second, Err(TaskError::AlreadyRunning(_))),
        "second submission for same item should return AlreadyRunning"
    );
}

#[tokio::test]
async fn test_scheduler_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;

    state
        .sync_item_repo
        .update(
            &item_id,
            ItemPatch {
                sync_frequency: Some("1d".to_string()),
                ..Default::default()
            },
        )
        .await
        .unwrap();

    scheduler_tick(&state).await;

    assert!(
        state.task_manager.running_count().await > 0,
        "scheduler should have submitted a task"
    );

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_ne!(
        item.current_state, "idle",
        "current_state should have changed from idle after scheduler tick"
    );
}

#[tokio::test]
async fn test_orphan_cleanup_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;
    let dock_id = get_dock_id(&state).await;

    let _pending = state
        .sync_task_repo
        .create(make_new_task(&item_id, &dock_id, "pending"))
        .await
        .unwrap();
    let _running = state
        .sync_task_repo
        .create(make_new_task(&item_id, &dock_id, "running"))
        .await
        .unwrap();

    state
        .sync_item_repo
        .update_current_state(&item_id, "queued")
        .await
        .unwrap();

    let orphaned_before = state.sync_task_repo.find_orphaned().await.unwrap();
    assert_eq!(orphaned_before.len(), 2);

    cleanup_orphaned_tasks(&state).await;

    let orphaned_after = state.sync_task_repo.find_orphaned().await.unwrap();
    assert!(orphaned_after.is_empty());

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 10)
        .await
        .unwrap();
    for t in &tasks {
        assert_eq!(t.status, "interrupted");
    }

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(item.current_state, "idle");
}
