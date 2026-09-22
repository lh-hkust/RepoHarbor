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

#[tokio::test]
async fn export_with_include_groups_filters_output() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export?include_groups=general")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body_bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let body_str = String::from_utf8(body_bytes.to_vec()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&body_str).unwrap();

    // settings should be present
    assert!(
        config.get("settings").is_some(),
        "settings should be present with include_groups=general"
    );

    // items should NOT be present (or should be empty array)
    let items = config.get("items").and_then(|v| v.as_array());
    if let Some(items_arr) = items {
        assert!(
            items_arr.is_empty(),
            "items should be empty when not in include_groups"
        );
    }

    // rootDirectories should NOT be present (or empty)
    let roots = config.get("rootDirectories").and_then(|v| v.as_array());
    if let Some(roots_arr) = roots {
        assert!(
            roots_arr.is_empty(),
            "rootDirectories should be empty when not in include_groups"
        );
    }
}

#[tokio::test]
async fn export_without_include_groups_includes_all() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body_bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let body_str = String::from_utf8(body_bytes.to_vec()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&body_str).unwrap();

    // All sections should be present
    assert!(
        config.get("settings").is_some(),
        "settings should be present"
    );
    assert!(config.get("items").is_some(), "items should be present");
    assert!(
        config.get("rootDirectories").is_some(),
        "rootDirectories should be present"
    );
    assert!(
        config.get("folderGroups").is_some(),
        "folderGroups should be present"
    );
    assert!(config.get("llm").is_some(), "llm should be present");
}

#[tokio::test]
async fn export_response_has_content_disposition() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let cd = resp
        .headers()
        .get("content-disposition")
        .expect("Content-Disposition header missing");
    let cd_str = cd.to_str().unwrap();
    assert!(
        cd_str.starts_with("attachment"),
        "Content-Disposition should start with 'attachment', got: {}",
        cd_str
    );
    assert!(
        cd_str.contains("filename="),
        "Content-Disposition should contain filename, got: {}",
        cd_str
    );
}

#[tokio::test]
async fn export_filename_includes_date() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export?format=toml")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let cd = resp
        .headers()
        .get("content-disposition")
        .expect("Content-Disposition header missing");
    let cd_str = cd.to_str().unwrap();
    assert!(
        cd_str.contains("repoharbor-config-"),
        "filename should contain 'repoharbor-config-', got: {}",
        cd_str
    );
    assert!(
        cd_str.ends_with(".toml\""),
        "filename should end with .toml\", got: {}",
        cd_str
    );

    let date_pattern = "repoharbor-config-";
    let start = cd_str.find(date_pattern).unwrap() + date_pattern.len();
    let date_part = &cd_str[start..start + 8];
    assert!(
        date_part.chars().all(|c| c.is_ascii_digit()),
        "date part should be 8 digits, got: {}",
        date_part
    );
}
