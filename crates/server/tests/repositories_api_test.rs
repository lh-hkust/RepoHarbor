mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_server::routes;
use tower::ServiceExt;

// === POST /api/repositories — create repository ===

#[tokio::test]
async fn test_create_repository_valid_https_url() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"url": "https://github.com/octocat/hello-world"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/repositories")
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
    assert!(json["id"].is_string(), "response should contain an id");
    assert!(json["id"].as_str().unwrap().len() > 0);
    assert_eq!(
        json["url"].as_str().unwrap(),
        "https://github.com/octocat/hello-world"
    );
    assert_eq!(json["platform"].as_str().unwrap(), "github");
    assert_eq!(json["owner"].as_str().unwrap(), "octocat");
    assert_eq!(json["repo"].as_str().unwrap(), "hello-world");
    assert_eq!(json["protocol"].as_str().unwrap(), "https");
}

#[tokio::test]
async fn test_create_repository_empty_url() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"url": ""}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/repositories")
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
    assert_eq!(json["error_category"].as_str().unwrap(), "validation");
    assert_eq!(json["status"].as_u64().unwrap(), 400);
    assert!(
        json["error"]
            .as_str()
            .unwrap()
            .contains("Invalid repository URL format"),
        "error message should mention invalid format"
    );
}

#[tokio::test]
async fn test_create_repository_ssh_url() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"url": "git@github.com:octocat/hello-world.git"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/repositories")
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
    assert_eq!(json["error_category"].as_str().unwrap(), "validation");
    assert_eq!(json["status"].as_u64().unwrap(), 400);
    assert!(
        json["error"]
            .as_str()
            .unwrap()
            .contains("SSH URLs are not yet supported"),
        "error message should mention SSH not supported"
    );
}

#[tokio::test]
async fn test_create_repository_url_too_long() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let long_url = format!("https://github.com/octocat/repo/{}", "a".repeat(2100));
    let body = serde_json::json!({"url": long_url}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/repositories")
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
    assert_eq!(json["error_category"].as_str().unwrap(), "validation");
    assert_eq!(json["status"].as_u64().unwrap(), 400);
    assert!(
        json["error"].as_str().unwrap().contains("maximum length"),
        "error message should mention maximum length"
    );
}

#[tokio::test]
async fn test_create_repository_non_url_string() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"url": "not-a-valid-url"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/repositories")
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
    assert_eq!(json["error_category"].as_str().unwrap(), "validation");
    assert_eq!(json["status"].as_u64().unwrap(), 400);
    assert!(
        json["error"]
            .as_str()
            .unwrap()
            .contains("Invalid repository URL format"),
        "error message should mention invalid format"
    );
}

#[tokio::test]
async fn test_create_repository_http_url_accepted() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let body = serde_json::json!({"url": "http://github.com/octocat/hello-world"}).to_string();
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/repositories")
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
    assert!(json["id"].is_string());
    assert_eq!(json["platform"].as_str().unwrap(), "github");
}

#[tokio::test]
async fn test_create_repository_duplicate_url_returns_existing() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let body = serde_json::json!({"url": "https://github.com/octocat/hello-world"}).to_string();

    let resp1 = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/repositories")
                .header("content-type", "application/json")
                .body(Body::from(body.clone()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp1.status(), StatusCode::OK);
    let body1 = axum::body::to_bytes(resp1.into_body(), usize::MAX)
        .await
        .unwrap();
    let json1: serde_json::Value = serde_json::from_slice(&body1).unwrap();
    let first_id = json1["id"].as_str().unwrap().to_string();

    let resp2 = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/repositories")
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp2.status(), StatusCode::OK);
    let body2 = axum::body::to_bytes(resp2.into_body(), usize::MAX)
        .await
        .unwrap();
    let json2: serde_json::Value = serde_json::from_slice(&body2).unwrap();
    assert_eq!(json2["id"].as_str().unwrap(), first_id);
}

// === GET /api/repositories/:id/branches — list branches ===

#[tokio::test]
async fn test_list_branches_non_existent_repo() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/repositories/non-existent-id/branches")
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
    assert_eq!(json["error"].as_bool().unwrap(), true);
    assert_eq!(json["error_category"].as_str().unwrap(), "not_found");
    assert_eq!(json["branches"].as_array().unwrap().len(), 0);
    assert!(json["default_branch"].is_null());
    assert_eq!(json["truncated"].as_bool().unwrap(), false);
}

#[tokio::test]
async fn test_list_branches_valid_repo_structure() {
    let state = common::setup_test_state().await;

    let repo = state
        .git_repo
        .create("https://github.com/octocat/hello-world", &[])
        .await
        .unwrap();

    let app = routes::create_router(state);
    let uri = format!("/api/repositories/{}/branches", repo.id);
    let response = app
        .oneshot(Request::builder().uri(&uri).body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    assert!(
        json["branches"].is_array(),
        "response should contain branches array"
    );
    assert!(
        json["default_branch"].is_string() || json["default_branch"].is_null(),
        "default_branch should be string or null"
    );
    assert!(
        json["truncated"].is_boolean(),
        "truncated should be boolean"
    );
    assert!(json["error"].is_boolean(), "error should be boolean");
}

#[tokio::test]
async fn test_list_branches_valid_repo_error_response_has_category() {
    let state = common::setup_test_state().await;

    let repo = state
        .git_repo
        .create("https://github.com/octocat/hello-world", &[])
        .await
        .unwrap();

    let app = routes::create_router(state);
    let uri = format!("/api/repositories/{}/branches", repo.id);
    let response = app
        .oneshot(Request::builder().uri(&uri).body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    if json["error"].as_bool().unwrap_or(false) {
        assert!(
            json["error_category"].is_string(),
            "error_category should be present when error is true"
        );
        assert!(
            json["error_message"].is_string(),
            "error_message should be present when error is true"
        );
        let category = json["error_category"].as_str().unwrap();
        assert!(
            ["auth", "not_found", "network", "rate_limit", "unknown"].contains(&category),
            "error_category should be a known category, got: {}",
            category
        );
    }
}

#[tokio::test]
async fn test_list_branches_unknown_platform() {
    let state = common::setup_test_state().await;

    let repo = state
        .git_repo
        .create("https://example.com/owner/repo", &[])
        .await
        .unwrap();

    let app = routes::create_router(state);
    let uri = format!("/api/repositories/{}/branches", repo.id);
    let response = app
        .oneshot(Request::builder().uri(&uri).body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["error"].as_bool().unwrap(), true);
    assert_eq!(json["error_category"].as_str().unwrap(), "unknown");
    assert_eq!(json["branches"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn test_list_branches_auth_error_structure() {
    let state = common::setup_test_state().await;

    let repo = state
        .git_repo
        .create("https://github.com/octocat/hello-world", &[])
        .await
        .unwrap();

    let app = routes::create_router(state);
    let uri = format!("/api/repositories/{}/branches", repo.id);
    let response = app
        .oneshot(Request::builder().uri(&uri).body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    if json["error"].as_bool().unwrap_or(false) {
        let category = json["error_category"].as_str().unwrap();
        assert!(
            ["auth", "network", "rate_limit", "not_found", "unknown"].contains(&category),
            "error_category '{}' should be a valid category",
            category
        );
        assert!(
            json["error_message"].as_str().is_some(),
            "error_message should be a string"
        );
        assert_eq!(
            json["branches"].as_array().unwrap().len(),
            0,
            "branches should be empty on error"
        );
        assert!(
            json["default_branch"].is_null(),
            "default_branch should be null on error"
        );
    } else {
        assert!(
            json["branches"].is_array(),
            "branches should be array on success"
        );
    }
}
