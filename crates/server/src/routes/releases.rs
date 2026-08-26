use axum::{extract::{Query, State}, Json, http::StatusCode};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use crate::routes::TaskSubmitResponse;
use repoharbor_core::releases;
use repoharbor_core::repository::SyncItemRepository;
use repoharbor_core::task_manager::{TaskSource, TaskError};
use repoharbor_core::models::ChecksumAction;

#[derive(Deserialize)]
pub struct ListReleasesQuery {
    pub owner: String,
    pub repo: String,
}

pub async fn list_releases(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListReleasesQuery>,
) -> Result<Json<Vec<releases::GitHubRelease>>, ApiError> {
    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = default_proxy.as_deref();
    let releases = releases::fetch_releases(&q.owner, &q.repo, proxy)
        .await
        .map_err(ApiError::from)?;
    Ok(Json(releases))
}

#[derive(Deserialize)]
pub struct PreviewReleaseSyncRequest {
    pub item_id: String,
}

pub async fn preview_release_sync(
    State(state): State<Arc<AppState>>,
    Json(req): Json<PreviewReleaseSyncRequest>,
) -> Result<(StatusCode, Json<TaskSubmitResponse>), ApiError> {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(&req.item_id).await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", req.item_id)))?;
    if item.current_state != "idle" {
        return Err(ApiError::Conflict("正在同步中".to_string()));
    }
    let task_id = state.task_manager.submit_release_preview(req.item_id.clone(), TaskSource::Manual).await
        .map_err(|e| match e {
            TaskError::AlreadyRunning(_) => ApiError::Conflict("正在同步中".to_string()),
            TaskError::NotFound(m) => ApiError::NotFound(m),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    Ok((StatusCode::ACCEPTED, Json(TaskSubmitResponse { task_id, status: "pending".to_string() })))
}

#[derive(Deserialize)]
pub struct SyncReleasesRequest {
    pub item_id: String,
    pub checksum_action: Option<String>,
    pub preview_id: Option<String>,
}

pub async fn sync_releases(
    State(state): State<Arc<AppState>>,
    Json(req): Json<SyncReleasesRequest>,
) -> Result<(StatusCode, Json<TaskSubmitResponse>), ApiError> {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(&req.item_id).await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", req.item_id)))?;
    if item.current_state != "idle" {
        return Err(ApiError::Conflict("正在同步中".to_string()));
    }
    let checksum_action = match req.checksum_action.as_deref() {
        None => None,
        Some(s) => Some(match s {
            "overwrite" => ChecksumAction::Overwrite,
            "keep_existing" => ChecksumAction::KeepExisting,
            "skip_mismatched" => ChecksumAction::SkipMismatched,
            _ => return Err(ApiError::BadRequest(format!("Invalid checksum_action: {}", s))),
        }),
    };
    let task_id = state.task_manager.submit_release(req.item_id.clone(), TaskSource::Manual, checksum_action, req.preview_id).await
        .map_err(|e| match e {
            TaskError::AlreadyRunning(_) => ApiError::Conflict("正在同步中".to_string()),
            TaskError::NotFound(m) => ApiError::NotFound(m),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    Ok((StatusCode::ACCEPTED, Json(TaskSubmitResponse { task_id, status: "pending".to_string() })))
}
