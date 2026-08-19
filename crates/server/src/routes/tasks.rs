use axum::{extract::{Query, State}, Json};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::SyncTaskRepository;

#[derive(Deserialize)]
pub struct ListTasksQuery {
    pub item_id: String,
    pub limit: Option<i64>,
}

pub async fn list_tasks(State(state): State<Arc<AppState>>, Query(q): Query<ListTasksQuery>) -> Result<Json<Vec<SyncTask>>, ApiError> {
    let db: &dyn SyncTaskRepository = &*state.db;
    let limit = q.limit.unwrap_or(20);
    Ok(Json(db.list_by_item(&q.item_id, limit).await?))
}
