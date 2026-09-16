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
async fn test_edit_preview_returns_correct_structure() {
    let state = setup_test_state().await;

    let dock = state
        .dock_repo
        .create("test-dock", "C:/tmp/old-root", "flat")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/owner/repo.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();
    state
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

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri(&format!("/api/docks/{}/edit-preview", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"root_path": "C:/tmp/new-root"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    assert_eq!(json["dock_id"].as_str().unwrap(), dock.id);
    assert_eq!(json["dock_name"].as_str().unwrap(), "test-dock");
    assert_eq!(json["old_root_path"].as_str().unwrap(), "C:/tmp/old-root");
    assert_eq!(json["new_root_path"].as_str().unwrap(), "C:/tmp/new-root");
    assert!(json["root_path_changed"].as_bool().unwrap());
    assert!(!json["naming_strategy_changed"].as_bool().unwrap());
    assert!(json["affected_items"].is_array());
    assert!(!json["affected_items"].as_array().unwrap().is_empty());
    assert_eq!(json["has_running_tasks"].as_bool().unwrap(), false);
    assert!(json["running_item_ids"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn test_edit_preview_custom_path_item() {
    let state = setup_test_state().await;

    let dock = state
        .dock_repo
        .create("custom-dock", "C:/tmp/dock", "{owner}/{repo}/{type}")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/owner/custom-repo.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();
    state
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
            local_path_override: Some("C:/custom/location".to_string()),
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
        })
        .await
        .unwrap();

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri(&format!("/api/docks/{}/edit-preview", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"naming_strategy": "{owner}/{repo}"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    let items = json["affected_items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["is_custom_path"].as_bool().unwrap(), true);
    assert_eq!(items[0]["has_local_files"].as_bool().unwrap(), false);
}

#[tokio::test]
async fn test_edit_preview_not_found() {
    let state = setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/docks/nonexistent-id/edit-preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"root_path": "C:/tmp/new"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}
