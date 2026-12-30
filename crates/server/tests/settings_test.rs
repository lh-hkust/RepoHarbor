mod common;

use axum::body::Body;
use axum::extract::State;
use axum::http::{Request, StatusCode};
use repoharbor_core::error::DbError;
use repoharbor_core::repository::SettingsRepository;
use repoharbor_server::autostart::{AutostartCall, MockAutostartManager};
use repoharbor_server::routes;
use repoharbor_server::routes::settings;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use tower::ServiceExt;

struct CountingSettingsRepo {
    inner: Arc<dyn SettingsRepository>,
    batch_set_count: AtomicUsize,
    set_count: AtomicUsize,
}

impl CountingSettingsRepo {
    fn new(inner: Arc<dyn SettingsRepository>) -> Self {
        Self {
            inner,
            batch_set_count: AtomicUsize::new(0),
            set_count: AtomicUsize::new(0),
        }
    }
}

#[async_trait::async_trait]
impl SettingsRepository for CountingSettingsRepo {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError> {
        self.inner.get(key).await
    }
    async fn set(&self, key: &str, value: &str) -> Result<(), DbError> {
        self.set_count.fetch_add(1, Ordering::SeqCst);
        self.inner.set(key, value).await
    }
    async fn delete(&self, key: &str) -> Result<(), DbError> {
        self.inner.delete(key).await
    }
    async fn get_all(&self) -> Result<HashMap<String, String>, DbError> {
        self.inner.get_all().await
    }
    async fn factory_reset(&self) -> Result<(), DbError> {
        self.inner.factory_reset().await
    }
    async fn batch_set(&self, items: &[(String, String)]) -> Result<(), DbError> {
        self.batch_set_count.fetch_add(1, Ordering::SeqCst);
        self.inner.batch_set(items).await
    }
}

#[tokio::test]
async fn test_get_settings_returns_scheduled_checksum_action_default() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("GET")
        .uri("/api/settings")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["scheduled_checksum_action"].as_str().unwrap(),
        "skip_mismatched"
    );
}

#[tokio::test]
async fn test_update_settings_persists_scheduled_checksum_action() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"scheduled_checksum_action": "overwrite"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let settings = state.settings.read().unwrap();
    assert_eq!(
        settings.scheduled_checksum_action.as_deref(),
        Some("overwrite")
    );
}

#[tokio::test]
async fn test_get_settings_returns_mass_deletion_threshold_default() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("GET")
        .uri("/api/settings")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["mass_deletion_threshold_percent"].as_u64().unwrap(),
        50
    );
}

#[tokio::test]
async fn test_update_settings_persists_mass_deletion_threshold() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"mass_deletion_threshold_percent": 75}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let settings = state.settings.read().unwrap();
    assert_eq!(settings.mass_deletion_threshold_percent, 75);
}

#[tokio::test]
async fn test_update_unrelated_setting_preserves_scheduled_checksum_action_default() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::json!({"theme": "dark"}).to_string()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let settings = state.settings.read().unwrap();
    assert_eq!(
        settings.scheduled_checksum_action.as_deref(),
        Some("skip_mismatched")
    );
}

#[tokio::test]
async fn put_settings_batch_uses_transaction() {
    let db_conn = common::create_db_connection().await;
    let base_repo: Arc<dyn SettingsRepository> =
        Arc::new(repoharbor_core::db::repository::SettingsRepo::new(db_conn));
    let counting = Arc::new(CountingSettingsRepo::new(base_repo.clone()));
    let state = common::setup_test_state_with_settings_repo(counting.clone()).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({
                "theme": "dark",
                "language": "en",
                "font_size": "14",
                "log_level": "info"
            })
            .to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    assert_eq!(
        counting.batch_set_count.load(Ordering::SeqCst),
        1,
        "batch_set should be called exactly once"
    );
    assert_eq!(
        counting.set_count.load(Ordering::SeqCst),
        0,
        "set should not be called for simple key-value fields"
    );
}

#[tokio::test]
async fn put_settings_invalid_log_level_returns_400() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"log_level": "invalid_level"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// CT6: the three fleet (collections) settings keys (design §3.4). Defaults
// are provided by the core layer, the enum is closed so no value can imply a
// deletion (D8/INV-RC-5), and an invalid PUT must leave the store untouched.
#[tokio::test]
async fn test_get_settings_returns_collection_defaults() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("GET")
        .uri("/api/settings")
        .body(Body::empty())
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["collection_removal_behavior"].as_str().unwrap(),
        "remove_only"
    );
    assert!(json["collection_panel_visible"].as_bool().unwrap());
    assert!(json["collection_filter_recursive"].as_bool().unwrap());
}

#[tokio::test]
async fn test_update_settings_persists_collection_keys() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({
                "collection_removal_behavior": "ask",
                "collection_panel_visible": false,
                "collection_filter_recursive": false
            })
            .to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let stored = state.settings_repo.get_all().await.unwrap();
    assert_eq!(
        stored
            .get("collection_removal_behavior")
            .map(String::as_str),
        Some("ask")
    );
    assert_eq!(
        stored.get("collection_panel_visible").map(String::as_str),
        Some("false")
    );
    assert_eq!(
        stored
            .get("collection_filter_recursive")
            .map(String::as_str),
        Some("false")
    );

    // A later GET reports the written values, and the in-memory cache
    // follows the write (the lock is taken after the last await).
    let app2 = routes::create_router(state.clone());
    let req = Request::builder()
        .method("GET")
        .uri("/api/settings")
        .body(Body::empty())
        .unwrap();
    let resp = app2.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["collection_removal_behavior"].as_str().unwrap(), "ask");
    assert!(!json["collection_panel_visible"].as_bool().unwrap());
    assert!(!json["collection_filter_recursive"].as_bool().unwrap());

    let cached = state.settings.read().unwrap();
    assert_eq!(cached.collection_removal_behavior, "ask");
    assert!(!cached.collection_panel_visible);
    assert!(!cached.collection_filter_recursive);
}

#[tokio::test]
async fn put_settings_invalid_collection_removal_behavior_returns_400() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"collection_removal_behavior": "delete"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["field"].as_str().unwrap(),
        "collection_removal_behavior"
    );
    assert!(
        json["reason"].as_str().unwrap().contains("remove_only")
            && json["reason"].as_str().unwrap().contains("ask"),
        "reason should enumerate the valid values, got {:?}",
        json["reason"].as_str()
    );
}

#[tokio::test]
async fn put_settings_invalid_collection_removal_behavior_keeps_stored_value() {
    let state = common::setup_test_state().await;

    // Seed a valid value first.
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"collection_removal_behavior": "ask"}).to_string(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // The invalid PUT is rejected and the stored value stays unchanged.
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"collection_removal_behavior": "delete"}).to_string(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    let val = state
        .settings_repo
        .get("collection_removal_behavior")
        .await
        .unwrap();
    assert_eq!(
        val.as_deref(),
        Some("ask"),
        "stored value must survive a rejected PUT"
    );
    let cached = state.settings.read().unwrap();
    assert_eq!(cached.collection_removal_behavior, "ask");
}

#[tokio::test]
async fn test_update_unrelated_setting_preserves_collection_defaults() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::json!({"theme": "dark"}).to_string()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let settings = state.settings.read().unwrap();
    assert_eq!(settings.collection_removal_behavior, "remove_only");
    assert!(settings.collection_panel_visible);
    assert!(settings.collection_filter_recursive);
}

struct FailingBatchSetRepo {
    inner: Arc<dyn SettingsRepository>,
    should_fail: AtomicBool,
    batch_set_count: AtomicUsize,
}

impl FailingBatchSetRepo {
    fn new(inner: Arc<dyn SettingsRepository>) -> Self {
        Self {
            inner,
            should_fail: AtomicBool::new(false),
            batch_set_count: AtomicUsize::new(0),
        }
    }

    fn set_fail(&self, fail: bool) {
        self.should_fail.store(fail, Ordering::SeqCst);
    }

    fn batch_set_count(&self) -> usize {
        self.batch_set_count.load(Ordering::SeqCst)
    }
}

#[async_trait::async_trait]
impl SettingsRepository for FailingBatchSetRepo {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError> {
        self.inner.get(key).await
    }
    async fn set(&self, key: &str, value: &str) -> Result<(), DbError> {
        self.inner.set(key, value).await
    }
    async fn delete(&self, key: &str) -> Result<(), DbError> {
        self.inner.delete(key).await
    }
    async fn get_all(&self) -> Result<HashMap<String, String>, DbError> {
        self.inner.get_all().await
    }
    async fn factory_reset(&self) -> Result<(), DbError> {
        self.inner.factory_reset().await
    }
    async fn batch_set(&self, items: &[(String, String)]) -> Result<(), DbError> {
        self.batch_set_count.fetch_add(1, Ordering::SeqCst);
        if self.should_fail.load(Ordering::SeqCst) {
            return Err(DbError::SeaOrm(sea_orm::DbErr::RecordNotFound(
                "mock: batch_set failed".into(),
            )));
        }
        self.inner.batch_set(items).await
    }
}

#[tokio::test]
async fn auto_start_write_order_registry_first() {
    let mock_autostart = Arc::new(MockAutostartManager::new());
    let state = common::setup_test_state_with_autostart(mock_autostart.clone()).await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"auto_start": true}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let calls = mock_autostart.calls();
    assert!(
        calls.iter().any(|c| matches!(c, AutostartCall::Enable(_))),
        "registry enable should be called"
    );

    let val = state.settings_repo.get("auto_start").await.unwrap();
    assert_eq!(
        val.as_deref(),
        Some("true"),
        "auto_start should be persisted in DB cache"
    );
}

#[tokio::test]
async fn auto_start_db_failure_rolls_back_registry() {
    let mock_autostart = Arc::new(MockAutostartManager::new());
    let base_repo: Arc<dyn SettingsRepository> = Arc::new(
        repoharbor_core::db::repository::SettingsRepo::new(common::create_db_connection().await),
    );
    let failing_repo = Arc::new(FailingBatchSetRepo::new(base_repo));
    failing_repo.set_fail(true);

    let state = common::setup_test_state_with_autostart_and_repo(
        mock_autostart.clone(),
        Some(failing_repo.clone()),
    )
    .await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"auto_start": true}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::INTERNAL_SERVER_ERROR);

    assert_eq!(
        failing_repo.batch_set_count(),
        1,
        "batch_set should have been called once"
    );

    let calls = mock_autostart.calls();
    let enable_pos = calls
        .iter()
        .position(|c| matches!(c, AutostartCall::Enable(_)));
    let disable_pos = calls
        .iter()
        .position(|c| matches!(c, AutostartCall::Disable));
    assert!(
        enable_pos.is_some(),
        "enable should have been called before DB failure"
    );
    assert!(
        disable_pos.is_some(),
        "disable (rollback) should have been called after DB failure"
    );
    assert!(
        enable_pos < disable_pos,
        "enable should come before disable (rollback)"
    );
}

#[tokio::test]
async fn set_db_path_returns_restart_hint() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"db_path": "/new/db/path"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"].as_str().unwrap(), "ok");
    assert_eq!(
        json["requires_restart"].as_bool(),
        Some(true),
        "requires_restart must be true when db_path is modified"
    );
    assert!(
        json["message"]
            .as_str()
            .unwrap()
            .contains("Restart required"),
        "message must mention restart requirement"
    );
}

#[tokio::test]
async fn set_db_path_does_not_migrate() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"db_path": "/another/db/path"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(
        resp.status(),
        StatusCode::OK,
        "endpoint must succeed without migration errors"
    );
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"].as_str().unwrap(), "ok");
    assert!(
        json.get("error").is_none(),
        "no error field should be present"
    );
}

#[tokio::test]
async fn update_without_db_path_has_no_restart_hint() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::json!({"theme": "dark"}).to_string()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"].as_str().unwrap(), "ok");
    assert!(
        json.get("requires_restart").is_none(),
        "requires_restart should not be present when db_path is not modified"
    );
}

#[tokio::test]
async fn put_settings_invalid_value_returns_400_with_field() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"scheduler_interval_secs": 0}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["field"].as_str().unwrap(),
        "scheduler_interval_secs",
        "response must include field name"
    );
    assert!(
        json["reason"].as_str().is_some(),
        "response must include reason"
    );
    assert!(
        json["reason"].as_str().unwrap().contains("1")
            && json["reason"].as_str().unwrap().contains("86400"),
        "reason should explain valid range"
    );
}

#[tokio::test]
async fn put_settings_valid_value_returns_200() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"scheduler_interval_secs": 60}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn import_config_refreshes_memory_cache() {
    let state = common::setup_test_state().await;
    std::fs::create_dir_all(&state.data_dir).unwrap();

    let initial_cache_ttl = state.settings.read().unwrap().cache_ttl_days;
    assert_eq!(
        initial_cache_ttl, 7,
        "initial cache_ttl_days should be default 7"
    );

    let app = routes::create_router(state.clone());

    let config_json = serde_json::json!({
        "schemaVersion": 4,
        "settings": {
            "cacheTtlDays": 30,
            "pauseTimeoutHours": 48,
            "logRetentionDays": 60
        },
        "rootDirectories": [],
        "folderGroups": [],
        "items": [],
        "llm": {}
    });

    let req = Request::builder()
        .method("POST")
        .uri("/api/config/import/apply")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json.to_string() }).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK, "import apply should succeed");

    let app2 = routes::create_router(state.clone());
    let req = Request::builder()
        .method("GET")
        .uri("/api/settings")
        .body(Body::empty())
        .unwrap();

    let resp = app2.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["cache_ttl_days"].as_u64(),
        Some(30),
        "GET /api/settings should reflect imported cache_ttl_days"
    );
    assert_eq!(
        json["pause_timeout_hours"].as_u64(),
        Some(48),
        "GET /api/settings should reflect imported pause_timeout_hours"
    );
    assert_eq!(
        json["log_retention_days"].as_u64(),
        Some(60),
        "GET /api/settings should reflect imported log_retention_days"
    );

    let cached = state.settings.read().unwrap();
    assert_eq!(
        cached.cache_ttl_days, 30,
        "in-memory cache should reflect imported value"
    );
}

#[tokio::test]
async fn auto_start_registry_failure_no_db_write() {
    let mock_autostart = Arc::new(MockAutostartManager::new());
    mock_autostart.set_fail_enable(true);

    let counting_repo = Arc::new(CountingSettingsRepo::new(Arc::new(
        repoharbor_core::db::repository::SettingsRepo::new(common::create_db_connection().await),
    )));

    let state = common::setup_test_state_with_autostart_and_repo(
        mock_autostart.clone(),
        Some(counting_repo.clone()),
    )
    .await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"auto_start": true}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::INTERNAL_SERVER_ERROR);

    assert_eq!(
        counting_repo.batch_set_count.load(Ordering::SeqCst),
        0,
        "batch_set should NOT be called when registry write fails"
    );

    let calls = mock_autostart.calls();
    assert!(
        calls.iter().any(|c| matches!(c, AutostartCall::Enable(_))),
        "enable should have been attempted"
    );
}

#[tokio::test]
async fn import_format_error_returns_friendly_message() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/config/import/apply")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": "{not valid json}" }).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let msg = json["error"].as_str().unwrap();
    assert_eq!(
        msg, "Configuration file format is invalid",
        "should return friendly message, not raw JSON parse error"
    );
}

#[tokio::test]
async fn import_validation_error_returns_friendly_message() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let config_json = serde_json::json!({
        "schemaVersion": 99,
        "settings": {},
        "rootDirectories": [],
        "folderGroups": [],
        "items": [],
        "llm": {}
    });

    let req = Request::builder()
        .method("POST")
        .uri("/api/config/import/apply")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({ "json": config_json.to_string() }).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let msg = json["error"].as_str().unwrap();
    assert!(
        msg.contains("Unsupported schemaVersion"),
        "unsupported version should still return the version-specific message"
    );
}

#[tokio::test]
async fn factory_reset_succeeds_and_clears_settings() {
    let state = common::setup_test_state().await;
    std::fs::create_dir_all(&state.data_dir).unwrap();

    state.settings_repo.set("theme", "dark").await.unwrap();
    state.settings_repo.set("log_level", "debug").await.unwrap();
    state
        .settings_repo
        .set("custom_key", "custom_value")
        .await
        .unwrap();

    let result = settings::factory_reset(State(state.clone())).await;
    assert!(
        result.is_ok(),
        "factory_reset should succeed: {:?}",
        result.err()
    );
    let (_, json) = result.unwrap();
    assert_eq!(json["status"].as_str().unwrap(), "accepted");
    assert!(
        json["task_id"].as_str().is_some(),
        "response should include task_id"
    );

    tokio::time::sleep(std::time::Duration::from_millis(500)).await;

    let all = state.settings_repo.get_all().await.unwrap();
    assert!(
        all.is_empty(),
        "settings should be empty after factory reset, got: {:?}",
        all
    );

    let entries: Vec<_> = std::fs::read_dir(&state.data_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("factory-reset-backup-")
        })
        .collect();
    assert!(!entries.is_empty(), "backup file should exist in data_dir");

    assert!(
        state.shutdown_flag.load(Ordering::SeqCst),
        "shutdown_flag should be set after factory reset"
    );

    state.shutdown_flag.store(false, Ordering::SeqCst);
}

#[tokio::test]
async fn restart_server_sets_shutdown_flag() {
    let state = common::setup_test_state().await;

    let result = settings::restart_server(State(state.clone())).await;
    assert!(
        result.is_ok(),
        "restart_server should succeed: {:?}",
        result.err()
    );
    let json = result.unwrap();
    assert_eq!(json["status"].as_str().unwrap(), "restarting");

    assert!(
        state.shutdown_flag.load(Ordering::SeqCst),
        "shutdown_flag should be set after restart"
    );

    state.shutdown_flag.store(false, Ordering::SeqCst);
}

#[tokio::test]
async fn update_settings_invalid_listen_port_returns_400() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"listen_port": 99999}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert!(
        resp.status() == StatusCode::BAD_REQUEST
            || resp.status() == StatusCode::UNPROCESSABLE_ENTITY,
        "invalid listen_port should return 400 or 422, got: {}",
        resp.status()
    );
}

#[tokio::test]
async fn update_settings_nonexistent_git_path_returns_400() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"git_path": "/nonexistent/git/path/12345"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["field"].as_str().unwrap(), "git_path");
}

#[tokio::test]
async fn update_settings_ssrf_webhook_url_returns_400() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"webhook_url": "http://127.0.0.1/webhook"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["field"].as_str().unwrap(), "webhook_url");
}

#[tokio::test]
async fn update_settings_invalid_max_concurrent_syncs_returns_400() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"max_concurrent_syncs": 0}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["field"].as_str().unwrap(), "max_concurrent_syncs");
}

#[tokio::test]
async fn update_settings_invalid_sync_timeout_returns_400() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"sync_timeout_minutes": 0}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["field"].as_str().unwrap(), "sync_timeout_minutes");
}

#[tokio::test]
async fn update_settings_invalid_log_rotation_size_returns_400() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"log_rotation_size_mb": 0}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["field"].as_str().unwrap(), "log_rotation_size_mb");
}

#[tokio::test]
async fn update_settings_invalid_mass_deletion_threshold_returns_400() {
    for invalid in [0u32, 101] {
        let state = common::setup_test_state().await;
        let app = routes::create_router(state);

        let req = Request::builder()
            .method("PUT")
            .uri("/api/settings")
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::json!({"mass_deletion_threshold_percent": invalid}).to_string(),
            ))
            .unwrap();

        let resp = app.oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(
            json["field"].as_str().unwrap(),
            "mass_deletion_threshold_percent"
        );
        assert!(
            json["reason"].as_str().unwrap().contains("1")
                && json["reason"].as_str().unwrap().contains("100"),
            "reason should explain valid range, got {:?}",
            json["reason"].as_str()
        );
    }
}

#[tokio::test]
async fn update_settings_valid_mass_deletion_threshold_returns_200() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"mass_deletion_threshold_percent": 100}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn update_settings_invalid_default_landing_page_returns_400() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"default_landing_page": "invalid_page"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["field"].as_str().unwrap(), "default_landing_page");
}

#[tokio::test]
async fn update_settings_accepts_sync_items_landing_page() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"default_landing_page": "sync-items"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"default_landing_page": "nope"}).to_string(),
        ))
        .unwrap();

    let app = routes::create_router(state);
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["field"].as_str().unwrap(), "default_landing_page");
    let expected = "must be one of: dashboard, repositories, sync-items, tasks, docks, settings";
    assert!(
        json["reason"].as_str().unwrap().contains(expected),
        "reason should enumerate all six valid landing pages"
    );
}

#[tokio::test]
async fn auto_start_disable_calls_registry_disable() {
    let mock_autostart = Arc::new(MockAutostartManager::new());
    let state = common::setup_test_state_with_autostart(mock_autostart.clone()).await;

    state.settings_repo.set("auto_start", "true").await.unwrap();

    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"auto_start": false}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let calls = mock_autostart.calls();
    assert!(
        calls.iter().any(|c| matches!(c, AutostartCall::Disable)),
        "disable should be called when auto_start set to false"
    );

    let val = state.settings_repo.get("auto_start").await.unwrap();
    assert_eq!(
        val.as_deref(),
        Some("false"),
        "auto_start should be persisted as false"
    );
}

#[tokio::test]
async fn delete_db_path_sends_null() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    state
        .settings_repo
        .set("db_path", "/some/path")
        .await
        .unwrap();

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::json!({"db_path": null}).to_string()))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let val = state.settings_repo.get("db_path").await.unwrap();
    assert!(
        val.is_none() || val.as_deref() == Some(""),
        "db_path should be cleared"
    );
}

#[tokio::test]
async fn delete_log_file_path_sends_null() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    state
        .settings_repo
        .set("log_file_path", "/var/log/app.log")
        .await
        .unwrap();

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"log_file_path": null}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let val = state.settings_repo.get("log_file_path").await.unwrap();
    assert!(
        val.is_none() || val.as_deref() == Some(""),
        "log_file_path should be cleared"
    );
}

#[tokio::test]
async fn delete_webhook_url_sends_null() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    state
        .settings_repo
        .set("webhook_url", "https://example.com/hook")
        .await
        .unwrap();

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"webhook_url": null}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let val = state.settings_repo.get("webhook_url").await.unwrap();
    assert!(
        val.is_none() || val.as_deref() == Some(""),
        "webhook_url should be cleared"
    );
}

#[tokio::test]
async fn webhook_url_accepts_valid_https() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PUT")
        .uri("/api/settings")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"webhook_url": "https://8.8.8.8/webhook"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let val = state.settings_repo.get("webhook_url").await.unwrap();
    assert_eq!(val.as_deref(), Some("https://8.8.8.8/webhook"));
}
