use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{extract::State, Json};
use repoharbor_core::config::{parse_config_json, Config, ConfigError};
use serde::Deserialize;
use std::sync::Arc;

#[derive(Deserialize)]
pub struct ImportBody {
    pub json: String,
}

pub async fn get_config(State(state): State<Arc<AppState>>) -> Result<Json<Config>, ApiError> {
    Ok(Json(state.config_repo.export_config().await?))
}

pub async fn import_config(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ImportBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let config = parse_config_json(&body.json, &state.gitlab_instances).map_err(|e| match e {
        ConfigError::InvalidVersion(v) => {
            ApiError::BadRequest(format!("Unsupported schemaVersion: {}", v))
        }
        ConfigError::Validation(m) => ApiError::BadRequest(m),
        ConfigError::Json(e) => ApiError::BadRequest(format!("JSON parse error: {}", e)),
    })?;
    state.config_repo.import_config(&config).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn export_config(State(state): State<Arc<AppState>>) -> Result<Json<Config>, ApiError> {
    Ok(Json(state.config_repo.export_config().await?))
}
