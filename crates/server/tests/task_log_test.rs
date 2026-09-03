use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::SqliteRepository;
use repoharbor_core::models::*;
use repoharbor_core::repository::{
    DatabaseRepository, DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tower::ServiceExt;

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

#[tokio::test]
async fn test_cleanup_no_filter_fallback() {
    let state = setup_test_state().await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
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
    assert!(json.get("deleted").is_some());
}

#[tokio::test]
async fn test_cleanup_dry_run_returns_would_delete() {
    let state = setup_test_state().await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"dry_run": true, "status": ["failed"]}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(
        json.get("would_delete").is_some(),
        "response should contain 'would_delete' key, got: {:?}",
        json
    );
}

#[tokio::test]
async fn test_cleanup_with_filter_returns_deleted() {
    let state = setup_test_state().await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"status": ["failed"]}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(
        json.get("deleted").is_some(),
        "response should contain 'deleted' key, got: {:?}",
        json
    );
}

#[tokio::test]
async fn test_cleanup_empty_status_array_does_not_delete_all() {
    let state = setup_test_state().await;
    let db = &*state.db;
    let dock = DockRepository::list(db)
        .await
        .unwrap()
        .into_iter()
        .next()
        .unwrap();
    let item = SyncItemRepository::list(db, repoharbor_core::models::ItemFilter::default())
        .await
        .unwrap()
        .into_iter()
        .next()
        .unwrap();
    let _t1 = SyncTaskRepository::create(
        db,
        repoharbor_core::models::NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock.id.clone()),
            status: "success".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        },
    )
    .await
    .unwrap();
    let _t2 = SyncTaskRepository::create(
        db,
        repoharbor_core::models::NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock.id.clone()),
            status: "failed".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        },
    )
    .await
    .unwrap();

    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"status": []}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let deleted = json.get("deleted").and_then(|v| v.as_u64()).unwrap_or(999);
    assert_eq!(
        deleted, 0,
        "empty status array should not delete any tasks, got deleted={}",
        deleted
    );

    let tasks = SyncTaskRepository::list_by_item(db, &item.id, 100)
        .await
        .unwrap();
    assert_eq!(
        tasks.len(),
        2,
        "both tasks should still exist after cleanup with empty status"
    );
}

#[tokio::test]
async fn test_cleanup_dry_run_no_filter_returns_zero() {
    let state = setup_test_state().await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"dry_run": true}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let would_delete = json
        .get("would_delete")
        .and_then(|v| v.as_u64())
        .unwrap_or(999);
    assert_eq!(
        would_delete, 0,
        "dry_run with no filter should return 0, not count all"
    );
    let message = json.get("message").and_then(|v| v.as_str()).unwrap_or("");
    assert!(
        message.contains("filter required"),
        "should have filter required message, got: {}",
        message
    );
}
