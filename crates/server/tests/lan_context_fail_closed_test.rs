//! Tests of the fail-closed behavior when the LAN context is not installed
//! (task T2.4).
//!
//! This test binary never installs a LAN context. Every owner endpoint,
//! including read-only ones, must return 503 `lan_unavailable`.

mod common;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use repoharbor_server::lan::context;
use repoharbor_server::lan::dto::CONTROL_HEADER;
use repoharbor_server::lan::owner;
use tower::ServiceExt;

#[tokio::test]
async fn owner_endpoints_return_503_when_context_missing() {
    assert!(context::get().is_none(), "no context should be installed");

    let app = owner::router();
    let endpoints: [(Method, &str); 17] = [
        (Method::GET, "/api/lan/settings"),
        (Method::GET, "/api/lan/status"),
        (Method::GET, "/api/lan/interfaces"),
        (Method::POST, "/api/lan/enable"),
        (Method::POST, "/api/lan/disable"),
        (Method::GET, "/api/lan/cert/fingerprint"),
        (Method::GET, "/api/lan/cert/ca"),
        (Method::POST, "/api/lan/cert/resign"),
        (Method::POST, "/api/lan/invites"),
        (Method::GET, "/api/lan/invites"),
        (Method::DELETE, "/api/lan/invites/test-id"),
        (Method::GET, "/api/lan/pending"),
        (Method::POST, "/api/lan/pending/test-id/approve"),
        (Method::POST, "/api/lan/pending/test-id/reject"),
        (Method::GET, "/api/lan/sessions"),
        (Method::DELETE, "/api/lan/sessions/test-id"),
        (Method::POST, "/api/lan/sessions/revoke-all"),
    ];

    for (method, path) in &endpoints {
        let mut req = Request::builder()
            .method(method.clone())
            .uri(*path)
            .header(CONTROL_HEADER, "1")
            .header(header::HOST, "127.0.0.1:8427")
            .header(header::ORIGIN, "http://127.0.0.1:8427")
            .header("Sec-Fetch-Site", "same-origin")
            .body(Body::empty())
            .unwrap();
        req.extensions_mut()
            .insert(axum::extract::ConnectInfo::<std::net::SocketAddr>(
                "127.0.0.1:8427".parse().unwrap(),
            ));
        let response = app.clone().oneshot(req).await.unwrap();
        assert_eq!(
            response.status(),
            StatusCode::SERVICE_UNAVAILABLE,
            "{method} {path} should return 503 when context is missing"
        );
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let text = String::from_utf8(body.to_vec()).unwrap();
        assert!(
            text.contains("lan_unavailable"),
            "{method} {path} body should contain lan_unavailable"
        );
    }
}
