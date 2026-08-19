use axum::{extract::{Path, Query, State}, Json};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::GitRepoRepository;

#[derive(Deserialize)]
pub struct CreateRepoRequest { pub url: String }

#[derive(Deserialize)]
pub struct ListRepoQuery { pub dock_id: Option<String> }

pub async fn create_repository(State(state): State<Arc<AppState>>, Json(req): Json<CreateRepoRequest>) -> Result<Json<GitRepository>, ApiError> {
    let db: &dyn GitRepoRepository = &*state.db;
    if let Some(existing) = db.find_by_url(&req.url).await? {
        return Ok(Json(existing));
    }
    Ok(Json(db.create(&req.url).await?))
}

pub async fn list_repositories(State(state): State<Arc<AppState>>, Query(q): Query<ListRepoQuery>) -> Result<Json<Vec<GitRepository>>, ApiError> {
    let db: &dyn GitRepoRepository = &*state.db;
    let repos = if let Some(dock_id) = q.dock_id {
        db.list_by_dock(&dock_id).await?
    } else {
        db.list().await?
    };
    Ok(Json(repos))
}

pub async fn get_repository(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<GitRepository>, ApiError> {
    let db: &dyn GitRepoRepository = &*state.db;
    Ok(Json(db.get(&id).await?.ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", id)))?))
}

pub async fn delete_repository(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn GitRepoRepository = &*state.db;
    db.delete(&id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
