use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    Json,
};
use repoharbor_core::models::*;
use repoharbor_core::paths;
use repoharbor_core::repository::{
    DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateItemRequest {
    pub repo_id: String,
    pub dock_id: String,
    pub item_type: String,
    pub branch: Option<String>,
    pub source_path: Option<String>,
    pub sync_frequency: Option<String>,
}

pub async fn create_item(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateItemRequest>,
) -> Result<Json<SyncItem>, ApiError> {
    let db = &*state.sync_item_repo;
    let item_type = req.item_type.clone();
    let branch = req.branch.unwrap_or_else(|| "main".to_string());
    let source_path = req.source_path.unwrap_or_default();
    let item = db
        .create(NewSyncItem {
            repo_id: req.repo_id,
            dock_id: req.dock_id,
            item_type,
            branch,
            source_path,
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: req.sync_frequency,
            dirty: false,
        })
        .await?;
    Ok(Json(item))
}

#[derive(Deserialize)]
pub struct ListItemsQuery {
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,
}

pub async fn list_items(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListItemsQuery>,
) -> Result<Json<Vec<SyncItem>>, ApiError> {
    let db = &*state.sync_item_repo;
    Ok(Json(
        db.list(ItemFilter {
            dock_id: q.dock_id,
            repo_id: q.repo_id,
            status: q.status,
        })
        .await?,
    ))
}

pub async fn get_item(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<SyncItem>, ApiError> {
    let db = &*state.sync_item_repo;
    Ok(Json(db.get(&id).await?.ok_or_else(|| {
        ApiError::NotFound(format!("Item {} not found", id))
    })?))
}

pub async fn update_item(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(patch): Json<ItemPatch>,
) -> Result<Json<SyncItem>, ApiError> {
    let db = &*state.sync_item_repo;
    Ok(Json(db.update(&id, patch).await?))
}

#[derive(Deserialize)]
pub struct DeleteItemQuery {
    pub delete_files: Option<bool>,
}

pub async fn delete_item(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(q): Query<DeleteItemQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let item_repo = &*state.sync_item_repo;
    let task_repo = &*state.sync_task_repo;
    let dest_repo = &*state.destination_repo;
    let dock_repo = &*state.dock_repo;
    let git_repo = &*state.git_repo;
    let task_mgr = &state.task_manager;

    let item = SyncItemRepository::get(item_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?;

    if task_mgr.is_item_running(&id).await {
        return Err(ApiError::Conflict(
            "Cannot delete sync item: a sync task is still running. Cancel it first.".to_string(),
        ));
    }

    let local_path = compute_local_path(dock_repo, git_repo, &item).await.ok();

    SyncTaskRepository::delete_by_item(task_repo, &id)
        .await
        .unwrap_or(0);
    let dest_count = dest_repo.count_direct(&id).await.unwrap_or(0);
    let _ = dest_count;
    SyncItemRepository::delete(item_repo, &id).await?;

    if q.delete_files.unwrap_or(false) {
        if let Some(ref path) = local_path {
            let p = std::path::Path::new(path);
            if p.exists() {
                let _ = std::fs::remove_dir_all(p);
            }
        }
    }

    Ok(Json(serde_json::json!({"status": "ok"})))
}

async fn compute_local_path(
    dock_repo: &dyn DockRepository,
    git_repo: &dyn GitRepoRepository,
    item: &SyncItem,
) -> Result<String, ApiError> {
    let dock = DockRepository::get(dock_repo, &item.dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", item.dock_id)))?;
    let repo = GitRepoRepository::get(git_repo, &item.repo_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", item.repo_id)))?;
    Ok(paths::resolve_dest_path(&dock, &repo, item)
        .to_string_lossy()
        .to_string())
}

#[derive(Serialize)]
pub struct ItemDeletionPreview {
    pub item_id: String,
    pub item_type: String,
    pub branch: String,
    pub task_records_count: i64,
    pub has_running_task: bool,
    pub local_path: Option<String>,
    pub local_path_exists: bool,
}

pub async fn item_deletion_preview(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<ItemDeletionPreview>, ApiError> {
    let item_repo = &*state.sync_item_repo;
    let task_repo = &*state.sync_task_repo;
    let dock_repo = &*state.dock_repo;
    let git_repo = &*state.git_repo;
    let task_mgr = &state.task_manager;

    let item = SyncItemRepository::get(item_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?;
    let has_running_task = task_mgr.is_item_running(&id).await;
    let task_records_count = SyncTaskRepository::count_by_item(task_repo, &id)
        .await
        .unwrap_or(0);
    let local_path = compute_local_path(dock_repo, git_repo, &item).await.ok();
    let local_path_exists = local_path
        .as_ref()
        .map(|p| std::path::Path::new(p).exists())
        .unwrap_or(false);

    Ok(Json(ItemDeletionPreview {
        item_id: id,
        item_type: item.item_type,
        branch: item.branch,
        task_records_count,
        has_running_task,
        local_path,
        local_path_exists,
    }))
}

#[derive(Deserialize)]
pub struct MoveBody {
    pub target_dock_id: String,
    pub move_files: bool,
}

pub async fn move_item(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(body): Json<MoveBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let item_repo = &*state.sync_item_repo;
    let dock_repo = &*state.dock_repo;
    let git_repo = &*state.git_repo;
    let item = SyncItemRepository::get(item_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?;
    let old_dock = DockRepository::get(dock_repo, &item.dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound("Source dock not found".into()))?;
    let new_dock = DockRepository::get(dock_repo, &body.target_dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound("Target dock not found".into()))?;
    let repo = GitRepoRepository::get(git_repo, &item.repo_id)
        .await?
        .ok_or_else(|| ApiError::NotFound("Repository not found".into()))?;

    if body.move_files {
        let old_path = paths::resolve_dest_path(&old_dock, &repo, &item);
        let new_item = SyncItem {
            dock_id: body.target_dock_id.clone(),
            ..item.clone()
        };
        let new_path = paths::resolve_dest_path(&new_dock, &repo, &new_item);

        if old_path != new_path && old_path.exists() {
            if let Some(parent) = new_path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| {
                    ApiError::BadRequest(format!("Failed to create target directory: {e}"))
                })?;
            }
            if let Err(e) = std::fs::rename(&old_path, &new_path) {
                tracing::warn!(error = %e, ?old_path, ?new_path, "rename failed, falling back to copy+delete");
                if std::fs::copy(&old_path, &new_path).is_ok() {
                    let _ = std::fs::remove_dir_all(&old_path);
                } else {
                    return Err(ApiError::BadRequest(format!("Failed to move files: {e}")));
                }
            }
        }
    }

    item_repo
        .move_item(&id, &body.target_dock_id, body.move_files)
        .await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
