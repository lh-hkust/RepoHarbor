use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformTokenRepo, SettingsRepo,
    SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::models::*;
use repoharbor_core::platform::{github::GitHubPlatform, gitlab::GitLabPlatform, PlatformRegistry};
use repoharbor_core::repository::{
    ConfigRepository, DestinationRepository, DockRepository, GitRepoRepository,
    PlatformTokenRepository, SettingsRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use sea_orm::{ConnectionTrait, Database};
use sea_orm_migration::MigratorTrait;
use std::collections::HashMap;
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
        Arc::new(PlatformTokenRepo::new(db_conn));

    let cache_dir = tempfile::tempdir()?.keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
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

    Ok(Arc::new(AppState {
        dock_repo,
        git_repo,
        sync_item_repo,
        sync_task_repo,
        config_repo,
        destination_repo,
        settings_repo,
        preview_cache,
        settings,
        cache_dir,
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager,
        dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
        quota_tracker,
        platform_quota,
        platform_registry,
        platform_token_repo,
    gitlab_instances: vec![],}))
}

#[tokio::test]
async fn test_global_stats_empty() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["total_docks"], 0);
    assert_eq!(json["total_sync_items"], 0);
    assert_eq!(json["total_files"], 0);
    assert_eq!(json["total_size"], 0);
    assert_eq!(json["source_size"], 0);
    assert_eq!(json["release_size"], 0);
    assert_eq!(json["source_count"], 0);
    assert_eq!(json["release_count"], 0);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_global_stats_with_dock() {
    let state = setup_test_state().await.unwrap();

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("file1.txt"), "hello").unwrap();
    std::fs::write(dock_dir.path().join("file2.txt"), "world!").unwrap();

    state.dock_repo
        .create("test-dock", dock_dir.path().to_str().unwrap(), "{owner}/{repo}")
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["total_docks"], 1);
    assert_eq!(json["total_files"], 2);
    assert_eq!(json["total_size"], 11);
    assert_eq!(json["source_size"], 0);
    assert_eq!(json["release_size"], 0);
    assert_eq!(json["source_count"], 0);
    assert_eq!(json["release_count"], 0);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_single_dock_stats_not_found() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage?dock_id=nonexistent").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_single_dock_stats() {
    let state = setup_test_state().await.unwrap();

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("a.txt"), "aaa").unwrap();

    let dock = state.dock_repo
        .create("my-dock", dock_dir.path().to_str().unwrap(), "{owner}/{repo}")
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri(format!("/api/stats/storage?dock_id={}", dock.id)).body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["total_docks"], 1);
    assert_eq!(json["docks"][0]["dock_name"], "my-dock");
    assert_eq!(json["docks"][0]["files_count"], 1);
    assert_eq!(json["docks"][0]["total_size"], 3);
    assert_eq!(json["docks"][0]["source_size"], 0);
    assert_eq!(json["docks"][0]["release_size"], 0);
    assert_eq!(json["docks"][0]["source_count"], 0);
    assert_eq!(json["docks"][0]["release_count"], 0);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_storage_stats_with_breakdown() {
    let state = setup_test_state().await.unwrap();
    let (dock_id, _) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri(format!("/api/stats/storage?dock_id={}", dock_id)).body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["source_size"], 1000);
    assert_eq!(json["release_size"], 2000);
    assert_eq!(json["source_count"], 1);
    assert_eq!(json["release_count"], 1);
    assert_eq!(json["docks"][0]["source_size"], 1000);
    assert_eq!(json["docks"][0]["release_size"], 2000);
    assert_eq!(json["docks"][0]["source_count"], 1);
    assert_eq!(json["docks"][0]["release_count"], 1);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_global_storage_stats_with_breakdown() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["source_size"], 1000);
    assert_eq!(json["release_size"], 2000);
    assert_eq!(json["source_count"], 1);
    assert_eq!(json["release_count"], 1);
    assert_eq!(json["docks"][0]["source_size"], 1000);
    assert_eq!(json["docks"][0]["release_size"], 2000);
    assert_eq!(json["docks"][0]["source_count"], 1);
    assert_eq!(json["docks"][0]["release_count"], 1);
    assert!(json["scanned_at"].is_string());
}

async fn setup_storage_test_data(state: &Arc<AppState>) -> (String, String) {
    let dock_dir = tempfile::tempdir().unwrap();
    let dock = state.dock_repo
        .create("test-dock", dock_dir.path().to_str().unwrap(), "{owner}/{repo}")
        .await
        .unwrap();

    let git_repo = state.git_repo
        .create("https://github.com/owner1/repo1", &[])
        .await
        .unwrap();

    let item1 = state.sync_item_repo
        .create(NewSyncItem {
            repo_id: git_repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "source".to_string(),
            branch: "main".to_string(),
            source_path: "/".to_string(),
            mirror: true,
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
    state.sync_item_repo
        .update_status(&item1.id, "success", None, Some(1000))
        .await
        .unwrap();

    let item2 = state.sync_item_repo
        .create(NewSyncItem {
            repo_id: git_repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "release".to_string(),
            branch: "main".to_string(),
            source_path: "/".to_string(),
            mirror: true,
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
    state.sync_item_repo
        .update_status(&item2.id, "success", None, Some(2000))
        .await
        .unwrap();

    (dock.id, git_repo.id)
}

#[tokio::test]
async fn test_storage_analysis_global() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage-analysis").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["total_size"], 3000);
    assert_eq!(json["source_size"], 1000);
    assert_eq!(json["release_size"], 2000);
    assert_eq!(json["source_count"], 1);
    assert_eq!(json["release_count"], 1);
}

#[tokio::test]
async fn test_storage_analysis_by_dock() {
    let state = setup_test_state().await.unwrap();
    let (_dock_id, _) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage-analysis?group_by=dock").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["dock_name"], "test-dock");
    assert_eq!(arr[0]["total_size"], 3000);
    assert_eq!(arr[0]["source_size"], 1000);
    assert_eq!(arr[0]["release_size"], 2000);
    assert_eq!(arr[0]["source_count"], 1);
    assert_eq!(arr[0]["release_count"], 1);
}

#[tokio::test]
async fn test_storage_analysis_by_repo() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage-analysis?group_by=repository").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["repo_owner"], "owner1");
    assert_eq!(arr[0]["repo_name"], "repo1");
    assert_eq!(arr[0]["total_size"], 3000);
    assert_eq!(arr[0]["source_size"], 1000);
    assert_eq!(arr[0]["release_size"], 2000);
    assert_eq!(arr[0]["source_count"], 1);
    assert_eq!(arr[0]["release_count"], 1);
}

#[tokio::test]
async fn test_storage_analysis_by_dock_repo() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage-analysis?group_by=dock_repository").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["dock_name"], "test-dock");
    assert_eq!(arr[0]["repo_owner"], "owner1");
    assert_eq!(arr[0]["repo_name"], "repo1");
    assert_eq!(arr[0]["total_size"], 3000);
    assert_eq!(arr[0]["source_size"], 1000);
    assert_eq!(arr[0]["release_size"], 2000);
}

#[tokio::test]
async fn test_storage_analysis_by_dock_with_filter() {
    let state = setup_test_state().await.unwrap();
    let (dock_id, _) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri(format!("/api/stats/storage-analysis?group_by=dock&dock_id={}", dock_id)).body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["dock_name"], "test-dock");
    assert_eq!(arr[0]["total_size"], 3000);
}
