use axum::{extract::{Path, Query, State}, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::{DatabaseRepository, DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository};
use repoharbor_core::task_manager::TaskManager;

#[derive(Deserialize)]
pub struct CreateDockRequest {
    pub name: String,
    pub root_path: String,
    pub naming_strategy: Option<String>,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
}

pub async fn create_dock(State(state): State<Arc<AppState>>, Json(req): Json<CreateDockRequest>) -> Result<Json<Dock>, ApiError> {
    let db: &dyn DockRepository = &*state.db;
    let naming = req.naming_strategy.unwrap_or_else(|| "{owner}/{repo}/{type}".to_string());
    let dock = db.create(&req.name, &req.root_path, &naming).await?;
    if let Some(proxy) = req.default_proxy {
        let patch = DockPatch { name: None, root_path: None, naming_strategy: None,
            default_proxy: Some(Some(proxy)), default_sync_frequency: req.default_sync_frequency.map(Some), apply_to: None };
        return Ok(Json(db.update(&dock.id, patch).await?));
    }
    Ok(Json(dock))
}

pub async fn list_docks(State(state): State<Arc<AppState>>) -> Result<Json<Vec<Dock>>, ApiError> {
    let db: &dyn DockRepository = &*state.db;
    Ok(Json(db.list().await?))
}

pub async fn get_dock(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<Dock>, ApiError> {
    let db: &dyn DockRepository = &*state.db;
    Ok(Json(db.get(&id).await?.ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?))
}

pub async fn update_dock(State(state): State<Arc<AppState>>, Path(id): Path<String>, Json(patch): Json<DockPatch>) -> Result<Json<Dock>, ApiError> {
    let db: &dyn DockRepository = &*state.db;
    Ok(Json(db.update(&id, patch).await?))
}

#[derive(Deserialize)]
pub struct DeleteDockQuery {
    pub delete_files: Option<bool>,
}

pub async fn delete_dock(State(state): State<Arc<AppState>>, Path(id): Path<String>, Query(q): Query<DeleteDockQuery>) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn DatabaseRepository = &*state.db;
    let task_mgr = &state.task_manager;

    let dock = DockRepository::get(db, &id).await?.ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;

    let items = SyncItemRepository::list(db, ItemFilter { dock_id: Some(id.clone()), repo_id: None, status: None }).await?;
    let mut running_items: Vec<String> = Vec::new();
    for item in &items {
        if task_mgr.is_item_running(&item.id).await {
            running_items.push(item.id.clone());
        }
    }
    if !running_items.is_empty() {
        return Err(ApiError::Conflict(format!("Cannot delete dock: {} sync task(s) still running. Cancel them first.", running_items.len())));
    }

    let task_count = SyncTaskRepository::delete_by_dock(db, &id).await.unwrap_or(0);
    let item_count = SyncItemRepository::delete_by_dock(db, &id).await.unwrap_or(0);
    db.remove_all_repos(&id).await?;
    DockRepository::delete(db, &id).await?;

    if q.delete_files.unwrap_or(false) {
        let root = std::path::Path::new(&dock.root_path);
        if root.exists() {
            let _ = std::fs::remove_dir_all(root);
        }
    }

    Ok(Json(serde_json::json!({
        "status": "ok",
        "deleted_items": item_count,
        "deleted_tasks": task_count,
    })))
}

#[derive(Serialize)]
pub struct DockDeletionPreview {
    pub dock_id: String,
    pub dock_name: String,
    pub root_path: String,
    pub sync_items_count: i64,
    pub task_records_count: i64,
    pub has_running_tasks: bool,
    pub running_item_ids: Vec<String>,
}

pub async fn dock_deletion_preview(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<DockDeletionPreview>, ApiError> {
    let db: &dyn DatabaseRepository = &*state.db;
    let task_mgr = &state.task_manager;

    let dock = DockRepository::get(db, &id).await?.ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;
    let items = SyncItemRepository::list(db, ItemFilter { dock_id: Some(id.clone()), repo_id: None, status: None }).await?;
    let mut running_item_ids: Vec<String> = Vec::new();
    for item in &items {
        if task_mgr.is_item_running(&item.id).await {
            running_item_ids.push(item.id.clone());
        }
    }
    let sync_items_count = items.len() as i64;
    let task_records_count = SyncTaskRepository::count_by_dock(db, &id).await.unwrap_or(0);

    Ok(Json(DockDeletionPreview {
        dock_id: id,
        dock_name: dock.name,
        root_path: dock.root_path,
        sync_items_count,
        task_records_count,
        has_running_tasks: !running_item_ids.is_empty(),
        running_item_ids,
    }))
}

#[derive(Deserialize)]
pub struct AddRepoToDockRequest {
    pub repo_id: String,
    pub create_default_sync_items: Option<bool>,
}

pub async fn add_repo_to_dock(State(state): State<Arc<AppState>>, Path(dock_id): Path<String>, Json(req): Json<AddRepoToDockRequest>) -> Result<Json<serde_json::Value>, ApiError> {
    let repo_db: &dyn GitRepoRepository = &*state.db;
    repo_db.add_to_dock(&dock_id, &req.repo_id).await?;
    if req.create_default_sync_items.unwrap_or(true) {
        let item_db: &dyn SyncItemRepository = &*state.db;
        if item_db.find_by_repo_dock_type(&req.repo_id, &dock_id, "repo").await?.is_none() {
            let _ = item_db.create(NewSyncItem {
                repo_id: req.repo_id.clone(), dock_id: dock_id.clone(),
                item_type: "repo".to_string(), branch: "main".to_string(),
                source_path: String::new(), mirror: false, proxy: None,
                exclude_patterns: vec![], release_filter: None,
                local_path_override: None, sync_frequency: None,
            }).await;
        }
    }
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn remove_repo_from_dock(State(state): State<Arc<AppState>>, Path(params): Path<(String, String)>) -> Result<Json<serde_json::Value>, ApiError> {
    let (dock_id, repo_id) = params;
    let repo_db: &dyn GitRepoRepository = &*state.db;
    repo_db.remove_from_dock(&dock_id, &repo_id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
