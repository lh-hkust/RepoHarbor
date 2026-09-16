use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformTokenRepo, SettingsRepo,
    StorageSnapshotRepo, StorageStatsCacheRepo, SyncItemRepo, SyncTaskRepo,
};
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
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tower::ServiceExt;

async fn setup_test_state() -> Result<Arc<AppState>, Box<dyn std::error::Error>> {
    let tmp = tempfile::NamedTempFile::new()?;
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db_conn = Database::connect(&format!("sqlite://{}?mode=rwc", path)).await?;
    db_conn
        .execute_unprepared("PRAGMA journal_mode=WAL")
        .await?;
    Migrator::up(&db_conn, None).await?;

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

    let cache_dir = tempfile::tempdir()?.keep();
    let settings = Arc::new(RwLock::new(repoharbor_core::models::Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
    let quota_tracker = repoharbor_core::quota::QuotaTracker::new();
    let platform_quota = repoharbor_core::quota::PlatformQuotaTracker::new();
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
            quota_tracker.clone(),
            platform_token_repo.clone(),
        ));

    let mut registry = PlatformRegistry::new();
    registry.register(Box::new(GitHubPlatform));
    registry.register(Box::new(GitLabPlatform::new()));
    let platform_registry = Arc::new(registry);

    Ok(Arc::new(AppState {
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
        quota_tracker,
        platform_quota,
        platform_registry,
        platform_token_repo,
        gitlab_instances: vec![],
    }))
}

#[tokio::test]
async fn test_list_platforms() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let arr = json.as_array().unwrap();
    assert!(arr.len() >= 2);
    let names: Vec<String> = arr
        .iter()
        .map(|p| p["platform"].as_str().unwrap().to_string())
        .collect();
    assert!(names.contains(&"github".to_string()));
    assert!(names.contains(&"gitlab".to_string()));
}

#[tokio::test]
async fn test_get_token_not_configured() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms/github/token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["configured"], false);
}

#[tokio::test]
async fn test_set_and_get_token() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state.clone());

    let set_body = serde_json::json!({"token": "ghp_test_token_123"}).to_string();
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/platforms/github/token")
                .header("content-type", "application/json")
                .body(Body::from(set_body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms/github/token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["configured"], true);
}

#[tokio::test]
async fn test_delete_token() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state.clone());

    let set_body = serde_json::json!({"token": "ghp_test_token_456"}).to_string();
    let _ = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/platforms/github/token")
                .header("content-type", "application/json")
                .body(Body::from(set_body))
                .unwrap(),
        )
        .await
        .unwrap();

    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri("/api/platforms/github/token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms/github/token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["configured"], false);
}

#[tokio::test]
async fn test_set_platform_enabled() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let req_body = serde_json::json!({"enabled": false}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/platforms/github/enabled")
                .header("content-type", "application/json")
                .body(Body::from(req_body))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"], "ok");
}

#[tokio::test]
async fn test_get_platform_quota() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms/github/quota")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(json["remaining"].is_null() || json["remaining"].is_i64());
    assert!(json["limit"].is_null() || json["limit"].is_i64());
}
