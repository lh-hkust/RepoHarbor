//! HTTP-layer tests of the rename endpoints (task B-fix, Must #1).
//!
//! These tests exercise the owner router through `axum::Router::oneshot`,
//! the real HTTP layer, to verify that `POST /api/lan/sessions/:id/rename`
//! and `POST /api/lan/pending/:id/rename` are routed to the rename handlers
//! (and not 404'd as before the fix). The test binary installs the LAN
//! context and the pairing store once, because both are process-global.

mod common;

use std::sync::{Arc, Mutex, OnceLock};

use async_trait::async_trait;
use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use chrono::Utc;
use repoharbor_server::lan::config::{LanConfig, LanSanEntry, LanSanEntryType, LAN_DEFAULT_PORT};
use repoharbor_server::lan::context::{self, LanContext, LanRuntime, LanRuntimeStatus};
use repoharbor_server::lan::dto::CONTROL_HEADER;
use repoharbor_server::lan::owner;
use repoharbor_server::lan::pairing;
use repoharbor_server::lan::session::AuthoritySet;
use repoharbor_server::lan::state_store::{InvalidateReason, SessionInvalidator};
use tower::ServiceExt;

#[derive(Default)]
struct StubRuntime {
    status: std::sync::Mutex<LanRuntimeStatus>,
}

#[async_trait]
impl LanRuntime for StubRuntime {
    async fn start(&self) -> Result<(), repoharbor_server::lan::context::LanRuntimeError> {
        let mut s = self.status.lock().unwrap();
        s.listening = true;
        Ok(())
    }
    async fn stop(&self) -> Result<(), repoharbor_server::lan::context::LanRuntimeError> {
        let mut s = self.status.lock().unwrap();
        s.listening = false;
        Ok(())
    }
    fn status(&self) -> LanRuntimeStatus {
        self.status.lock().unwrap().clone()
    }
}

#[derive(Default)]
struct StubInvalidator;

impl SessionInvalidator for StubInvalidator {
    fn invalidate_all(&self, _reason: InvalidateReason) {}
}

/// Builds a request that passes the admission triple of the owner router.
fn owner_request(method: Method, uri: &str, body: Body) -> Request<Body> {
    let mut req = Request::builder()
        .method(method)
        .uri(uri)
        .header(CONTROL_HEADER, "1")
        .header(header::HOST, "127.0.0.1:8427")
        .header(header::ORIGIN, "http://127.0.0.1:8427")
        .header("Sec-Fetch-Site", "same-origin")
        .body(body)
        .unwrap();
    req.extensions_mut()
        .insert(axum::extract::ConnectInfo::<std::net::SocketAddr>(
            "127.0.0.1:8427".parse().unwrap(),
        ));
    req
}

/// The process-global store, installed once.
fn store() -> &'static Arc<pairing::LanCredentialStore> {
    static STORE: OnceLock<Arc<pairing::LanCredentialStore>> = OnceLock::new();
    STORE.get_or_init(|| {
        let dir = tempfile::tempdir().unwrap();
        let runtime = Arc::new(StubRuntime::default());
        let invalidator = Arc::new(StubInvalidator);
        let ctx = LanContext::new(
            dir.path().to_path_buf(),
            LAN_DEFAULT_PORT,
            invalidator as Arc<dyn SessionInvalidator>,
            runtime as Arc<dyn LanRuntime>,
        );
        context::install(ctx).unwrap();
        let store = Arc::new(pairing::LanCredentialStore::load(dir.path(), Utc::now()).unwrap());
        pairing::install(store.clone()).unwrap();
        // Keep the temp dir alive for the process: leak it so the store path stays valid.
        std::mem::forget(dir);
        store
    })
}

/// Creates a session in the process-global store and returns its id.
///
/// A mutex serializes session creation across tests so the single-invite
/// limit is not hit by parallel `create_invite` calls.
fn create_session(store: &Arc<pairing::LanCredentialStore>) -> String {
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().unwrap();
    let config = LanConfig::default();
    // Revoke any invite left by an earlier test so the single-invite limit
    // is free again.
    for existing in store.list_invites(Utc::now()).unwrap() {
        let _ = store.revoke_invite(&existing.id, Utc::now());
    }
    let invite = store.create_invite(&config.pairing, Utc::now()).unwrap();
    let redeemed = store
        .redeem(
            &config.session,
            &AuthoritySet::new(
                [LanSanEntry {
                    kind: LanSanEntryType::Ip,
                    value: "127.0.0.1".to_string(),
                }],
                8428,
            ),
            invite.code.normalized(),
            "TV",
            "127.0.0.1".parse().unwrap(),
            Utc::now(),
            None,
        )
        .unwrap();
    redeemed.session.id
}

#[tokio::test]
async fn rename_session_endpoint_returns_200_on_valid_name() {
    let store = store();
    let session_id = create_session(store);

    let app = owner::router();
    let body =
        Body::from(serde_json::to_vec(&serde_json::json!({"device_name": "Living Room"})).unwrap());
    let req = owner_request(
        Method::POST,
        &format!("/api/lan/sessions/{session_id}/rename"),
        body,
    );
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(
        response.status(),
        StatusCode::OK,
        "rename session should return 200, not 404"
    );
    let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(json["device_name"], "Living Room");
}

#[tokio::test]
async fn rename_session_endpoint_returns_400_on_empty_name() {
    let store = store();
    let session_id = create_session(store);

    let app = owner::router();
    let body = Body::from(serde_json::to_vec(&serde_json::json!({"device_name": "   "})).unwrap());
    let req = owner_request(
        Method::POST,
        &format!("/api/lan/sessions/{session_id}/rename"),
        body,
    );
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(
        response.status(),
        StatusCode::BAD_REQUEST,
        "empty device name should return 400 invalid_request, not 404"
    );
}

#[tokio::test]
async fn rename_session_endpoint_returns_404_on_unknown_id() {
    let _store = store();
    let app = owner::router();
    let body =
        Body::from(serde_json::to_vec(&serde_json::json!({"device_name": "New Name"})).unwrap());
    let req = owner_request(
        Method::POST,
        "/api/lan/sessions/does-not-exist/rename",
        body,
    );
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(
        response.status(),
        StatusCode::NOT_FOUND,
        "unknown session id should return 404"
    );
}

#[tokio::test]
async fn rename_pending_endpoint_returns_404_on_unknown_id() {
    let _store = store();
    let app = owner::router();
    let body =
        Body::from(serde_json::to_vec(&serde_json::json!({"device_name": "New Name"})).unwrap());
    let req = owner_request(Method::POST, "/api/lan/pending/does-not-exist/rename", body);
    let response = app.oneshot(req).await.unwrap();
    assert_eq!(
        response.status(),
        StatusCode::NOT_FOUND,
        "unknown pending id should return 404"
    );
}

#[tokio::test]
async fn rename_pending_endpoint_returns_400_on_empty_name() {
    let _store = store();
    let app = owner::router();
    let body = Body::from(serde_json::to_vec(&serde_json::json!({"device_name": "   "})).unwrap());
    let req = owner_request(Method::POST, "/api/lan/pending/any-id/rename", body);
    let response = app.oneshot(req).await.unwrap();
    // The empty name is caught by sanitize_device_name before the lookup,
    // so this is 400 regardless of whether the id exists.
    assert_eq!(
        response.status(),
        StatusCode::BAD_REQUEST,
        "empty device name should return 400 invalid_request, not 404"
    );
}
