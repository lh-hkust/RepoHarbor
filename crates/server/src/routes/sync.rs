use crate::routes::error::ApiError;
use crate::routes::TaskSubmitResponse;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use repoharbor_core::models::ChecksumAction;
use repoharbor_core::task_manager::{TaskError, TaskSource};
use serde::Deserialize;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
pub struct PreviewRequest {
    pub item_ids: Vec<String>,
}

pub async fn preview(
    State(state): State<Arc<AppState>>,
    Json(req): Json<PreviewRequest>,
) -> Result<(StatusCode, Json<Vec<TaskSubmitResponse>>), ApiError> {
    let item_db = &*state.sync_item_repo;
    for item_id in &req.item_ids {
        let item = item_db
            .get(item_id)
            .await?
            .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", item_id)))?;
        if item.current_state != "idle" && item.current_state != "error" {
            return Err(ApiError::ConflictCode {
                code: "sync_running",
                message: "sync_in_progress".to_string(),
            });
        }
    }
    let mut results = Vec::new();
    for item_id in &req.item_ids {
        let task_id = state
            .task_manager
            .submit_preview(item_id.clone(), TaskSource::Manual)
            .await
            .map_err(|e| match e {
                TaskError::AlreadyRunning(_) => ApiError::ConflictCode {
                    code: "sync_running",
                    message: "sync_in_progress".to_string(),
                },
                TaskError::NotFound(m) => ApiError::NotFound(m),
                _ => ApiError::BadRequest(e.to_string()),
            })?;
        results.push(TaskSubmitResponse {
            task_id,
            status: "pending".to_string(),
        });
    }
    Ok((StatusCode::ACCEPTED, Json(results)))
}

#[derive(Deserialize)]
pub struct ExecuteRequest {
    pub preview_id: Uuid,
    /// U4b: apply a detected mass deletion instead of parking the sync as
    /// `awaiting_confirmation`. The guard stays armed unless the client
    /// explicitly confirms with `force = true`.
    #[serde(default)]
    pub force: bool,
}

#[derive(Deserialize)]
pub struct ChecksumActionQuery {
    pub checksum_action: Option<String>,
}

pub async fn execute(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ChecksumActionQuery>,
    Json(req): Json<ExecuteRequest>,
) -> Result<(StatusCode, Json<TaskSubmitResponse>), ApiError> {
    let cached = state
        .preview_cache
        .lock()
        .await
        .get(&req.preview_id)
        .cloned();
    let cached = match cached {
        Some(c) if c.expires_at > Utc::now() => c,
        Some(_) => return Err(ApiError::BadRequest("Preview expired".into())),
        None => return Err(ApiError::NotFound("Preview not found or expired".into())),
    };
    let item_db = &*state.sync_item_repo;
    let item = item_db
        .get(&cached.item_id)
        .await?
        .ok_or_else(|| ApiError::NotFound("Item not found".into()))?;
    if item.current_state != "idle" {
        return Err(ApiError::ConflictCode {
            code: "sync_running",
            message: "sync_in_progress".to_string(),
        });
    }
    let _checksum_action = match q.checksum_action.as_deref() {
        None => None,
        Some(s) => Some(match s {
            "overwrite" => ChecksumAction::Overwrite,
            "keep_existing" => ChecksumAction::KeepExisting,
            "skip_mismatched" => ChecksumAction::SkipMismatched,
            _ => {
                return Err(ApiError::BadRequest(format!(
                    "Invalid checksum_action: {}",
                    s
                )))
            }
        }),
    };
    let result = state
        .task_manager
        .submit_with_force(cached.item_id.clone(), TaskSource::Manual, req.force)
        .await;
    let task_id = result.map_err(|e| match e {
        TaskError::AlreadyRunning(_) => ApiError::ConflictCode {
            code: "sync_running",
            message: "sync_in_progress".to_string(),
        },
        TaskError::NotFound(m) => ApiError::NotFound(m),
        _ => ApiError::BadRequest(e.to_string()),
    })?;
    state.preview_cache.lock().await.remove(&req.preview_id);
    Ok((
        StatusCode::ACCEPTED,
        Json(TaskSubmitResponse {
            task_id,
            status: "pending".to_string(),
        }),
    ))
}
