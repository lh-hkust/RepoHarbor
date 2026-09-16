use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    Json,
};
use repoharbor_core::error::DbError;
use repoharbor_core::models::RootDirectory;
use repoharbor_core::repository::ConfigRepository;
use serde::Deserialize;
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateRootBody {
    pub path: String,
}

pub async fn create_root(
    State(state): State<Arc<AppState>>,
    Json(body): Json<CreateRootBody>,
) -> Result<Json<RootDirectory>, ApiError> {
    if !std::path::Path::new(&body.path).is_dir() {
        return Err(ApiError::BadRequest(
            "Path does not exist or is not a directory".into(),
        ));
    }
    let canonical = std::fs::canonicalize(&body.path)
        .map_err(|e| ApiError::BadRequest(format!("Invalid path: {}", e)))?;
    let clean_path = {
        let s = canonical.to_string_lossy().to_string();
        #[cfg(windows)]
        {
            s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
        }
        #[cfg(not(windows))]
        {
            s
        }
    };
    let db: &dyn ConfigRepository = &*state.config_repo;
    match db.create_root_directory(&clean_path).await {
        Ok(root) => Ok(Json(root)),
        Err(DbError::SeaOrm(ref e))
            if e.to_string().to_lowercase().contains("unique constraint") =>
        {
            Err(ApiError::Conflict(format!(
                "Root path already exists: {}",
                clean_path
            )))
        }
        Err(e) => Err(e.into()),
    }
}

pub async fn delete_root(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn ConfigRepository = &*state.config_repo;
    db.delete_root_directory(&id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn list_roots(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<RootDirectory>>, ApiError> {
    let db: &dyn ConfigRepository = &*state.config_repo;
    Ok(Json(db.list_root_directories().await?))
}
