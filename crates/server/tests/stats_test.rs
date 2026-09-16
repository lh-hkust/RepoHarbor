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

#[tokio::test]
async fn test_global_stats_empty() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage")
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
    assert_eq!(json["total_docks"], 0);
    assert_eq!(json["total_repos"], 0);
    assert_eq!(json["total_sync_items"], 0);
    assert_eq!(json["dock_path_size"]["files_count"], 0);
    assert_eq!(json["dock_path_size"]["total_size"], 0);
    assert_eq!(json["sync_items_size"]["total"], 0);
    assert_eq!(json["sync_items_size"]["source_size"], 0);
    assert_eq!(json["sync_items_size"]["release_size"], 0);
    assert_eq!(json["sync_items_size"]["source_count"], 0);
    assert_eq!(json["sync_items_size"]["release_count"], 0);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_global_stats_with_dock() {
    let state = setup_test_state().await.unwrap();

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("file1.txt"), "hello").unwrap();
    std::fs::write(dock_dir.path().join("file2.txt"), "world!").unwrap();

    state
        .dock_repo
        .create(
            "test-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage")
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
    assert_eq!(json["total_docks"], 1);
    assert_eq!(json["dock_path_size"]["files_count"], 2);
    assert_eq!(json["dock_path_size"]["total_size"], 11);
    assert_eq!(json["sync_items_size"]["source_size"], 0);
    assert_eq!(json["sync_items_size"]["release_size"], 0);
    assert_eq!(json["sync_items_size"]["source_count"], 0);
    assert_eq!(json["sync_items_size"]["release_count"], 0);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_single_dock_stats_not_found() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage?dock_id=nonexistent")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_single_dock_stats() {
    let state = setup_test_state().await.unwrap();

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("a.txt"), "aaa").unwrap();

    let dock = state
        .dock_repo
        .create(
            "my-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage?dock_id={}", dock.id))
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
    assert_eq!(json["total_docks"], 1);
    assert_eq!(json["docks"][0]["dock_name"], "my-dock");
    assert_eq!(json["docks"][0]["dock_path_size"]["files_count"], 1);
    assert_eq!(json["docks"][0]["dock_path_size"]["total_size"], 3);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_size"], 0);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_size"], 0);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_count"], 0);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_count"], 0);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_storage_stats_with_breakdown() {
    let state = setup_test_state().await.unwrap();
    let (dock_id, _) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage?dock_id={}", dock_id))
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
    assert_eq!(json["sync_items_size"]["source_size"], 1000);
    assert_eq!(json["sync_items_size"]["release_size"], 2000);
    assert_eq!(json["sync_items_size"]["source_count"], 1);
    assert_eq!(json["sync_items_size"]["release_count"], 1);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_size"], 1000);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_size"], 2000);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_count"], 1);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_count"], 1);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_global_storage_stats_with_breakdown() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage")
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
    assert_eq!(json["sync_items_size"]["source_size"], 1000);
    assert_eq!(json["sync_items_size"]["release_size"], 2000);
    assert_eq!(json["sync_items_size"]["source_count"], 1);
    assert_eq!(json["sync_items_size"]["release_count"], 1);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_size"], 1000);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_size"], 2000);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_count"], 1);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_count"], 1);
    assert!(json["scanned_at"].is_string());
}

async fn setup_storage_test_data(state: &Arc<AppState>) -> (String, String) {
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
        .update_status(&item1.id, "success", None, Some(1000))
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
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-analysis")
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
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-analysis?group_by=dock")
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
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-analysis?group_by=repository")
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
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-analysis?group_by=dock_repository")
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
        .oneshot(
            Request::builder()
                .uri(format!(
                    "/api/stats/storage-analysis?group_by=dock&dock_id={}",
                    dock_id
                ))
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
    assert_eq!(arr[0]["dock_name"], "test-dock");
    assert_eq!(arr[0]["total_size"], 3000);
}

#[tokio::test]
async fn test_storage_overview_empty() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert_eq!(json["total_repos"], 0);
    assert!(json["program_data_size"].is_u64() || json["program_data_size"].is_i64());
    assert!(json["cache_size"].is_u64() || json["cache_size"].is_i64());
    assert!(json["disk_total_bytes"].is_u64() || json["disk_total_bytes"].is_i64());
    assert!(json["disk_used_bytes"].is_u64() || json["disk_used_bytes"].is_i64());
    assert!(json["disk_available_bytes"].is_u64() || json["disk_available_bytes"].is_i64());
}

#[tokio::test]
async fn test_storage_overview_with_repos() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert_eq!(json["total_repos"], 1);
}

#[tokio::test]
async fn test_storage_trend_empty() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    assert_eq!(arr.len(), 0);
}

#[tokio::test]
async fn test_storage_trend_with_data() {
    let state = setup_test_state().await.unwrap();

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: yesterday.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 1200,
        sync_items_size: 600,
        source_size: 400,
        release_size: 200,
        files_count: 120,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    assert_eq!(arr[0]["date"], yesterday);
    assert_eq!(arr[1]["date"], today);
    assert_eq!(arr[0]["growth_rate"], serde_json::Value::Null);
    assert!(arr[1]["growth_rate"].is_f64());
    let rate = arr[1]["growth_rate"].as_f64().unwrap();
    let expected_rate = ((1800.0 - 1500.0) / 1500.0) * 100.0;
    assert!((rate - expected_rate).abs() < 0.01);
    assert_eq!(arr[0]["anomaly"], false);
    assert_eq!(arr[1]["anomaly"], true);
    assert_eq!(arr[1]["anomaly_type"], "growth");
}

#[tokio::test]
async fn test_storage_trend_anomaly() {
    let state = setup_test_state().await.unwrap();

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: yesterday.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 5000,
        sync_items_size: 3000,
        source_size: 2000,
        release_size: 1000,
        files_count: 500,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    assert_eq!(arr[1]["anomaly"], true);
    assert_eq!(arr[1]["anomaly_type"], "growth");
}

#[tokio::test]
async fn test_storage_snapshot_conflict() {
    let state = setup_test_state().await.unwrap();
    state
        .snapshot_in_progress
        .store(true, std::sync::atomic::Ordering::SeqCst);

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/stats/storage-snapshot")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_storage_snapshot_accept() {
    let state = setup_test_state().await.unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/stats/storage-snapshot")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::ACCEPTED);
}

#[tokio::test]
async fn test_storage_by_platform_empty() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-by-platform")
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
    assert_eq!(arr.len(), 0);
}

#[tokio::test]
async fn test_storage_by_platform_with_data() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-by-platform")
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
    assert_eq!(arr[0]["platform"], "github");
    assert_eq!(arr[0]["total_size"], 3000);
    assert_eq!(arr[0]["source_size"], 1000);
    assert_eq!(arr[0]["release_size"], 2000);
    assert_eq!(arr[0]["source_count"], 1);
    assert_eq!(arr[0]["release_count"], 1);
    assert_eq!(arr[0]["repo_count"], 1);
}

#[tokio::test]
async fn test_storage_top_repos_empty() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos")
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
    assert_eq!(arr.len(), 0);
}

#[tokio::test]
async fn test_storage_top_repos_with_data() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos")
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
    assert_eq!(arr[0]["repo_name"], "repo1");
    assert_eq!(arr[0]["repo_owner"], "owner1");
    assert_eq!(arr[0]["dock_name"], "test-dock");
    assert_eq!(arr[0]["platform"], "github");
    assert_eq!(arr[0]["storage_size"], 3000);
    assert_eq!(arr[0]["sync_items_count"], 2);
    assert_eq!(arr[0]["source_count"], 1);
    assert_eq!(arr[0]["release_count"], 1);
}

#[tokio::test]
async fn test_storage_top_repos_with_limit() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos?limit=20")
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
}

#[tokio::test]
async fn test_storage_trend_stale_data_gap() {
    let state = setup_test_state().await.unwrap();

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let three_days_ago = (chrono::Utc::now().date_naive() - chrono::Duration::days(3))
        .format("%Y-%m-%d")
        .to_string();

    let snap_old = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: three_days_ago.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", three_days_ago),
    };
    state.storage_snapshot_repo.upsert(snap_old).await.unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 1200,
        sync_items_size: 600,
        source_size: 400,
        release_size: 200,
        files_count: 120,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    assert_eq!(arr[0]["growth_rate"], serde_json::Value::Null);
    assert_eq!(arr[1]["growth_rate"], serde_json::Value::Null);
    assert_eq!(arr[1]["anomaly"], false);
}

#[tokio::test]
async fn test_storage_trend_divide_by_zero() {
    let state = setup_test_state().await.unwrap();

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: yesterday.clone(),
        dock_path_size: 0,
        sync_items_size: 0,
        source_size: 0,
        release_size: 0,
        files_count: 0,
        sync_items_count: 0,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    assert_eq!(arr[1]["growth_rate"], serde_json::Value::Null);
    assert_eq!(arr[1]["anomaly"], false);
}

#[tokio::test]
async fn test_storage_trend_shrink_anomaly() {
    let state = setup_test_state().await.unwrap();

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: yesterday.clone(),
        dock_path_size: 5000,
        sync_items_size: 5000,
        source_size: 3000,
        release_size: 2000,
        files_count: 500,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 1000,
        sync_items_size: 1000,
        source_size: 500,
        release_size: 500,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    assert_eq!(arr[1]["anomaly"], true);
    assert_eq!(arr[1]["anomaly_type"], "shrink");
}

#[tokio::test]
async fn test_storage_by_platform_with_dock_filter() {
    let state = setup_test_state().await.unwrap();
    let (dock_id, _) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!(
                    "/api/stats/storage-by-platform?dock_id={}",
                    dock_id
                ))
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
    assert_eq!(arr[0]["platform"], "github");
    assert_eq!(arr[0]["total_size"], 3000);
}

#[tokio::test]
async fn test_storage_top_repos_with_dock_filter() {
    let state = setup_test_state().await.unwrap();
    let (dock_id, _) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage-top-repos?dock_id={}", dock_id))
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
    assert_eq!(arr[0]["repo_name"], "repo1");
    assert_eq!(arr[0]["storage_size"], 3000);
}

#[tokio::test]
async fn test_storage_trend_with_dock_filter() {
    let state = setup_test_state().await.unwrap();
    let (dock_id, _) = setup_storage_test_data(&state).await;

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: Some(dock_id.clone()),
        snapshot_date: yesterday.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: Some(dock_id.clone()),
        snapshot_date: today.clone(),
        dock_path_size: 1200,
        sync_items_size: 600,
        source_size: 400,
        release_size: 200,
        files_count: 120,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage-trend?dock_id={}", dock_id))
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
    assert_eq!(arr[0]["date"], yesterday);
    assert_eq!(arr[1]["date"], today);
}

#[tokio::test]
async fn test_storage_top_repos_limit_50() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos?limit=50")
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
}

#[tokio::test]
async fn test_storage_top_repos_invalid_limit() {
    let state = setup_test_state().await.unwrap();
    setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos?limit=999")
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
}
