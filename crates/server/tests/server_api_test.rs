mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_server::routes;
use std::sync::atomic::Ordering;
use tower::ServiceExt;

#[tokio::test]
async fn test_api_pause() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("POST")
        .uri("/api/server/pause")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    assert_eq!(&body[..], b"Pausing");
    assert!(state.is_paused.load(Ordering::SeqCst));
}

#[tokio::test]
async fn test_api_resume() {
    let state = common::setup_test_state().await;
    state.is_paused.store(true, Ordering::SeqCst);

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/server/resume")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    assert_eq!(&body[..], b"Resuming");
    assert!(!state.is_paused.load(Ordering::SeqCst));
}

#[tokio::test]
async fn test_api_pause_idempotent() {
    let state = common::setup_test_state().await;
    state.is_paused.store(true, Ordering::SeqCst);

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/server/pause")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    assert_eq!(&body[..], b"Already paused");
}

#[tokio::test]
async fn test_api_resume_idempotent() {
    let state = common::setup_test_state().await;

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/server/resume")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    assert_eq!(&body[..], b"Already running");
}

#[tokio::test]
async fn test_api_pause_during_shutdown() {
    let state = common::setup_test_state().await;
    state.shutdown_flag.store(true, Ordering::SeqCst);

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/server/pause")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    assert_eq!(&body[..], b"Server is shutting down");
    assert!(!state.is_paused.load(Ordering::SeqCst));
}
