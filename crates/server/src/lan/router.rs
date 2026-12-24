//! The LAN application: the regular router with the LAN middleware chain
//! layered on top of every route and on the static fallback.
//!
//! The LAN app is `routes::create_router(state)` with the LAN chain applied
//! once via `Router::layer` (not `route_layer`), so that the chain covers
//! every route and the static fallback. The chain is applied after every
//! route is registered, so that nothing registered after it can bypass it.

use std::sync::Arc;

use axum::Router;

use crate::lan::middleware::{lan_chain, LanPipeline};
use crate::routes;
use crate::state::AppState;

/// Builds the LAN application: the regular router with the LAN middleware
/// chain layered on top.
///
/// The router is `routes::create_router(state)`, unchanged, with the LAN
/// chain applied once via `Router::layer`. The chain covers every route and
/// the static fallback, so an unauthenticated request never reaches the
/// frontend bundle.
pub fn create_lan_router(state: Arc<AppState>, pipeline: Arc<LanPipeline>) -> Router {
    routes::create_router(state).layer(lan_chain(pipeline))
}
