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
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tower::ServiceExt;
use uuid::Uuid;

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

async fn get_item_id(state: &Arc<AppState>) -> String {
    let items = state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap();
    items[0].id.clone()
}

#[tokio::test]
async fn test_preview_404_not_found() {
    let state = setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/preview")
        .header("content-type", "application/json")
        .body(Body::from(r#"{"item_ids":["nonexistent-id"]}"#))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_preview_409_conflict() {
    let state = setup_test_state().await;
    let item_id = get_item_id(&state).await;

    state
        .sync_item_repo
        .update_current_state(&item_id, "syncing")
        .await
        .unwrap();

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_ids": [item_id]}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_preview_202_with_task_id() {
    let state = setup_test_state().await;
    let item_id = get_item_id(&state).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_ids": [item_id]}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let results = json.as_array().unwrap();
    assert_eq!(results.len(), 1);
    assert!(results[0]["task_id"].as_str().unwrap().len() > 0);
    assert_eq!(results[0]["status"].as_str().unwrap(), "pending");
}

#[tokio::test]
async fn test_release_sync_404_not_found() {
    let state = setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/releases/sync")
        .header("content-type", "application/json")
        .body(Body::from(r#"{"item_id":"nonexistent-id"}"#))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_release_sync_409_conflict() {
    let state = setup_test_state().await;
    let item_id = get_item_id(&state).await;

    state
        .sync_item_repo
        .update_current_state(&item_id, "syncing")
        .await
        .unwrap();

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/releases/sync")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_id": item_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_release_sync_202_with_task_id() {
    let state = setup_test_state().await;
    let item_id = get_item_id(&state).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/releases/sync")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_id": item_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(json["task_id"].as_str().unwrap().len() > 0);
    assert_eq!(json["status"].as_str().unwrap(), "pending");
}

#[tokio::test]
async fn test_preview_batch_pre_validation_no_orphans() {
    let state = setup_test_state().await;
    let item_id = get_item_id(&state).await;

    state
        .sync_item_repo
        .update_current_state(&item_id, "syncing")
        .await
        .unwrap();

    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_ids": [item_id, "nonexistent-id"]}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);

    let tm = &state.task_manager;
    assert_eq!(tm.running_count().await, 0);
}

async fn insert_test_preview(state: &Arc<AppState>, item_id: &str) -> Uuid {
    let preview_id = Uuid::new_v4();
    let now = chrono::Utc::now();
    let cached = CachedPreview {
        preview_id,
        item_id: item_id.to_string(),
        commit: "test-commit".to_string(),
        cache_dir: PathBuf::from("/tmp/test"),
        changes: vec![],
        exceptions: vec![],
        created_at: now,
        expires_at: now + chrono::Duration::minutes(10),
        release_preview: None,
    };
    state.preview_cache.lock().await.insert(preview_id, cached);
    preview_id
}

#[tokio::test]
async fn test_execute_invalid_checksum_action_returns_400() {
    let state = setup_test_state().await;
    let item_id = get_item_id(&state).await;
    let preview_id = insert_test_preview(&state, &item_id).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/execute?checksum_action=invalid")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"preview_id": preview_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_execute_valid_checksum_action_branch_item() {
    let state = setup_test_state().await;
    let item_id = get_item_id(&state).await;
    let preview_id = insert_test_preview(&state, &item_id).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/execute?checksum_action=overwrite")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"preview_id": preview_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);
}

#[tokio::test]
async fn test_execute_release_item_with_checksum_action() {
    let state = setup_test_state().await;

    let items = state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap();
    let dock_id = items[0].dock_id.clone();
    let repo_id = items[0].repo_id.clone();

    let release_item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id,
            dock_id,
            item_type: "release".to_string(),
            branch: "".to_string(),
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

    let preview_id = insert_test_preview(&state, &release_item.id).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/execute?checksum_action=keep_existing")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"preview_id": preview_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);
}
