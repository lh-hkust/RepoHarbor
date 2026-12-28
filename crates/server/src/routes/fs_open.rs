use crate::middleware::require_localhost::LanAuthenticated;
use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{extract::State, http::request::Parts, http::HeaderMap, http::HeaderValue, Json};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct OpenRequest {
    pub path: String,
}

#[derive(Serialize)]
pub struct OpenResponse {
    pub success: bool,
}

pub async fn open_folder(
    State(state): State<Arc<AppState>>,
    parts: Parts,
    headers: HeaderMap,
    Json(req): Json<OpenRequest>,
) -> Result<Json<OpenResponse>, ApiError> {
    let origin = headers
        .get("origin")
        .ok_or_else(|| ApiError::Forbidden("Missing origin header".into()))?;
    let origin_str = origin
        .to_str()
        .map_err(|_| ApiError::Forbidden("Invalid origin header".into()))?;
    if parts.extensions.get::<LanAuthenticated>().is_none() {
        // Without the LAN marker the rule is the baseline one, unchanged:
        // only a loopback origin may open a folder on this machine.
        let host = origin_str
            .strip_prefix("http://")
            .or_else(|| origin_str.strip_prefix("https://"))
            .unwrap_or(origin_str)
            .split(':')
            .next()
            .unwrap_or("");
        if host != "localhost" && host != "127.0.0.1" {
            return Err(ApiError::Forbidden("Invalid origin".into()));
        }
    } else {
        // The marker alone is not a pass. A LAN session is held to the
        // equivalent of the loopback rule: its request must come from the
        // very `https` origin it was addressed to.
        require_lan_origin(origin_str, headers.get("host"))?;
    }

    if req.path.is_empty() {
        return Err(ApiError::BadRequest("Path cannot be empty".into()));
    }

    let path = std::path::Path::new(&req.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }

    if req.path.contains("..") {
        return Err(ApiError::BadRequest("Path must not contain '..'".into()));
    }

    let sync_items = state
        .sync_item_repo
        .list_all()
        .await
        .map_err(|e| ApiError::Internal(e.to_string()))?;

    let docks = state
        .dock_repo
        .list()
        .await
        .map_err(|e| ApiError::Internal(e.to_string()))?;

    let mut allowed = false;
    for item in &sync_items {
        if let Some(ref local_path) = item.local_path_override {
            if path.starts_with(std::path::Path::new(local_path)) {
                allowed = true;
                break;
            }
        }
    }
    if !allowed {
        for dock in &docks {
            if path.starts_with(std::path::Path::new(&dock.root_path)) {
                allowed = true;
                break;
            }
        }
    }
    if !allowed {
        return Err(ApiError::Forbidden(
            "Path is not within any known sync item or dock location".into(),
        ));
    }

    if !path.exists() {
        return Err(ApiError::NotFound(format!("Path not found: {}", req.path)));
    }

    let path_str = req.path.clone();
    let result = tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            repoharbor_core::process::hidden_command("explorer")
                .arg(format!("/select,\"{}\"", path_str))
                .spawn()
        }
        #[cfg(target_os = "macos")]
        {
            repoharbor_core::process::hidden_command("open")
                .arg("-R")
                .arg(&path_str)
                .spawn()
        }
        #[cfg(target_os = "linux")]
        {
            let parent = std::path::Path::new(&path_str)
                .parent()
                .unwrap_or(std::path::Path::new("/"));
            repoharbor_core::process::hidden_command("xdg-open")
                .arg(parent)
                .spawn()
        }
    })
    .await;

    match result {
        Ok(Ok(_)) => Ok(Json(OpenResponse { success: true })),
        Ok(Err(e)) => Err(ApiError::Internal(format!("Failed to open folder: {}", e))),
        Err(e) => Err(ApiError::Internal(format!("Task join error: {}", e))),
    }
}

/// Accepts `origin` only when it names the `https` origin the request itself
/// was addressed to, that is when its authority equals the `Host` header.
/// Hosts compare case-insensitively, an IPv6 literal keeps its brackets and
/// the port must match; nothing else about either value is normalized.
fn require_lan_origin(origin: &str, host: Option<&HeaderValue>) -> Result<(), ApiError> {
    let authority = origin
        .strip_prefix("https://")
        .filter(|authority| !authority.is_empty())
        .ok_or_else(|| ApiError::Forbidden("Invalid origin".into()))?;
    let host = host
        .and_then(|host| host.to_str().ok())
        .ok_or_else(|| ApiError::Forbidden("Missing host header".into()))?;
    if !authority.eq_ignore_ascii_case(host) {
        return Err(ApiError::Forbidden("Invalid origin".into()));
    }
    Ok(())
}
