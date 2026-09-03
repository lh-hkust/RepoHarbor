use repoharbor_core::db::SqliteRepository;
use repoharbor_core::models::*;
use repoharbor_core::repository::{
    DatabaseRepository, DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_server::scheduler_loop::cleanup_orphaned_tasks;
use repoharbor_server::state::AppState;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;

async fn setup_test_state() -> Arc<AppState> {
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
            sync_frequency: None,
        },
    )
    .await
    .unwrap();

    let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn repoharbor_core::task_manager::TaskManager> =
        Arc::new(repoharbor_core::task_manager::InMemoryTaskManager::new(
            db_arc.clone(),
            cache_dir.clone(),
            settings.clone(),
            preview_cache.clone(),
            4,
            dock_migration_locks.clone(),
        ));

    Arc::new(AppState {
        db: db_arc,
        preview_cache,
        settings,
        cache_dir,
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager,
        dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
    })
}

async fn get_item_id(state: &Arc<AppState>) -> String {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let items = item_db.list(ItemFilter::default()).await.unwrap();
    items[0].id.clone()
}

async fn get_dock_id(state: &Arc<AppState>) -> String {
    let docks = DockRepository::list(&*state.db).await.unwrap();
    docks[0].id.clone()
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

#[tokio::test]
async fn test_cleanup_no_orphans() {
    let state = setup_test_state().await;
    cleanup_orphaned_tasks(&state).await;

    let task_db: &dyn SyncTaskRepository = &*state.db;
    let orphaned = task_db.find_orphaned().await.unwrap();
    assert!(orphaned.is_empty());
}

#[tokio::test]
async fn test_cleanup_with_orphaned_tasks() {
    let state = setup_test_state().await;
    let item_id = get_item_id(&state).await;
    let dock_id = get_dock_id(&state).await;

    let task_db: &dyn SyncTaskRepository = &*state.db;
    let _pending =
        SyncTaskRepository::create(&*state.db, make_new_task(&item_id, &dock_id, "pending"))
            .await
            .unwrap();
    let _running =
        SyncTaskRepository::create(&*state.db, make_new_task(&item_id, &dock_id, "running"))
            .await
            .unwrap();

    let orphaned = task_db.find_orphaned().await.unwrap();
    assert_eq!(orphaned.len(), 2);

    cleanup_orphaned_tasks(&state).await;

    let orphaned_after = task_db.find_orphaned().await.unwrap();
    assert!(orphaned_after.is_empty());

    let tasks = SyncTaskRepository::list_by_item(&*state.db, &item_id, 10)
        .await
        .unwrap();
    for t in &tasks {
        assert_eq!(t.status, "interrupted");
    }
}

#[tokio::test]
async fn test_cleanup_resets_current_state() {
    let state = setup_test_state().await;
    let item_id = get_item_id(&state).await;
    let dock_id = get_dock_id(&state).await;

    let item_db: &dyn SyncItemRepository = &*state.db;
    item_db
        .update_current_state(&item_id, "queued")
        .await
        .unwrap();

    let _task_db: &dyn SyncTaskRepository = &*state.db;
    let _task =
        SyncTaskRepository::create(&*state.db, make_new_task(&item_id, &dock_id, "running"))
            .await
            .unwrap();

    let fetched = SyncItemRepository::get(&*state.db, &item_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(fetched.current_state, "queued");

    cleanup_orphaned_tasks(&state).await;

    let fetched_after = SyncItemRepository::get(&*state.db, &item_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(fetched_after.current_state, "idle");
}
