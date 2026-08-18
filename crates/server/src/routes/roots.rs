use axum::{extract::{Path, State}, Json};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::RootDirectory;
use repoharbor_core::repository::RootDirectoryRepository;

#[derive(Deserialize)]
pub struct CreateRootBody { pub path: String }

pub async fn create_root(State(state): State<Arc<AppState>>, Json(body): Json<CreateRootBody>) -> Result<Json<RootDirectory>, ApiError> {
    if !std::path::Path::new(&body.path).is_dir() {
        return Err(ApiError::BadRequest("Path does not exist or is not a directory".into()));
    }
    let db: &dyn RootDirectoryRepository = &*state.db;
    Ok(Json(db.create(&body.path).await?))
}

pub async fn delete_root(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn RootDirectoryRepository = &*state.db;
    db.delete(&id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn list_roots(State(state): State<Arc<AppState>>) -> Result<Json<Vec<RootDirectory>>, ApiError> {
    let db: &dyn RootDirectoryRepository = &*state.db;
    Ok(Json(db.list().await?))
}
