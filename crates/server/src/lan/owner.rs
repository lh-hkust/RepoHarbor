//! The owner endpoints of LAN access on the local control plane
//! (`/api/lan/*`).
//!
//! Owned by task T2.4 (W4). This file is a placeholder that reserves the
//! module and fixes the signature of [`router`]; task T2.4 replaces the
//! content wholesale without changing that signature.
//!
//! The router takes no state: its handlers get the LAN context from
//! [`lan::context::get`](crate::lan::context::get) at request time. The
//! router never sets a fallback and registers nothing outside `/api/lan`.

/// Builds the router of the owner endpoints.
///
/// Returns an empty router until task T2.4 implements the endpoints. Merged
/// into the local application, an empty router changes nothing there.
pub fn router() -> axum::Router {
    axum::Router::new()
}
