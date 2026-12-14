use axum::extract::State;
use axum::http::StatusCode;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use crate::routes::error::ApiError;
use crate::state::AppState;

pub fn router() -> axum::Router<Arc<AppState>> {
    use axum::routing::post;
    axum::Router::new()
        .route("/pause", post(pause))
        .route("/resume", post(resume))
}

async fn pause(State(state): State<Arc<AppState>>) -> Result<(StatusCode, &'static str), ApiError> {
    if state.shutdown_flag.load(Ordering::SeqCst) {
        return Err(ApiError::ConflictCode {
            code: "server_shutting_down",
            message: "Server is shutting down".into(),
        });
    }
    if state.is_paused.load(Ordering::SeqCst) {
        return Ok((StatusCode::OK, "Already paused"));
    }
    state.event_broadcaster.broadcast_service_pausing();
    state.is_paused.store(true, Ordering::SeqCst);
    Ok((StatusCode::OK, "Pausing"))
}

async fn resume(
    State(state): State<Arc<AppState>>,
) -> Result<(StatusCode, &'static str), ApiError> {
    if state.shutdown_flag.load(Ordering::SeqCst) {
        return Err(ApiError::ConflictCode {
            code: "server_shutting_down",
            message: "Server is shutting down".into(),
        });
    }
    if !state.is_paused.load(Ordering::SeqCst) {
        return Ok((StatusCode::OK, "Already running"));
    }
    state.is_paused.store(false, Ordering::SeqCst);
    Ok((StatusCode::OK, "Resuming"))
}
