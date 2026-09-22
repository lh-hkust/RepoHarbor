mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::error::DbError;
use repoharbor_core::repository::SettingsRepository;
use repoharbor_server::routes;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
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
    let state = common::setup_test_state_with_data().await;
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
    let state = common::setup_test_state_with_data().await;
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
async fn test_update_unrelated_setting_preserves_scheduled_checksum_action_default() {
    let state = common::setup_test_state_with_data().await;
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
    use repoharbor_core::db::migration::Migrator;
    use sea_orm::{ConnectionTrait, Database};
    use sea_orm_migration::MigratorTrait;

    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db_conn = Database::connect(&format!("sqlite://{}?mode=rwc", path))
        .await
        .unwrap();
    db_conn
        .execute_unprepared("PRAGMA journal_mode=WAL")
        .await
        .unwrap();
    Migrator::up(&db_conn, None).await.unwrap();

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
    let state = common::setup_test_state_with_data().await;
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
