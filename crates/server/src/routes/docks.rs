use axum::{extract::{Path, State}, Json};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::{DockRepository, GitRepoRepository, SyncItemRepository};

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

pub async fn delete_dock(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn DockRepository = &*state.db;
    db.delete(&id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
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
