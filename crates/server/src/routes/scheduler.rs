use crate::state::AppState;
use axum::{extract::State, Json};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Serialize)]
pub struct DockSchedulerState {
    pub dock_id: String,
    pub dock_name: String,
    pub scheduler_enabled: bool,
}

#[derive(Serialize)]
pub struct SchedulerStatus {
    pub enabled: bool,
    pub check_interval_secs: u64,
    pub items_with_schedule: usize,
    pub docks: Vec<DockSchedulerState>,
}

pub async fn get_status(State(state): State<Arc<AppState>>) -> Json<SchedulerStatus> {
    let enabled = *state
        .scheduler_enabled
        .read()
        .unwrap_or_else(|e| e.into_inner());
    let db = &*state.sync_item_repo;
    let items = db.list_with_frequency().await.unwrap_or_else(|e| {
        tracing::warn!(error = %e, "scheduler: failed to list items with frequency");
        Vec::new()
    });
    let dock_db = &*state.dock_repo;
    let docks = dock_db.list().await.unwrap_or_else(|e| {
        tracing::warn!(error = %e, "scheduler: failed to list docks");
        Vec::new()
    });
    let dock_states: Vec<DockSchedulerState> = docks
        .iter()
        .map(|d| DockSchedulerState {
            dock_id: d.id.clone(),
            dock_name: d.name.clone(),
            scheduler_enabled: d.scheduler_enabled,
        })
        .collect();
    Json(SchedulerStatus {
        enabled,
        check_interval_secs: 60,
        items_with_schedule: items.len(),
        docks: dock_states,
    })
}

#[derive(Deserialize)]
pub struct ToggleRequest {
    pub enabled: bool,
}

#[derive(Serialize)]
pub struct ToggleResponse {
    pub enabled: bool,
}

pub async fn toggle(
    State(state): State<Arc<AppState>>,
    Json(req): Json<ToggleRequest>,
) -> Json<ToggleResponse> {
    *state
        .scheduler_enabled
        .write()
        .unwrap_or_else(|e| e.into_inner()) = req.enabled;
    let db = &*state.settings_repo;
    let _ = db
        .set(
            "scheduler_enabled",
            if req.enabled { "true" } else { "false" },
        )
        .await;
    Json(ToggleResponse {
        enabled: req.enabled,
    })
}
