mod common;

use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use axum::response::Response;
use repoharbor_server::routes;
use tower::ServiceExt;

/// Picks any file from `frontend/dist/assets` so the test does not depend on
/// one particular content hash staying stable across frontend rebuilds.
fn any_hashed_asset_path() -> String {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../frontend/dist/assets");
    let entry = std::fs::read_dir(dir)
        .expect("failed to open frontend/dist/assets; build the frontend first")
        .filter_map(|entry| entry.ok())
        .find(|entry| entry.file_type().map(|t| t.is_file()).unwrap_or(false))
        .expect("frontend/dist/assets contains no built asset");
    let name = entry
        .file_name()
        .into_string()
        .expect("asset file name is not valid UTF-8");
    format!("/assets/{name}")
}

fn cache_control_of(response: &Response) -> Option<&str> {
    response
        .headers()
        .get(header::CACHE_CONTROL)
        .and_then(|value| value.to_str().ok())
}

#[tokio::test]
async fn test_root_serves_index_with_no_store() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(Request::builder().uri("/").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(cache_control_of(&response), Some("no-store"));
}

#[tokio::test]
async fn test_index_html_serves_with_no_store() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/index.html")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(cache_control_of(&response), Some("no-store"));
}

#[tokio::test]
async fn test_unknown_route_falls_back_to_index_with_no_store() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/some/unknown/route")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(cache_control_of(&response), Some("no-store"));
}

#[tokio::test]
async fn test_hashed_asset_is_served_immutable() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);
    let asset_path = any_hashed_asset_path();

    let response = app
        .oneshot(
            Request::builder()
                .uri(asset_path.as_str())
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        cache_control_of(&response),
        Some("public, max-age=31536000, immutable")
    );
}
