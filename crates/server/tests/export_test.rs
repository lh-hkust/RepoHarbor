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

    let body_bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let body_str = String::from_utf8(body_bytes.to_vec()).unwrap();
    let _json: serde_json::Value = serde_json::from_str(&body_str)
        .unwrap_or_else(|_| panic!("response should be valid JSON: {body_str}"));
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

    let body_bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let body_str = String::from_utf8(body_bytes.to_vec()).unwrap();
    let _json: serde_json::Value = serde_json::from_str(&body_str)
        .unwrap_or_else(|_| panic!("response should be valid JSON: {body_str}"));
}

#[tokio::test]
async fn export_unknown_format_returns_bad_request() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export?format=xml")
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(
        resp.status(),
        StatusCode::BAD_REQUEST,
        "unknown format should return 400 Bad Request"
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
async fn selective_export_general_only() {
    let state = common::setup_test_state_with_data().await;

    state
        .settings_repo
        .set("default_proxy", "http://proxy.example.com:8080")
        .await
        .unwrap();
    state.settings_repo.set("theme", "dark").await.unwrap();
    state
        .settings_repo
        .set("log_retention_days", "30")
        .await
        .unwrap();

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

    let settings = config
        .get("settings")
        .expect("settings section should be present with include_groups=general");
    assert_eq!(
        settings.get("defaultProxy").and_then(|v| v.as_str()),
        Some("http://proxy.example.com:8080"),
        "general settings should contain the set defaultProxy value"
    );
    assert_eq!(
        settings.get("theme").and_then(|v| v.as_str()),
        Some("dark"),
        "general settings should contain the set theme"
    );
    assert_eq!(
        settings.get("logRetentionDays").and_then(|v| v.as_u64()),
        Some(30),
        "general settings should contain the set logRetentionDays"
    );

    let items = config.get("items").and_then(|v| v.as_array());
    assert!(
        items.map(|a| a.is_empty()).unwrap_or(true),
        "items (sync group) should be empty or absent"
    );

    let roots = config.get("rootDirectories").and_then(|v| v.as_array());
    assert!(
        roots.map(|a| a.is_empty()).unwrap_or(true),
        "rootDirectories (advanced group) should be empty or absent"
    );

    let folder_groups = config.get("folderGroups").and_then(|v| v.as_array());
    assert!(
        folder_groups.map(|a| a.is_empty()).unwrap_or(true),
        "folderGroups (advanced group) should be empty or absent"
    );

    let llm = config.get("llm").and_then(|v| v.as_object());
    if let Some(llm_obj) = llm {
        assert!(
            llm_obj.get("model").is_none()
                || llm_obj.get("model") == Some(&serde_json::Value::Null),
            "llm model should be null (llm group not included)"
        );
        assert!(
            llm_obj.get("endpoint").is_none()
                || llm_obj.get("endpoint") == Some(&serde_json::Value::Null),
            "llm endpoint should be null (llm group not included)"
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

#[tokio::test]
async fn preview_config_detects_changes() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let config_json = serde_json::json!({
        "schemaVersion": 4,
        "settings": {
            "cacheTtlDays": 30,
            "theme": "light"
        },
        "rootDirectories": [],
        "folderGroups": [],
        "items": [],
        "llm": {}
    });

    let req = Request::builder()
        .method("POST")
        .uri("/api/config/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json.to_string() }).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(
        json["hasChanges"].as_bool().unwrap_or(false),
        "preview should detect changes, got: {}",
        json
    );
    assert!(
        json.get("diff").is_some(),
        "preview should include diff object"
    );
}

#[tokio::test]
async fn preview_config_no_changes_returns_false() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let current_config = state.config_repo.export_config().await.unwrap();
    let config_json = serde_json::to_string(&current_config).unwrap();

    let req = Request::builder()
        .method("POST")
        .uri("/api/config/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json }).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(
        !json["hasChanges"].as_bool().unwrap_or(true),
        "preview with identical config should report no changes"
    );
}

#[tokio::test]
async fn import_config_preview_returns_diff() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let config_json = serde_json::json!({
        "schemaVersion": 4,
        "settings": {
            "cacheTtlDays": 99
        },
        "rootDirectories": [],
        "folderGroups": [],
        "items": [],
        "llm": {}
    });

    let req = Request::builder()
        .method("POST")
        .uri("/api/config/import")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json.to_string() }).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(
        json.get("changed_settings").is_some(),
        "import preview should return changed_settings"
    );
    let changed = json["changed_settings"].as_object().unwrap();
    assert!(
        changed.contains_key("cache_ttl_days"),
        "changed_settings should include cache_ttl_days"
    );
}

#[tokio::test]
async fn import_config_accepts_sync_items_landing_page() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let config_json = serde_json::json!({
        "schemaVersion": 4,
        "settings": {
            "defaultLandingPage": "sync-items"
        },
        "rootDirectories": [],
        "folderGroups": [],
        "items": [],
        "llm": {}
    });

    let req = Request::builder()
        .method("POST")
        .uri("/api/config/import")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json.to_string() }).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let config_json = serde_json::json!({
        "schemaVersion": 4,
        "settings": {
            "defaultLandingPage": "nope"
        },
        "rootDirectories": [],
        "folderGroups": [],
        "items": [],
        "llm": {}
    });

    let req = Request::builder()
        .method("POST")
        .uri("/api/config/import")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json.to_string() }).to_string(),
        ))
        .unwrap();

    let app = routes::create_router(state);
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let expected = "must be one of: dashboard, repositories, sync-items, tasks, docks, settings";
    assert!(
        json["error"].as_str().unwrap().contains(expected),
        "error message should enumerate all six valid landing pages"
    );
}

#[tokio::test]
async fn preview_then_apply_flow() {
    let state = common::setup_test_state_with_data().await;
    std::fs::create_dir_all(&state.data_dir).unwrap();

    let config_json = serde_json::json!({
        "schemaVersion": 4,
        "settings": {
            "cacheTtlDays": 42,
            "pauseTimeoutHours": 12
        },
        "rootDirectories": [],
        "folderGroups": [],
        "items": [],
        "llm": {}
    });

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/config/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json.to_string() }).to_string(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let app2 = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/config/import/apply")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json.to_string() }).to_string(),
        ))
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK, "import apply should succeed");
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"].as_str().unwrap(), "ok");

    let cached = state.settings.read().unwrap();
    assert_eq!(
        cached.cache_ttl_days, 42,
        "in-memory cache should reflect imported value after apply"
    );
    assert_eq!(
        cached.pause_timeout_hours, 12,
        "pause_timeout_hours should reflect imported value"
    );
}

#[tokio::test]
async fn import_toml_auto_detected() {
    let state = common::setup_test_state_with_data().await;
    std::fs::create_dir_all(&state.data_dir).unwrap();

    let toml_content = r#"
schemaVersion = 4

[settings]
cacheTtlDays = 50
pauseTimeoutHours = 36

[llm]
"#;

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/config/import/apply")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": toml_content }).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK, "TOML import should succeed");

    let cached = state.settings.read().unwrap();
    assert_eq!(
        cached.cache_ttl_days, 50,
        "cache_ttl_days should reflect TOML import"
    );
    assert_eq!(
        cached.pause_timeout_hours, 36,
        "pause_timeout_hours should reflect TOML import"
    );
}

#[tokio::test]
async fn import_with_merge_mode_skip_preserves_existing() {
    let state = common::setup_test_state_with_data().await;
    std::fs::create_dir_all(&state.data_dir).unwrap();

    state.settings_repo.set("theme", "dark").await.unwrap();

    let config_json = serde_json::json!({
        "schemaVersion": 4,
        "settings": {
            "cacheTtlDays": 99
        },
        "rootDirectories": [],
        "folderGroups": [],
        "items": [],
        "llm": {}
    });

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/config/import/apply?merge_mode=skip")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json.to_string() }).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let theme = state.settings_repo.get("theme").await.unwrap();
    assert_eq!(
        theme.as_deref(),
        Some("dark"),
        "existing theme should be preserved with merge_mode=skip"
    );
}

#[tokio::test]
async fn export_with_invalid_include_groups_returns_400() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export?include_groups=invalid_group_name")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(
        resp.status(),
        StatusCode::BAD_REQUEST,
        "invalid include_groups should return 400"
    );
}

#[tokio::test]
async fn selective_export_sync_group() {
    let state = common::setup_test_state_with_data().await;

    state
        .settings_repo
        .set("cache_ttl_days", "14")
        .await
        .unwrap();
    state
        .settings_repo
        .set("max_concurrent_syncs", "8")
        .await
        .unwrap();

    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export?include_groups=sync")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body_bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let body_str = String::from_utf8(body_bytes.to_vec()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&body_str).unwrap();

    let settings = config.get("settings");
    assert!(
        settings.is_some(),
        "settings should be present with include_groups=sync"
    );

    assert!(
        settings.as_ref().unwrap().get("cacheTtlDays").is_some()
            || settings.as_ref().unwrap().get("cache_ttl_days").is_some(),
        "sync-related settings should be present"
    );
    assert!(
        settings
            .as_ref()
            .unwrap()
            .get("maxConcurrentSyncs")
            .is_some()
            || settings
                .as_ref()
                .unwrap()
                .get("max_concurrent_syncs")
                .is_some(),
        "max_concurrent_syncs should be present in sync group export"
    );
}

#[tokio::test]
async fn selective_export_docks_group() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("GET")
        .uri("/api/config/export?include_groups=docks")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body_bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let body_str = String::from_utf8(body_bytes.to_vec()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&body_str).unwrap();

    let roots = config.get("rootDirectories").and_then(|v| v.as_array());
    assert!(
        roots.is_some(),
        "rootDirectories should be present with include_groups=docks"
    );
}
