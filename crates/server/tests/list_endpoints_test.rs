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

async fn setup_docks_with_sizes(state: &Arc<AppState>) -> (String, String) {
    let dock_dir1 = tempfile::tempdir().unwrap();
    let dock1 = state
        .dock_repo
        .create(
            "dock-small",
            dock_dir1.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let dock_dir2 = tempfile::tempdir().unwrap();
    let dock2 = state
        .dock_repo
        .create(
            "dock-large",
            dock_dir2.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let git_repo = state
        .git_repo
        .create("https://github.com/owner1/repo1", &[])
        .await
        .unwrap();

    let item1 = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: git_repo.id.clone(),
            dock_id: dock1.id.clone(),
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
    state
        .sync_item_repo
        .update_status(&item1.id, "success", None, Some(500))
        .await
        .unwrap();

    let item2 = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: git_repo.id.clone(),
            dock_id: dock2.id.clone(),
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
    state
        .sync_item_repo
        .update_status(&item2.id, "success", None, Some(5000))
        .await
        .unwrap();

    (dock1.id, dock2.id)
}

async fn setup_repos_with_sizes(state: &Arc<AppState>) -> (String, String) {
    let dock_dir = tempfile::tempdir().unwrap();
    let dock = state
        .dock_repo
        .create(
            "test-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let git_repo1 = state
        .git_repo
        .create("https://github.com/owner1/repo1", &[])
        .await
        .unwrap();

    let git_repo2 = state
        .git_repo
        .create("https://github.com/owner2/repo2", &[])
        .await
        .unwrap();

    let item1 = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: git_repo1.id.clone(),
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
    state
        .sync_item_repo
        .update_status(&item1.id, "success", None, Some(300))
        .await
        .unwrap();

    let item2 = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: git_repo2.id.clone(),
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
    state
        .sync_item_repo
        .update_status(&item2.id, "success", None, Some(8000))
        .await
        .unwrap();

    (git_repo1.id, git_repo2.id)
}

// === DOCKS ===

#[tokio::test]
async fn test_list_docks_returns_total_size() {
    let state = setup_test_state().await.unwrap();
    setup_docks_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/docks")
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
    assert_eq!(arr.len(), 2);

    for item in arr {
        assert!(item["total_size"].is_i64(), "total_size should be present");
    }
}

#[tokio::test]
async fn test_list_docks_sort_by_size_desc() {
    let state = setup_test_state().await.unwrap();
    setup_docks_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/docks?sort_by=size&sort_order=desc")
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
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["name"], "dock-large");
    assert_eq!(arr[0]["total_size"], 5000);
    assert_eq!(arr[1]["name"], "dock-small");
    assert_eq!(arr[1]["total_size"], 500);
}

#[tokio::test]
async fn test_list_docks_sort_by_size_asc() {
    let state = setup_test_state().await.unwrap();
    setup_docks_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/docks?sort_by=size&sort_order=asc")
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
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["name"], "dock-small");
    assert_eq!(arr[1]["name"], "dock-large");
}

#[tokio::test]
async fn test_list_docks_size_filter_min() {
    let state = setup_test_state().await.unwrap();
    setup_docks_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/docks?size_min=1000")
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
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["name"], "dock-large");
}

#[tokio::test]
async fn test_list_docks_size_filter_max() {
    let state = setup_test_state().await.unwrap();
    setup_docks_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/docks?size_max=1000")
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
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["name"], "dock-small");
}

// === REPOSITORIES ===

#[tokio::test]
async fn test_list_repositories_returns_total_size() {
    let state = setup_test_state().await.unwrap();
    setup_repos_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/repositories")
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
    assert_eq!(arr.len(), 2);

    for item in arr {
        assert!(item["total_size"].is_i64(), "total_size should be present");
    }
}

#[tokio::test]
async fn test_list_repositories_sort_by_size_desc() {
    let state = setup_test_state().await.unwrap();
    setup_repos_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/repositories?sort_by=size&sort_order=desc")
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
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["repo"], "repo2");
    assert_eq!(arr[0]["total_size"], 8000);
    assert_eq!(arr[1]["repo"], "repo1");
    assert_eq!(arr[1]["total_size"], 300);
}

#[tokio::test]
async fn test_list_repositories_sort_by_size_asc() {
    let state = setup_test_state().await.unwrap();
    setup_repos_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/repositories?sort_by=size&sort_order=asc")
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
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["repo"], "repo1");
    assert_eq!(arr[1]["repo"], "repo2");
}

#[tokio::test]
async fn test_list_repositories_size_filter_min() {
    let state = setup_test_state().await.unwrap();
    setup_repos_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/repositories?size_min=1000")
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
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["repo"], "repo2");
}

#[tokio::test]
async fn test_list_repositories_size_filter_max() {
    let state = setup_test_state().await.unwrap();
    setup_repos_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/repositories?size_max=1000")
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
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["repo"], "repo1");
}

// === SYNC ITEMS ===

#[tokio::test]
async fn test_list_items_sort_by_size_desc() {
    let state = setup_test_state().await.unwrap();
    let dock_dir = tempfile::tempdir().unwrap();
    let dock = state
        .dock_repo
        .create(
            "test-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let git_repo = state
        .git_repo
        .create("https://github.com/owner1/repo1", &[])
        .await
        .unwrap();

    let item1 = state
        .sync_item_repo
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
    state
        .sync_item_repo
        .update_status(&item1.id, "success", None, Some(100))
        .await
        .unwrap();

    let item2 = state
        .sync_item_repo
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
    state
        .sync_item_repo
        .update_status(&item2.id, "success", None, Some(9999))
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/sync-items?sort_by=size&sort_order=desc")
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
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["storage_size"], 9999);
    assert_eq!(arr[1]["storage_size"], 100);
}

#[tokio::test]
async fn test_list_items_size_filter() {
    let state = setup_test_state().await.unwrap();
    let dock_dir = tempfile::tempdir().unwrap();
    let dock = state
        .dock_repo
        .create(
            "test-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let git_repo = state
        .git_repo
        .create("https://github.com/owner1/repo1", &[])
        .await
        .unwrap();

    let item1 = state
        .sync_item_repo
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
    state
        .sync_item_repo
        .update_status(&item1.id, "success", None, Some(100))
        .await
        .unwrap();

    let item2 = state
        .sync_item_repo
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
    state
        .sync_item_repo
        .update_status(&item2.id, "success", None, Some(9999))
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/sync-items?size_min=500")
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
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["storage_size"], 9999);
}

#[tokio::test]
async fn test_list_items_size_filter_max() {
    let state = setup_test_state().await.unwrap();
    let dock_dir = tempfile::tempdir().unwrap();
    let dock = state
        .dock_repo
        .create(
            "test-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let git_repo = state
        .git_repo
        .create("https://github.com/owner1/repo1", &[])
        .await
        .unwrap();

    let item1 = state
        .sync_item_repo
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
    state
        .sync_item_repo
        .update_status(&item1.id, "success", None, Some(100))
        .await
        .unwrap();

    let item2 = state
        .sync_item_repo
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
    state
        .sync_item_repo
        .update_status(&item2.id, "success", None, Some(9999))
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/sync-items?size_max=500")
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
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["storage_size"], 100);
}

#[tokio::test]
async fn test_list_docks_sort_by_size_default_order() {
    let state = setup_test_state().await.unwrap();
    setup_docks_with_sizes(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/docks?sort_by=size")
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
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["name"], "dock-large");
    assert_eq!(arr[1]["name"], "dock-small");
}

#[tokio::test]
async fn test_list_items_sort_by_size_asc() {
    let state = setup_test_state().await.unwrap();
    let dock_dir = tempfile::tempdir().unwrap();
    let dock = state
        .dock_repo
        .create(
            "test-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let git_repo = state
        .git_repo
        .create("https://github.com/owner1/repo1", &[])
        .await
        .unwrap();

    let item1 = state
        .sync_item_repo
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
    state
        .sync_item_repo
        .update_status(&item1.id, "success", None, Some(100))
        .await
        .unwrap();

    let item2 = state
        .sync_item_repo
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
    state
        .sync_item_repo
        .update_status(&item2.id, "success", None, Some(9999))
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/sync-items?sort_by=size&sort_order=asc")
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
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["storage_size"], 100);
    assert_eq!(arr[1]["storage_size"], 9999);
}
