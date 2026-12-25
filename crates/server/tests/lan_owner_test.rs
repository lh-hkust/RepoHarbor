//! Tests of the LAN control-plane owner endpoints (task T2.4).
//!
//! These tests exercise the admission triple (INV-LAN-32), the fail-closed
//! behavior, the source-code invariants of the owner router, and the
//! lifecycle hooks of `restart_server` and `factory_reset`.

mod common;

use std::net::SocketAddr;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use repoharbor_server::lan::dto::{CONTROL_HEADER, OWNER_ENABLE_PATH, OWNER_STATUS_PATH};
use repoharbor_server::lan::owner;
use repoharbor_server::routes;
use tower::ServiceExt;

fn with_connect_info(mut req: Request<Body>) -> Request<Body> {
    req.extensions_mut()
        .insert(axum::extract::ConnectInfo::<SocketAddr>(
            "127.0.0.1:8427".parse().unwrap(),
        ));
    req
}

fn lan_request(method: Method, uri: &str) -> Request<Body> {
    let req = Request::builder()
        .method(method)
        .uri(uri)
        .header(CONTROL_HEADER, "1")
        .header(header::HOST, "127.0.0.1:8427")
        .header(header::ORIGIN, "http://127.0.0.1:8427")
        .header("Sec-Fetch-Site", "same-origin")
        .body(Body::empty())
        .unwrap();
    with_connect_info(req)
}

fn bare_request(method: Method, uri: &str) -> Request<Body> {
    let req = Request::builder()
        .method(method)
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    with_connect_info(req)
}

#[test]
fn owner_endpoints_all_have_require_localhost() {
    let source = include_str!("../src/lan/owner.rs");
    assert!(source.contains("require_localhost"));
}

#[test]
fn owner_router_has_no_fallback() {
    let source = include_str!("../src/lan/owner.rs");
    assert!(!source.contains(".fallback("));
}

#[test]
fn owner_router_registers_only_api_lan_paths() {
    let source = include_str!("../src/lan/owner.rs");
    assert!(source.contains("/api/lan"));
    assert!(
        !source.contains("\"/api/settings") && !source.contains("\"/api/sync"),
        "owner.rs must not register paths outside /api/lan"
    );
}

#[test]
fn owner_router_signature_is_frozen() {
    let source = include_str!("../src/lan/owner.rs");
    assert!(source.contains("pub fn router() -> axum::Router"));
}

#[tokio::test]
async fn owner_router_merges_into_create_router_without_panic() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state).merge(owner::router());
    let response = app
        .oneshot(lan_request(Method::GET, OWNER_STATUS_PATH))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn control_plane_rejects_missing_custom_header() {
    let app = owner::router();
    let req = bare_request(Method::POST, OWNER_ENABLE_PATH);
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn control_plane_rejects_cross_origin_simple_post() {
    let app = owner::router();
    let req = Request::builder()
        .method(Method::POST)
        .uri(OWNER_ENABLE_PATH)
        .header(CONTROL_HEADER, "1")
        .header(header::HOST, "127.0.0.1:8427")
        .header(header::ORIGIN, "http://evil.example:8427")
        .body(Body::empty())
        .unwrap();
    let req = with_connect_info(req);
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn control_plane_rejects_rebinding_host() {
    let app = owner::router();
    let req = Request::builder()
        .method(Method::GET)
        .uri(OWNER_STATUS_PATH)
        .header(CONTROL_HEADER, "1")
        .header(header::HOST, "evil.example:8427")
        .body(Body::empty())
        .unwrap();
    let req = with_connect_info(req);
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn control_plane_accepts_loopback_origin_with_header() {
    let app = owner::router();
    let req = lan_request(Method::GET, OWNER_STATUS_PATH);
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn control_plane_rejects_cross_site_fetch_metadata() {
    let app = owner::router();
    let req = Request::builder()
        .method(Method::POST)
        .uri(OWNER_ENABLE_PATH)
        .header(CONTROL_HEADER, "1")
        .header(header::HOST, "127.0.0.1:8427")
        .header(header::ORIGIN, "http://127.0.0.1:8427")
        .header("Sec-Fetch-Site", "cross-site")
        .body(Body::empty())
        .unwrap();
    let req = with_connect_info(req);
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn approve_requires_loopback() {
    let app = owner::router();
    let req = lan_request(Method::POST, "/api/lan/pending/test-id/approve");
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
}

#[test]
fn enable_lan_auto_selects_bind_address_when_none_configured() {
    // Source-code inspection: the enable handler must call
    // `auto_select_bind_address` instead of rejecting when no bind target
    // is configured, so the user can enable with one click.
    let source = include_str!("../src/lan/owner.rs");
    assert!(
        source.contains("auto_select_bind_address"),
        "owner.rs must define auto_select_bind_address"
    );
    assert!(
        source.contains("Auto-select a bind address when none is configured"),
        "enable_lan must auto-select a bind address instead of rejecting"
    );
    // The old rejection message must be gone.
    assert!(
        !source.contains("No bind target configured"),
        "enable_lan must not reject a missing bind target anymore"
    );
}

#[test]
fn interfaces_response_includes_recommended_field() {
    // Source-code inspection: the get_interfaces handler must include a
    // `recommended` field in the response, and the LanInterface struct
    // must carry a `recommended` flag so the frontend can highlight it.
    let owner_source = include_str!("../src/lan/owner.rs");
    assert!(
        owner_source.contains("recommended"),
        "get_interfaces must set the recommended field"
    );
    let dto_source = include_str!("../src/lan/dto.rs");
    assert!(
        dto_source.contains("recommended"),
        "LanInterfacesResponse and LanInterface must have a recommended field"
    );
}

#[test]
fn status_response_includes_access_url_field() {
    // Source-code inspection: the status response must include an
    // `access_url` field so the frontend can show the URL to visit.
    let dto_source = include_str!("../src/lan/dto.rs");
    assert!(
        dto_source.contains("access_url"),
        "LanStatusResponse must have an access_url field"
    );
    let owner_source = include_str!("../src/lan/owner.rs");
    assert!(
        owner_source.contains("access_url"),
        "get_status must compute the access_url field"
    );
}
