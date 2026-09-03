use repoharbor_core::db::SqliteRepository;
use repoharbor_core::models::*;
use repoharbor_core::repository::{
    DatabaseRepository, DockRepository, GitRepoRepository, SyncItemRepository,
};
use repoharbor_core::task_manager::{InMemoryTaskManager, TaskManager};
use repoharbor_server::scheduler_loop::scheduler_tick;
use repoharbor_server::state::AppState;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;

async fn setup_test_state(max_concurrent: usize, scheduler_enabled: bool) -> Arc<AppState> {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db = SqliteRepository::new(&path).await.unwrap();

    let dock = DockRepository::create(&db, "test-dock", "C:/tmp/test", "flat")
        .await
        .unwrap();
    let repo = GitRepoRepository::create(&db, "https://github.com/test/test.git")
        .await
        .unwrap();
    GitRepoRepository::add_to_dock(&db, &dock.id, &repo.id)
        .await
        .unwrap();

    let _item = SyncItemRepository::create(
        &db,
        NewSyncItem {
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
            sync_frequency: Some("1d".to_string()),
        },
    )
    .await
    .unwrap();

    let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
        db_arc.clone(),
        cache_dir.clone(),
        settings.clone(),
        preview_cache.clone(),
        max_concurrent,
        dock_migration_locks.clone(),
    ));

    Arc::new(AppState {
        db: db_arc,
        preview_cache,
        settings,
        cache_dir,
        scheduler_enabled: Arc::new(RwLock::new(scheduler_enabled)),
        task_manager,
        dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
    })
}

#[tokio::test]
async fn test_available_permits_through_trait() {
    let state = setup_test_state(4, true).await;
    let tm: &dyn TaskManager = &*state.task_manager;
    assert_eq!(tm.available_permits(), 4);
}

#[tokio::test]
async fn test_scheduler_tick_disabled() {
    let state = setup_test_state(4, false).await;
    scheduler_tick(&state).await;
    assert_eq!(state.task_manager.running_count().await, 0);
}

#[tokio::test]
async fn test_scheduler_tick_no_permits() {
    let state = setup_test_state(0, true).await;
    scheduler_tick(&state).await;
    assert_eq!(state.task_manager.running_count().await, 0);
}

#[tokio::test]
async fn test_scheduler_tick_triggers_auto_cleanup() {
    let state = setup_test_state(4, true).await;
    assert!(state.last_log_cleanup.lock().unwrap().is_none());
    scheduler_tick(&state).await;
    assert!(state.last_log_cleanup.lock().unwrap().is_some());
}

#[tokio::test]
async fn test_scheduler_tick_cleanup_error_leaves_last_log_cleanup_unchanged() {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db = SqliteRepository::new(&path).await.unwrap();

    sqlx::query("DROP TABLE sync_tasks")
        .execute(db.pool())
        .await
        .unwrap();

    let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
        db_arc.clone(),
        cache_dir.clone(),
        settings.clone(),
        preview_cache.clone(),
        4,
        dock_migration_locks.clone(),
    ));

    let state = Arc::new(AppState {
        db: db_arc,
        preview_cache,
        settings,
        cache_dir,
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager,
        dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
    });

    assert!(state.last_log_cleanup.lock().unwrap().is_none());
    scheduler_tick(&state).await;
    assert!(state.last_log_cleanup.lock().unwrap().is_none());
}
