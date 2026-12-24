//! Tests of the sealed-context behavior (task T2.4).
//!
//! `seal()` is irreversible per process, so these tests live in their own
//! binary. A sealed context makes every owner endpoint return 503
//! `lan_unavailable`, including `enable`.

mod common;

use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use chrono::Utc;
use repoharbor_server::lan::config::LAN_DEFAULT_PORT;
use repoharbor_server::lan::context::{self, LanContext, LanRuntime, LanRuntimeStatus};
use repoharbor_server::lan::dto::CONTROL_HEADER;
use repoharbor_server::lan::owner;
use repoharbor_server::lan::pairing;
use repoharbor_server::lan::state_store::{InvalidateReason, SessionInvalidator};
use tower::ServiceExt;

#[derive(Default)]
struct StubRuntime {
    status: Mutex<LanRuntimeStatus>,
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

#[tokio::test]
async fn sealed_context_rejects_enable() {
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
    pairing::install(store).unwrap();

    // Seal the context.
    let ctx = context::get().unwrap();
    ctx.seal();
    assert!(ctx.is_sealed());

    // Every endpoint, including enable, returns 503.
    let app = owner::router();
    let endpoints = [
        (Method::GET, "/api/lan/settings"),
        (Method::GET, "/api/lan/status"),
        (Method::POST, "/api/lan/enable"),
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
            "{method} {path} should return 503 when context is sealed"
        );
    }
}
