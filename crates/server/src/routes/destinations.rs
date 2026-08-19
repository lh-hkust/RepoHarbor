use axum::{extract::{Path, State}, Json};
use std::sync::Arc;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::DestinationRepository;

pub async fn create_destination(State(state): State<Arc<AppState>>, Path(item_id): Path<String>, Json(dest): Json<NewDestination>) -> Result<Json<Destination>, ApiError> {
    let db: &dyn DestinationRepository = &*state.db;
    Ok(Json(db.create(&item_id, dest).await?))
}

pub async fn update_destination(State(state): State<Arc<AppState>>, Path((_item_id, dest_id)): Path<(String, String)>, Json(patch): Json<DestinationPatch>) -> Result<Json<Destination>, ApiError> {
    let db: &dyn DestinationRepository = &*state.db;
    Ok(Json(db.update(&dest_id, patch).await?))
}

pub async fn delete_destination(State(state): State<Arc<AppState>>, Path((_item_id, dest_id)): Path<(String, String)>) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn DestinationRepository = &*state.db;
    db.delete(&dest_id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn list_destinations(State(state): State<Arc<AppState>>, Path(item_id): Path<String>) -> Result<Json<Vec<Destination>>, ApiError> {
    let db: &dyn DestinationRepository = &*state.db;
    Ok(Json(db.list_by_item(&item_id).await?))
}
