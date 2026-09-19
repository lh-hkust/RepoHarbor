use axum::{extract::State, http::StatusCode, response::IntoResponse};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use crate::state::AppState;

pub fn router() -> axum::Router<Arc<AppState>> {
    use axum::routing::post;
    axum::Router::new()
        .route("/pause", post(pause))
        .route("/resume", post(resume))
}

async fn pause(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    if state.shutdown_flag.load(Ordering::SeqCst) {
        return (StatusCode::CONFLICT, "Server is shutting down").into_response();
    }
    if state.is_paused.load(Ordering::SeqCst) {
        return (StatusCode::OK, "Already paused").into_response();
    }
    state.event_broadcaster.broadcast_service_pausing();
    state.is_paused.store(true, Ordering::SeqCst);
    (StatusCode::OK, "Pausing").into_response()
}

async fn resume(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    if state.shutdown_flag.load(Ordering::SeqCst) {
        return (StatusCode::CONFLICT, "Server is shutting down").into_response();
    }
    if !state.is_paused.load(Ordering::SeqCst) {
        return (StatusCode::OK, "Already running").into_response();
    }
    state.is_paused.store(false, Ordering::SeqCst);
    (StatusCode::OK, "Resuming").into_response()
}
