mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_server::routes;
use tower::ServiceExt;

#[tokio::test]
async fn test_get_settings_returns_scheduled_checksum_action_default() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("GET")
        .uri("/api/settings")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["scheduled_checksum_action"].as_str().unwrap(),
        "skip_mismatched"
    );
}

#[tokio::test]
async fn test_update_settings_persists_scheduled_checksum_action() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"scheduled_checksum_action": "overwrite"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let settings = state.settings.read().unwrap();
    assert_eq!(
        settings.scheduled_checksum_action.as_deref(),
        Some("overwrite")
    );
}

#[tokio::test]
async fn test_update_unrelated_setting_preserves_scheduled_checksum_action_default() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::json!({"theme": "dark"}).to_string()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let settings = state.settings.read().unwrap();
    assert_eq!(
        settings.scheduled_checksum_action.as_deref(),
        Some("skip_mismatched")
    );
}
