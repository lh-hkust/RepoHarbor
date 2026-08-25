use axum::{extract::State, Json, http::StatusCode};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use crate::routes::TaskSubmitResponse;
use repoharbor_core::models::*;
use repoharbor_core::repository::{SyncItemRepository, GitRepoRepository, DockRepository, SyncTaskRepository};
use repoharbor_core::paths::resolve_dest_path;
use repoharbor_core::sync::{prepare_source, compare_trees, apply_sync, detect_exceptions};
use repoharbor_core::error::SyncError;
use repoharbor_core::task_manager::{TaskSource, TaskError};
use uuid::Uuid;
use chrono::Utc;

fn error_category_for(e: &SyncError) -> Option<String> {
    Some(e.category().to_string())
}

#[derive(Deserialize)]
pub struct PreviewRequest { pub item_ids: Vec<String> }

pub async fn preview(State(state): State<Arc<AppState>>, Json(req): Json<PreviewRequest>) -> Result<(StatusCode, Json<Vec<TaskSubmitResponse>>), ApiError> {
    let item_db: &dyn SyncItemRepository = &*state.db;
    for item_id in &req.item_ids {
        let item = item_db.get(item_id).await?
            .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", item_id)))?;
        if item.current_state != "idle" {
            return Err(ApiError::Conflict("正在同步中".to_string()));
        }
    }
    let mut results = Vec::new();
    for item_id in &req.item_ids {
        let task_id = state.task_manager.submit_preview(item_id.clone(), TaskSource::Manual).await
            .map_err(|e| match e {
                TaskError::AlreadyRunning(_) => ApiError::Conflict("正在同步中".to_string()),
                TaskError::NotFound(m) => ApiError::NotFound(m),
                _ => ApiError::BadRequest(e.to_string()),
            })?;
        results.push(TaskSubmitResponse { task_id, status: "pending".to_string() });
    }
    Ok((StatusCode::ACCEPTED, Json(results)))
}

#[derive(Deserialize)]
pub struct ExecuteRequest { pub preview_id: Uuid }

pub async fn execute(State(state): State<Arc<AppState>>, Json(req): Json<ExecuteRequest>) -> Result<(StatusCode, Json<TaskSubmitResponse>), ApiError> {
    let cached = state.preview_cache.lock().await.get(&req.preview_id).cloned();
    let cached = match cached {
        Some(c) if c.expires_at > Utc::now() => c,
        Some(_) => return Err(ApiError::BadRequest("Preview expired".into())),
        None => return Err(ApiError::NotFound("Preview not found or expired".into())),
    };
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(&cached.item_id).await?
        .ok_or_else(|| ApiError::NotFound("Item not found".into()))?;
    if item.current_state != "idle" {
        return Err(ApiError::Conflict("正在同步中".to_string()));
    }
    let task_id = state.task_manager.submit(cached.item_id.clone(), TaskSource::Manual).await
        .map_err(|e| match e {
            TaskError::AlreadyRunning(_) => ApiError::Conflict("正在同步中".to_string()),
            TaskError::NotFound(m) => ApiError::NotFound(m),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    state.preview_cache.lock().await.remove(&req.preview_id);
    Ok((StatusCode::ACCEPTED, Json(TaskSubmitResponse { task_id, status: "pending".to_string() })))
}

pub async fn execute_sync_for_item(state: &AppState, item_id: &str, force: bool) -> Result<SyncResult, ApiError> {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(item_id).await?.ok_or_else(|| ApiError::NotFound(format!("Item {} not found", item_id)))?;

    let repo_db: &dyn GitRepoRepository = &*state.db;
    let repo = repo_db.get(&item.repo_id).await?
        .ok_or_else(|| ApiError::NotFound("Repository not found".into()))?;

    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());
    let reuse = state.preview_cache.lock().await.values().any(|c| c.item_id == item_id);
    let (source_dir, commit) = match prepare_source(&item, &repo.url, &state.cache_dir, proxy, reuse) {
        Ok(v) => v,
        Err(e) => {
            let task_db: &dyn SyncTaskRepository = &*state.db;
            let _ = task_db.create(NewSyncTask {
                sync_item_id: item_id.to_string(),
                dock_id: Some(item.dock_id.clone()),
                status: "failed".to_string(),
                commit: None,
                files_added: 0, files_modified: 0, files_deleted: 0,
                error_message: Some(e.to_string()),
                error_category: error_category_for(&e),
                source: "manual".to_string(),
            }).await;
            let _ = item_db.update_status(item_id, "failed", None).await;
            return Err(ApiError::from(e));
        }
    };

    let dock_db: &dyn DockRepository = &*state.db;
    let dock = dock_db.get(&item.dock_id).await?
        .ok_or_else(|| ApiError::NotFound("Dock not found".into()))?;
    let dest_dir = resolve_dest_path(&dock, &repo, &item);

    let changes = compare_trees(&source_dir, &dest_dir, &item.exclude_patterns);
    let exceptions = detect_exceptions(&changes, &source_dir, &dest_dir);

    if !force && !exceptions.is_empty() {
        return Ok(SyncResult { files_added: 0, files_modified: 0, files_deleted: 0 });
    }

    let result = match apply_sync(&source_dir, &dest_dir, item.mirror, &item.exclude_patterns) {
        Ok(r) => r,
        Err(e) => {
            let _ = item_db.update_status(item_id, "failed", None).await;
            let task_db: &dyn SyncTaskRepository = &*state.db;
            let _ = task_db.create(NewSyncTask {
                sync_item_id: item_id.to_string(),
                dock_id: Some(item.dock_id.clone()),
                status: "failed".to_string(),
                commit: None,
                files_added: 0, files_modified: 0, files_deleted: 0,
                error_message: Some(e.to_string()),
                error_category: error_category_for(&e),
                source: "manual".to_string(),
            }).await;
            return Err(ApiError::from(e));
        }
    };

    item_db.update_status(item_id, "success", Some(&commit)).await?;
    let task_db: &dyn SyncTaskRepository = &*state.db;
    let _ = task_db.create(NewSyncTask {
        sync_item_id: item_id.to_string(),
        dock_id: Some(item.dock_id.clone()),
        status: "success".to_string(),
        commit: Some(commit),
        files_added: result.files_added as i64,
        files_modified: result.files_modified as i64,
        files_deleted: result.files_deleted as i64,
        error_message: None,
        error_category: None,
        source: "manual".to_string(),
    }).await;
    Ok(result)
}
