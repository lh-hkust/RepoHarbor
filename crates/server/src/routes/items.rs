use axum::{extract::{Path, Query, State}, Json};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::SyncItemRepository;

#[derive(Deserialize)]
pub struct CreateItemRequest {
    pub repo_id: String,
    pub dock_id: String,
    pub item_type: String,
    pub branch: Option<String>,
    pub source_path: Option<String>,
    pub sync_frequency: Option<String>,
}

pub async fn create_item(State(state): State<Arc<AppState>>, Json(req): Json<CreateItemRequest>) -> Result<Json<SyncItem>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    let item_type = req.item_type.clone();
    let branch = req.branch.unwrap_or_else(|| "main".to_string());
    let source_path = req.source_path.unwrap_or_default();
    let item = db.create(NewSyncItem {
        repo_id: req.repo_id, dock_id: req.dock_id, item_type,
        branch, source_path, mirror: false, proxy: None,
        exclude_patterns: vec![], release_filter: None,
        local_path_override: None, sync_frequency: req.sync_frequency,
    }).await?;
    Ok(Json(item))
}

#[derive(Deserialize)]
pub struct ListItemsQuery {
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,
}

pub async fn list_items(State(state): State<Arc<AppState>>, Query(q): Query<ListItemsQuery>) -> Result<Json<Vec<SyncItem>>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    Ok(Json(db.list(ItemFilter { dock_id: q.dock_id, repo_id: q.repo_id, status: q.status }).await?))
}

pub async fn get_item(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<SyncItem>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    Ok(Json(db.get(&id).await?.ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?))
}

pub async fn update_item(State(state): State<Arc<AppState>>, Path(id): Path<String>, Json(patch): Json<ItemPatch>) -> Result<Json<SyncItem>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    Ok(Json(db.update(&id, patch).await?))
}

pub async fn delete_item(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    db.delete(&id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

#[derive(Deserialize)]
pub struct MoveBody { pub target_dock_id: String, pub move_files: bool }

pub async fn move_item(State(state): State<Arc<AppState>>, Path(id): Path<String>, Json(body): Json<MoveBody>) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    db.get(&id).await?.ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?;
    db.move_item(&id, &body.target_dock_id, body.move_files).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
