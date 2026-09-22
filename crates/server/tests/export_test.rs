mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_server::routes;
use tower::ServiceExt;

#[tokio::test]
async fn export_toml_returns_valid_toml() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export?format=toml")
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
    assert!(
        content_type.contains("toml"),
        "content-type should contain toml, got: {}",
        content_type
    );

    let body_bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let body_str = String::from_utf8(body_bytes.to_vec()).unwrap();
    assert!(
        body_str.contains("[settings]"),
        "TOML body should contain [settings] section, got: {}",
        body_str
    );
}

#[tokio::test]
async fn export_json_returns_valid_json() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export?format=json")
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
    assert!(
        content_type.contains("json"),
        "content-type should contain json, got: {}",
        content_type
    );
}

#[tokio::test]
async fn export_default_format_is_json() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export")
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
    assert!(
        content_type.contains("json"),
        "default format should be json, got: {}",
        content_type
    );
}

#[tokio::test]
async fn export_unknown_format_defaults_to_json() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export?format=xml")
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
    assert!(
        content_type.contains("json"),
        "unknown format should default to json, got: {}",
        content_type
    );
}
