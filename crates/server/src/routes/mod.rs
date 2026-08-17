pub mod config;
pub mod roots;
pub mod groups;
pub mod items;
pub mod destinations;
pub mod sync;
pub mod filesystem;
pub mod settings;
pub mod error;

use axum::Router;
use axum::routing::{get, post, delete};
use std::sync::Arc;
use crate::state::AppState;

pub fn create_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/api/config", get(config::get_config))
        .route("/api/config/import", post(config::import_config))
        .route("/api/config/export", get(config::export_config))
        .route("/api/roots", get(roots::list_roots).post(roots::create_root))
        .route("/api/roots/:id", delete(roots::delete_root))
        .route("/api/groups", post(groups::create_group).delete(groups::delete_group))
        .route("/api/settings", get(settings::get_settings).put(settings::update_settings))
        .route("/api/fs/browse", get(filesystem::browse))
        .route("/api/fs/validate", post(filesystem::validate))
        .with_state(state)
}
