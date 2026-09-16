use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformTokenRepo, SettingsRepo,
    StorageSnapshotRepo, StorageStatsCacheRepo, SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::models::Settings;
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
use uuid::Uuid;

async fn setup_app_with_dock(dock_root: &str) -> (axum::Router, String) {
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
        .create("test-dock", dock_root, "flat")
        .await
        .unwrap();

    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
    let quota_tracker = repoharbor_core::quota::QuotaTracker::new();
    let platform_quota = repoharbor_core::quota::PlatformQuotaTracker::new();
    let mut registry = PlatformRegistry::new();
    registry.register(Box::new(GitHubPlatform));
    registry.register(Box::new(GitLabPlatform::new()));
    let platform_registry = Arc::new(registry);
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

    let state = Arc::new(AppState {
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
    });

    let app = routes::create_router(state);
    (app, dock.id)
}

fn to_url_path(path: &std::path::Path) -> String {
    path.to_str().unwrap().replace('\\', "/")
}

fn build_query_uri(path: &str, params: &[(&str, &str)]) -> String {
    if params.is_empty() {
        return path.to_string();
    }
    let url = reqwest::Url::parse_with_params("http://localhost", params.iter().cloned()).unwrap();
    format!("{}?{}", path, url.query().unwrap())
}

// Task 21: Dock context valid path access

#[tokio::test]
async fn test_browse_within_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri(
        "/api/fs/browse",
        &[("path", &dock_root), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_validate_within_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let body = serde_json::json!({"path": dock_root, "dock_id": dock_id}).to_string();
    let req = Request::builder()
        .method("POST")
        .uri("/api/fs/validate")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_canonical_within_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri(
        "/api/fs/canonical",
        &[("path", &dock_root), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    std::fs::remove_dir_all(&tmp).ok();
}

// Task 22: Path traversal rejection

#[tokio::test]
async fn test_browse_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let outside = to_url_path(&std::env::temp_dir());
    let uri = build_query_uri(
        "/api/fs/browse",
        &[("path", &outside), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_mkdir_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let outside = to_url_path(&std::env::temp_dir());
    let body = serde_json::json!({"path": outside, "dock_id": dock_id}).to_string();
    let req = Request::builder()
        .method("POST")
        .uri("/api/fs/mkdir")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    std::fs::remove_dir_all(&tmp).ok();
}

// Task 23: 400 errors

#[tokio::test]
async fn test_browse_missing_dock_id() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, _dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri("/api/fs/browse", &[("path", &dock_root)]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_browse_empty_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri("/api/fs/browse", &[("path", ""), ("dock_id", &dock_id)]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_browse_relative_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri(
        "/api/fs/browse",
        &[("path", "../outside"), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    std::fs::remove_dir_all(&tmp).ok();
}

// Task 24: System endpoints

#[tokio::test]
async fn test_system_browse_any_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let path = to_url_path(&tmp);
    let (app, _dock_id) = setup_app_with_dock(&path).await;

    let uri = build_query_uri("/api/fs/system-browse", &[("path", &path)]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_system_browse_relative_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, _dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri("/api/fs/system-browse", &[("path", "../outside")]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_system_canonical_nonexistent() {
    let nonexistent = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    let path = to_url_path(&nonexistent);
    let (app, _dock_id) = setup_app_with_dock(&path).await;

    let uri = build_query_uri("/api/fs/system-canonical", &[("path", &path)]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_validate_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let outside = to_url_path(&std::env::temp_dir());
    let body = serde_json::json!({"path": outside, "dock_id": dock_id}).to_string();
    let req = Request::builder()
        .method("POST")
        .uri("/api/fs/validate")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_canonical_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let outside = to_url_path(&std::env::temp_dir());
    let uri = build_query_uri(
        "/api/fs/canonical",
        &[("path", &outside), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_mkdir_within_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let new_dir = tmp.join("new_subdir");
    let new_dir_str = to_url_path(&new_dir);
    let body = serde_json::json!({"path": new_dir_str, "dock_id": dock_id}).to_string();
    let req = Request::builder()
        .method("POST")
        .uri("/api/fs/mkdir")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert!(new_dir.exists());

    std::fs::remove_dir_all(&tmp).ok();
}
