use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::{
    extract::{Path, State},
    Json,
};
use repoharbor_core::task_manager::{TaskError, TaskEvent};
use serde::Serialize;
use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

#[derive(Serialize)]
pub struct CancelResponse {
    pub status: String,
}

pub async fn cancel_task(
    State(state): State<Arc<AppState>>,
    Path(task_id): Path<String>,
) -> Result<Json<CancelResponse>, ApiError> {
    state
        .task_manager
        .cancel(&task_id)
        .await
        .map_err(|e| match e {
            TaskError::NotFound(m) => ApiError::NotFound(m),
            TaskError::Db(e) => ApiError::Db(e),
            TaskError::AlreadyRunning(m) => ApiError::Conflict(m),
            TaskError::Internal(m) => ApiError::BadRequest(m),
            TaskError::DockMigrationInProgress(m) => ApiError::Conflict(m),
        })?;
    Ok(Json(CancelResponse {
        status: "cancel_requested".to_string(),
    }))
}

pub async fn task_events(
    State(state): State<Arc<AppState>>,
    Path(task_id): Path<String>,
) -> Result<Sse<impl tokio_stream::Stream<Item = Result<Event, Infallible>>>, ApiError> {
    let mut rx = state.task_manager.subscribe();

    let task_info = state.task_manager.get_task_status(&task_id).await;
    let pending_event: Option<TaskEvent> = if task_info.is_none() {
        match rx.try_recv() {
            Ok(event) if event.task_id() == task_id => Some(event),
            _ => {
                return Err(ApiError::NotFound(format!(
                    "Task {} not found or already completed",
                    task_id
                )));
            }
        }
    } else {
        None
    };

    let stream = async_stream::stream! {
        if let Some(event) = pending_event {
            match serde_json::to_string(&event) {
                Ok(json) => yield Ok(Event::default().data(&json)),
                Err(e) => {
                    tracing::error!("SSE: failed to serialize event: {}", e);
                }
            }
            return;
        }

        loop {
            let timeout = tokio::time::sleep(Duration::from_secs(30));
            tokio::pin!(timeout);
            tokio::select! {
                recv_result = rx.recv() => {
                    match recv_result {
                        Ok(event) => {
                            if event.task_id() == task_id {
                                match serde_json::to_string(&event) {
                                    Ok(json) => yield Ok(Event::default().data(&json)),
                                    Err(e) => {
                                        tracing::error!("SSE: failed to serialize event: {}", e);
                                        continue;
                                    }
                                }
                                if matches!(event, TaskEvent::TaskCompleted { .. }) {
                                    break;
                                }
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                            tracing::warn!("SSE: receiver lagged by {} messages", n);
                            continue;
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => {
                            break;
                        }
                    }
                }
                _ = &mut timeout => {
                    yield Ok(Event::default().comment("heartbeat"));
                }
            }
        }
    };

    Ok(Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(30))
            .text("heartbeat"),
    ))
}
