mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::ItemFilter;
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::sync::Arc;
use tower::ServiceExt;

async fn get_item_id(state: &Arc<AppState>) -> String {
    let items = state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap();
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
    let state = common::setup_test_state_with_data().await;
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
    let state = common::setup_test_state_with_data().await;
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
    let state = common::setup_test_state_with_data().await;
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
    let state = common::setup_test_state_with_data().await;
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
