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
use std::sync::Arc;
use crate::state::AppState;

pub fn create_router(state: Arc<AppState>) -> Router {
    let _ = state;
    Router::new()
}
