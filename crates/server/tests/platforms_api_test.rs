mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_server::routes;
use tower::ServiceExt;

/// A loopback stand-in of the GitHub API that answers `GET /user` as the
/// test wants. Nothing else is served; every verify route the test drives
/// sends exactly one request to `/user`.
struct MockGithub {
    base: String,
    task: tokio::task::JoinHandle<()>,
}

impl MockGithub {
    /// Starts the stand-in; `status` is the HTTP status it answers `GET /user`
    /// with, and `body` is the JSON document it returns.
    async fn start(status: u16, body: serde_json::Value) -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("failed to bind the stand-in");
        let base = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().route(
            "/user",
            axum::routing::get(move || {
                let body = body.clone();
                async move {
                    (
                        axum::http::StatusCode::from_u16(status).unwrap(),
                        [(axum::http::header::CONTENT_TYPE, "application/json")],
                        axum::Json(body),
                    )
                }
            }),
        );
        let task = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        Self { base, task }
    }

    /// Starts a stand-in that never accepts a connection, so the client's
    /// request fails to connect.
    async fn start_refused() -> Self {
        // Bind and immediately drop the listener so the address refuses.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("failed to bind");
        let addr = listener.local_addr().unwrap();
        drop(listener);
        // Use the address of the dropped listener; connections will fail.
        let base = format!("http://{addr}");
        // Keep a no-op task so the field is satisfied.
        let task = tokio::spawn(async {});
        Self { base, task }
    }

    fn stop(self) {
        self.task.abort();
    }
}

#[tokio::test]
async fn test_verify_token_success() {
    let mock = MockGithub::start(
        200,
        serde_json::json!({
            "id": 12345,
            "login": "octocat",
            "name": "The Octocat",
            "avatar_url": "https://example.com/octocat.png",
            "html_url": "https://example.com/octocat"
        }),
    )
    .await;
    let state = common::setup_test_state_with_account_api(Some(mock.base.clone())).await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"token": "ghp_test_verify_token"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/platforms/github/verify")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["valid"], true);
    assert_eq!(json["login"].as_str().unwrap(), "octocat");
    assert_eq!(json["display_name"].as_str().unwrap(), "The Octocat");
    mock.stop();
}

#[tokio::test]
async fn test_verify_token_invalid_401() {
    let mock = MockGithub::start(401, serde_json::json!({"message": "Bad credentials"})).await;
    let state = common::setup_test_state_with_account_api(Some(mock.base.clone())).await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"token": "ghp_bad_token"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/platforms/github/verify")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["error_code"].as_str().unwrap(),
        "account_invalid_token"
    );
    assert_eq!(json["error_category"].as_str().unwrap(), "auth");
    mock.stop();
}

#[tokio::test]
async fn test_verify_token_forbidden_403() {
    // A 403 without a rate-limit header maps to InsufficientPermissions.
    let mock = MockGithub::start(403, serde_json::json!({"message": "Forbidden"})).await;
    let state = common::setup_test_state_with_account_api(Some(mock.base.clone())).await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"token": "ghp_forbidden_token"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/platforms/github/verify")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["error_code"].as_str().unwrap(),
        "account_insufficient_permissions"
    );
    assert_eq!(json["error_category"].as_str().unwrap(), "auth");
    mock.stop();
}

#[tokio::test]
async fn test_verify_token_rate_limited_429() {
    let mock = MockGithub::start(429, serde_json::json!({"message": "Too Many Requests"})).await;
    let state = common::setup_test_state_with_account_api(Some(mock.base.clone())).await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"token": "ghp_rate_limited_token"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/platforms/github/verify")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["error_code"].as_str().unwrap(), "account_rate_limited");
    assert_eq!(json["error_category"].as_str().unwrap(), "rate_limit");
    mock.stop();
}

#[tokio::test]
async fn test_verify_token_upstream_unavailable() {
    // A stand-in whose address refuses connections: the client cannot reach
    // the platform, which maps to account_upstream_unavailable.
    let mock = MockGithub::start_refused().await;
    let state = common::setup_test_state_with_account_api(Some(mock.base.clone())).await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"token": "ghp_unreachable_token"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/platforms/github/verify")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["error_code"].as_str().unwrap(),
        "account_upstream_unavailable"
    );
    assert_eq!(json["error_category"].as_str().unwrap(), "network");
    mock.stop();
}

#[tokio::test]
async fn test_verify_token_unsupported_platform() {
    // GitLab has no account provider implementation, so the verify route
    // answers account_platform_unsupported without sending a request.
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"token": "glp-gitlab-token"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/platforms/gitlab/verify")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["error_code"].as_str().unwrap(),
        "account_platform_unsupported"
    );
}

#[tokio::test]
async fn test_verify_token_stored_when_body_empty() {
    // The input box was empty: the verify route verifies the token already
    // stored for the platform instead. A token is stored first through the
    // token route, then the verify route is called with an empty body.
    let mock = MockGithub::start(
        200,
        serde_json::json!({"id": 42, "login": "stored-user", "name": null, "avatar_url": null, "html_url": null}),
    )
    .await;
    let state = common::setup_test_state_with_account_api(Some(mock.base.clone())).await;
    let app = routes::create_router(state.clone());

    // Store a token first.
    let set_body = serde_json::json!({"token": "ghp_stored_token"}).to_string();
    let _ = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/platforms/github/token")
                .header("content-type", "application/json")
                .body(Body::from(set_body))
                .unwrap(),
        )
        .await
        .unwrap();

    // Verify with an empty body — the stored token is used.
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/platforms/github/verify")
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
    assert_eq!(json["valid"], true);
    assert_eq!(json["login"].as_str().unwrap(), "stored-user");
    mock.stop();
}

#[tokio::test]
async fn test_verify_token_no_token_stored_and_no_body() {
    // No token stored and no token in the body: the request is asking to
    // verify a token that was never set.
    let mock = MockGithub::start(200, serde_json::json!({"id": 1, "login": "x"})).await;
    let state = common::setup_test_state_with_account_api(Some(mock.base.clone())).await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/platforms/github/verify")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    mock.stop();
}

#[tokio::test]
async fn test_list_platforms() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms")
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
    let arr = json.as_array().unwrap();
    assert!(arr.len() >= 2);
    let names: Vec<String> = arr
        .iter()
        .map(|p| p["platform"].as_str().unwrap().to_string())
        .collect();
    assert!(names.contains(&"github".to_string()));
    assert!(names.contains(&"gitlab".to_string()));
}

#[tokio::test]
async fn test_get_token_not_configured() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms/github/token")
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
    assert_eq!(json["configured"], false);
}

#[tokio::test]
async fn test_set_and_get_token() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let set_body = serde_json::json!({"token": "ghp_test_token_123"}).to_string();
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/platforms/github/token")
                .header("content-type", "application/json")
                .body(Body::from(set_body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms/github/token")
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
    assert_eq!(json["configured"], true);
}

#[tokio::test]
async fn test_delete_token() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let set_body = serde_json::json!({"token": "ghp_test_token_456"}).to_string();
    let _ = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/platforms/github/token")
                .header("content-type", "application/json")
                .body(Body::from(set_body))
                .unwrap(),
        )
        .await
        .unwrap();

    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri("/api/platforms/github/token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms/github/token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["configured"], false);
}

#[tokio::test]
async fn test_set_platform_enabled() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req_body = serde_json::json!({"enabled": false}).to_string();
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/platforms/github/enabled")
                .header("content-type", "application/json")
                .body(Body::from(req_body))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"], "ok");

    let verify_response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(verify_response.status(), StatusCode::OK);
    let verify_body = axum::body::to_bytes(verify_response.into_body(), usize::MAX)
        .await
        .unwrap();
    let verify_json: serde_json::Value = serde_json::from_slice(&verify_body).unwrap();
    let arr = verify_json.as_array().unwrap();
    let github = arr
        .iter()
        .find(|p| p["platform"].as_str() == Some("github"))
        .expect("github platform should be in the list");
    assert_eq!(
        github["enabled"].as_bool(),
        Some(false),
        "github platform should be disabled after API call"
    );
}

#[tokio::test]
async fn test_get_platform_quota() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/platforms/github/quota")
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
    assert!(json["remaining"].is_null() || json["remaining"].is_i64());
    assert!(json["limit"].is_null() || json["limit"].is_i64());
}
