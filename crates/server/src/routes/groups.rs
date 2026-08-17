use axum::{extract::State, Json};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repomirror_core::repository::FolderGroupRepository;

#[derive(Deserialize)]
pub struct GroupBody { pub root_id: String, pub path: String }

pub async fn create_group(State(state): State<Arc<AppState>>, Json(body): Json<GroupBody>) -> Result<Json<serde_json::Value>, ApiError> {
    if body.path.contains("/./") || body.path.contains("/../") || body.path.starts_with("./") || body.path.starts_with("../") {
        return Err(ApiError::BadRequest("Path contains . or .. components".into()));
    }
    let db: &dyn FolderGroupRepository = &*state.db;
    db.create(&body.root_id, &body.path).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn delete_group(State(state): State<Arc<AppState>>, Json(body): Json<GroupBody>) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn FolderGroupRepository = &*state.db;
    db.delete(&body.root_id, &body.path).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
