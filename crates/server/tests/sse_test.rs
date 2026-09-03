use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::SqliteRepository;
use repoharbor_core::models::*;
use repoharbor_core::repository::{
    DatabaseRepository, DockRepository, GitRepoRepository, SyncItemRepository,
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

async fn get_item_id(state: &Arc<AppState>) -> String {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let items = item_db.list(ItemFilter::default()).await.unwrap();
    items[0].id.clone()
}

async fn submit_preview_task(state: &Arc<AppState>) -> String {
    let item_id = get_item_id(state).await;
    let app = routes::create_router(state.clone());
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
    results[0]["task_id"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn test_cancel_404_not_found() {
    let state = setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/tasks/nonexistent-id/cancel")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_cancel_200() {
    let state = setup_test_state().await;
    let task_id = submit_preview_task(&state).await;

    let app = routes::create_router(state);
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/tasks/{}/cancel", task_id))
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"].as_str().unwrap(), "cancel_requested");
}

#[tokio::test]
async fn test_sse_404_not_found() {
    let state = setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("GET")
        .uri("/api/tasks/nonexistent-id/events")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_sse_200_content_type() {
    let state = setup_test_state().await;
    let task_id = submit_preview_task(&state).await;

    let app = routes::create_router(state);
    let req = Request::builder()
        .method("GET")
        .uri(format!("/api/tasks/{}/events", task_id))
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let content_type = resp
        .headers()
        .get("content-type")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(content_type.contains("text/event-stream"));
}
