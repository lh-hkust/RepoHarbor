use axum::{extract::{Path, State}, Json};
use axum::response::sse::{Event, Sse, KeepAlive};
use std::sync::Arc;
use std::time::Duration;
use std::convert::Infallible;
use serde::Serialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::task_manager::{TaskEvent, TaskError};

#[derive(Serialize)]
pub struct CancelResponse {
    pub status: String,
}

pub async fn cancel_task(
    State(state): State<Arc<AppState>>,
    Path(task_id): Path<String>,
) -> Result<Json<CancelResponse>, ApiError> {
    state.task_manager.cancel(&task_id).await
        .map_err(|e| match e {
            TaskError::NotFound(m) => ApiError::NotFound(m),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    Ok(Json(CancelResponse {
        status: "cancel_requested".to_string(),
    }))
}

pub async fn task_events(
    State(state): State<Arc<AppState>>,
    Path(task_id): Path<String>,
) -> Result<Sse<impl tokio_stream::Stream<Item = Result<Event, Infallible>>>, ApiError> {
    let task_info = state.task_manager.get_task_status(&task_id).await;
    if task_info.is_none() {
        return Err(ApiError::NotFound(format!(
            "Task {} not found or already completed",
            task_id
        )));
    }

    let mut rx = state.task_manager.subscribe();
    let stream = async_stream::stream! {
        loop {
            let timeout = tokio::time::sleep(Duration::from_secs(30));
            tokio::pin!(timeout);
            tokio::select! {
                recv_result = rx.recv() => {
                    match recv_result {
                        Ok(event) => {
                            if event.task_id() == task_id {
                                let json = serde_json::to_string(&event).unwrap_or_default();
                                yield Ok(Event::default().data(&json));
                                if matches!(event, TaskEvent::TaskCompleted { .. }) {
                                    break;
                                }
                            }
                        }
                        Err(_) => break,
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
