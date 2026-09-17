mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_server::routes;
use tower::ServiceExt;
use uuid::Uuid;

async fn setup_app_with_dock(dock_root: &str) -> (axum::Router, String) {
    let state = common::setup_test_state().await;
    let dock = state
        .dock_repo
        .create("test-dock", dock_root, "flat")
        .await
        .unwrap();
    let app = routes::create_router(state);
    (app, dock.id)
}

fn to_url_path(path: &std::path::Path) -> String {
    path.to_str().unwrap().replace('\\', "/")
}

fn build_query_uri(path: &str, params: &[(&str, &str)]) -> String {
    if params.is_empty() {
        return path.to_string();
    }
    let url = reqwest::Url::parse_with_params("http://localhost", params.iter().cloned()).unwrap();
    format!("{}?{}", path, url.query().unwrap())
}

// Task 21: Dock context valid path access

#[tokio::test]
async fn test_browse_within_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri(
        "/api/fs/browse",
        &[("path", &dock_root), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_validate_within_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let body = serde_json::json!({"path": dock_root, "dock_id": dock_id}).to_string();
    let req = Request::builder()
        .method("POST")
        .uri("/api/fs/validate")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_canonical_within_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri(
        "/api/fs/canonical",
        &[("path", &dock_root), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    std::fs::remove_dir_all(&tmp).ok();
}

// Task 22: Path traversal rejection

#[tokio::test]
async fn test_browse_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let outside = to_url_path(&std::env::temp_dir());
    let uri = build_query_uri(
        "/api/fs/browse",
        &[("path", &outside), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_mkdir_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let outside = to_url_path(&std::env::temp_dir());
    let body = serde_json::json!({"path": outside, "dock_id": dock_id}).to_string();
    let req = Request::builder()
        .method("POST")
        .uri("/api/fs/mkdir")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    std::fs::remove_dir_all(&tmp).ok();
}

// Task 23: 400 errors

#[tokio::test]
async fn test_browse_missing_dock_id() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, _dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri("/api/fs/browse", &[("path", &dock_root)]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_browse_empty_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri("/api/fs/browse", &[("path", ""), ("dock_id", &dock_id)]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_browse_relative_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri(
        "/api/fs/browse",
        &[("path", "../outside"), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    std::fs::remove_dir_all(&tmp).ok();
}

// Task 24: System endpoints

#[tokio::test]
async fn test_system_browse_any_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let path = to_url_path(&tmp);
    let (app, _dock_id) = setup_app_with_dock(&path).await;

    let uri = build_query_uri("/api/fs/system-browse", &[("path", &path)]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_system_browse_relative_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, _dock_id) = setup_app_with_dock(&dock_root).await;

    let uri = build_query_uri("/api/fs/system-browse", &[("path", "../outside")]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_system_canonical_nonexistent() {
    let nonexistent = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    let path = to_url_path(&nonexistent);
    let (app, _dock_id) = setup_app_with_dock(&path).await;

    let uri = build_query_uri("/api/fs/system-canonical", &[("path", &path)]);
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_validate_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let outside = to_url_path(&std::env::temp_dir());
    let body = serde_json::json!({"path": outside, "dock_id": dock_id}).to_string();
    let req = Request::builder()
        .method("POST")
        .uri("/api/fs/validate")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_canonical_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let outside = to_url_path(&std::env::temp_dir());
    let uri = build_query_uri(
        "/api/fs/canonical",
        &[("path", &outside), ("dock_id", &dock_id)],
    );
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_mkdir_within_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let dock_root = to_url_path(&tmp);
    let (app, dock_id) = setup_app_with_dock(&dock_root).await;

    let new_dir = tmp.join("new_subdir");
    let new_dir_str = to_url_path(&new_dir);
    let body = serde_json::json!({"path": new_dir_str, "dock_id": dock_id}).to_string();
    let req = Request::builder()
        .method("POST")
        .uri("/api/fs/mkdir")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert!(new_dir.exists());

    std::fs::remove_dir_all(&tmp).ok();
}
