use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::{
    extract::{Path, State},
    Json,
};
use repoharbor_core::models::SyncTask;
use repoharbor_core::task_manager::{
    RunningTaskInfo, TaskError, TaskEvent, TASK_STATUS_AWAITING_CONFIRMATION,
};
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
    // A persisted awaiting_confirmation task is cancelled synchronously (the
    // user dismissed a checksum conflict decision point, T9/ER-06) while a
    // running task gets a cooperative cancel request. Pre-read only picks the
    // honest response body; TaskManager::cancel owns the behavior.
    let is_awaiting = state
        .sync_task_repo
        .get_by_id(&task_id)
        .await?
        .is_some_and(|t| t.status == TASK_STATUS_AWAITING_CONFIRMATION);
    state
        .task_manager
        .cancel(&task_id)
        .await
        .map_err(|e| match e {
            TaskError::NotFound(m) => ApiError::NotFound(m),
            TaskError::Db(e) => ApiError::Db(e),
            TaskError::AlreadyRunning(m) => ApiError::ConflictCode {
                code: "sync_running",
                message: m,
            },
            TaskError::Internal(m) => ApiError::BadRequest(m),
            TaskError::DockMigrationInProgress(m) => ApiError::ConflictCode {
                code: "migration_in_progress",
                message: m,
            },
            TaskError::Conflict(m) => ApiError::ConflictCode {
                code: "sync_running",
                message: m,
            },
        })?;
    Ok(Json(CancelResponse {
        status: if is_awaiting {
            "cancelled".to_string()
        } else {
            "cancel_requested".to_string()
        },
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
                    tracing::error!(task_id = %task_id, error = %e, "sse: failed to serialize event");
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
                                        tracing::error!(task_id = %task_id, error = %e, "sse: failed to serialize event");
                                        continue;
                                    }
                                }
                                if matches!(event, TaskEvent::TaskCompleted { .. }) {
                                    break;
                                }
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                            tracing::warn!(task_id = %task_id, lagged = n, "sse: receiver lagged");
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

#[derive(Serialize)]
pub struct TaskStatusResponse {
    pub state: String,
    pub phase: Option<String>,
    pub current: Option<u64>,
    pub total: Option<u64>,
    /// Terminal failure/conflict detail from the persisted task row, so the
    /// REST polling fallback can show why a task ended (ER-05/T9).
    pub error_message: Option<String>,
    pub error_category: Option<String>,
}

impl TaskStatusResponse {
    pub fn from_running(info: RunningTaskInfo) -> Self {
        Self {
            state: "running".to_string(),
            phase: info.phase.clone(),
            current: Some(info.current),
            total: Some(info.total),
            error_message: None,
            error_category: None,
        }
    }

    pub fn from_db(task: SyncTask) -> Self {
        Self {
            state: task.status.clone(),
            phase: task.progress_phase.clone(),
            current: Some(task.progress_current as u64),
            total: Some(task.progress_total as u64),
            error_message: task.error_message.clone(),
            error_category: task.error_category.clone(),
        }
    }
}

pub async fn get_task_status(
    State(state): State<Arc<AppState>>,
    Path(task_id): Path<String>,
) -> Result<Json<TaskStatusResponse>, ApiError> {
    if let Some(info) = state.task_manager.get_task_status(&task_id).await {
        return Ok(Json(TaskStatusResponse::from_running(info)));
    }
    if let Some(task) = state.sync_task_repo.get_by_id(&task_id).await? {
        return Ok(Json(TaskStatusResponse::from_db(task)));
    }
    Err(ApiError::NotFound(format!("Task {} not found", task_id)))
}
