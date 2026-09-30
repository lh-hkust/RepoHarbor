use crate::state::AppState;
use axum::extract::State;
use axum::http::Request;
use axum::middleware::Next;
use axum::response::Response;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

pub const FRONTEND_ACTIVITY_WINDOW_SECS: u64 = 30;
pub const FRONTEND_ACTIVITY_REDUCTION_FACTOR: f32 = 0.5;

pub async fn activity_tracker(
    State(state): State<Arc<AppState>>,
    req: Request<axum::body::Body>,
    next: Next,
) -> Response {
    let path = req.uri().path();
    if path != "/api/events/stream" && path != "/api/health" {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        state.last_activity_at.store(now, Ordering::Relaxed);
    }
    next.run(req).await
}

pub fn is_frontend_active(last_activity_at: &AtomicU64) -> bool {
    let last = last_activity_at.load(Ordering::Relaxed);
    if last == 0 {
        return false;
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    now.saturating_sub(last) < FRONTEND_ACTIVITY_WINDOW_SECS
}
