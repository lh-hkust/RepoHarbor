use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{extract::State, Json};
use repoharbor_core::repository::ConfigRepository;
use serde::Deserialize;
use std::sync::Arc;

#[derive(Deserialize)]
pub struct GroupBody {
    pub root_id: String,
    pub path: String,
}

pub async fn create_group(
    State(state): State<Arc<AppState>>,
    Json(body): Json<GroupBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if body.path.contains("/./")
        || body.path.contains("/../")
        || body.path.starts_with("./")
        || body.path.starts_with("../")
    {
        return Err(ApiError::BadRequest(
            "Path contains . or .. components".into(),
        ));
    }
    let db: &dyn ConfigRepository = &*state.config_repo;
    db.create_folder_group(&body.root_id, &body.path).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn delete_group(
    State(state): State<Arc<AppState>>,
    Json(body): Json<GroupBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn ConfigRepository = &*state.config_repo;
    db.delete_folder_group(&body.root_id, &body.path).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
