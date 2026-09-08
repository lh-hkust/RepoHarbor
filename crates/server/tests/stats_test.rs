use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, SettingsRepo, SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::models::*;
use repoharbor_core::repository::{
    ConfigRepository, DestinationRepository, DockRepository, GitRepoRepository, SettingsRepository,
    SyncItemRepository, SyncTaskRepository,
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
    let settings_repo: Arc<dyn SettingsRepository> = Arc::new(SettingsRepo::new(db_conn));

    let cache_dir = tempfile::tempdir()?.keep();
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
    }))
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
}
