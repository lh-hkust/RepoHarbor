use axum::{extract::State, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use repoharbor_core::repository::{SyncItemRepository, SettingsRepository, DockRepository};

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
    let enabled = *state.scheduler_enabled.read().unwrap();
    let db: &dyn SyncItemRepository = &*state.db;
    let items = db.list_with_frequency().await.unwrap_or_default();
    let dock_db: &dyn DockRepository = &*state.db;
    let docks = dock_db.list().await.unwrap_or_default();
    let dock_states: Vec<DockSchedulerState> = docks.iter()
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
pub struct ToggleRequest { pub enabled: bool }

#[derive(Serialize)]
pub struct ToggleResponse { pub enabled: bool }

pub async fn toggle(State(state): State<Arc<AppState>>, Json(req): Json<ToggleRequest>) -> Json<ToggleResponse> {
    *state.scheduler_enabled.write().unwrap() = req.enabled;
    let db: &dyn SettingsRepository = &*state.db;
    let _ = db.set("scheduler_enabled", if req.enabled { "true" } else { "false" }).await;
    Json(ToggleResponse { enabled: req.enabled })
}