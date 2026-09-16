use axum::body::Body;
use axum::http::{Request, StatusCode};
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
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use sea_orm::{ConnectionTrait, Database};
use sea_orm_migration::MigratorTrait;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tower::ServiceExt;
async fn setup_test_state() -> Arc<AppState> {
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
    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn repoharbor_core::task_manager::TaskManager> =
        Arc::new(repoharbor_core::task_manager::InMemoryTaskManager::new(
            sync_item_repo.clone(),
            sync_task_repo.clone(),
            dock_repo.clone(),
            git_repo.clone(),
            cache_dir.clone(),
            settings.clone(),
            preview_cache.clone(),
            4,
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

#[tokio::test]
async fn test_safe_attribute_update_no_migration() {
    let state = setup_test_state().await;
    let dock = state
        .dock_repo
        .create("test-dock", "C:/tmp/test", "flat")
        .await
        .unwrap();
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PATCH")
        .uri(&format!("/api/docks/{}", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(r#"{"name":"renamed-dock"}"#))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["dock"]["name"].as_str().unwrap(), "renamed-dock");
    assert!(json["migration_summary"].is_null());
}

#[tokio::test]
async fn test_root_path_change_move_files_false_resets_state() {
    let state = setup_test_state().await;
    let old_root = tempfile::tempdir().unwrap();
    let old_root_path = old_root.path().to_str().unwrap().to_string();
    let new_root = tempfile::tempdir().unwrap();
    let new_root_path = new_root.path().to_str().unwrap().to_string();
    let dock = state
        .dock_repo
        .create(
            "test-dock",
            &old_root_path,
            "{owner}/{repo}/{type}/{branch}",
        )
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();
    let item = state
        .sync_item_repo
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
    state
        .sync_item_repo
        .update_current_state(&item.id, "syncing")
        .await
        .unwrap();
    let old_item_path = std::path::Path::new(&old_root_path)
        .join("test")
        .join("test")
        .join("branch")
        .join("main");
    std::fs::create_dir_all(&old_item_path).unwrap();

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("PATCH")
        .uri(&format!("/api/docks/{}", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"root_path": new_root_path, "move_files": false}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["dock"]["root_path"].as_str().unwrap(), new_root_path);
    assert!(json["migration_summary"].is_object());

    let updated_item = state.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert_eq!(updated_item.current_state, "idle");
}

#[tokio::test]
async fn test_unique_root_path_conflict() {
    let state = setup_test_state().await;
    let dock1 = state
        .dock_repo
        .create("dock-one", "C:/tmp/dock1", "flat")
        .await
        .unwrap();
    let _dock2 = state
        .dock_repo
        .create("dock-two", "C:/tmp/dock2", "flat")
        .await
        .unwrap();

    let app = routes::create_router(state);
    let req = Request::builder()
        .method("PATCH")
        .uri(&format!("/api/docks/{}", dock1.id))
        .header("content-type", "application/json")
        .body(Body::from(format!(r#"{{"root_path":"C:/tmp/dock2"}}"#)))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_dock_snapshot_populated_on_task_create() {
    let state = setup_test_state().await;
    let dock = state
        .dock_repo
        .create("test-dock", "C:/tmp/test", "flat")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();
    let item = state
        .sync_item_repo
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

    let task = state
        .sync_task_repo
        .create(NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock.id.clone()),
            status: "pending".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap();

    assert!(task.runtime_config_snapshot.is_some());
    let snapshot: serde_json::Value =
        serde_json::from_str(task.runtime_config_snapshot.as_ref().unwrap()).unwrap();
    assert_eq!(snapshot["root_path"].as_str().unwrap(), "C:/tmp/test");
    assert_eq!(snapshot["naming_strategy"].as_str().unwrap(), "flat");
}
