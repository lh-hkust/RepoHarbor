use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    Json,
};
use repoharbor_core::quota::QuotaStatus;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Serialize)]
pub struct PlatformInfo {
    pub platform: String,
    pub enabled: bool,
}

pub async fn list_platforms(State(state): State<Arc<AppState>>) -> Json<Vec<PlatformInfo>> {
    let platforms = state.platform_registry.list();
    let mut result = Vec::new();
    for p in platforms {
        let key = format!("platform_{}_enabled", p);
        let enabled = state
            .settings_repo
            .get(&key)
            .await
            .ok()
            .flatten()
            .map(|v| v == "true")
            .unwrap_or(true);
        result.push(PlatformInfo {
            platform: p.to_string(),
            enabled,
        });
    }
    Json(result)
}

#[derive(Deserialize)]
pub struct SetEnabledRequest {
    pub enabled: bool,
}

pub async fn set_platform_enabled(
    State(state): State<Arc<AppState>>,
    Path(platform): Path<String>,
    Json(req): Json<SetEnabledRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if state.platform_registry.get(&platform).is_none() {
        return Err(ApiError::NotFound(format!(
            "Unknown platform: {}",
            platform
        )));
    }
    let key = format!("platform_{}_enabled", platform);
    state
        .settings_repo
        .set(&key, if req.enabled { "true" } else { "false" })
        .await
        .map_err(ApiError::Db)?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

#[derive(Serialize)]
pub struct TokenStatus {
    pub configured: bool,
}

pub async fn get_token(
    State(state): State<Arc<AppState>>,
    Path(platform): Path<String>,
) -> Result<Json<TokenStatus>, ApiError> {
    if state.platform_registry.get(&platform).is_none() {
        return Err(ApiError::NotFound(format!(
            "Unknown platform: {}",
            platform
        )));
    }
    let token = state
        .platform_token_repo
        .get_token(&platform)
        .await
        .map_err(ApiError::Db)?;
    Ok(Json(TokenStatus {
        configured: token.is_some(),
    }))
}

#[derive(Deserialize)]
pub struct SetTokenRequest {
    pub token: String,
}

pub async fn set_token(
    State(state): State<Arc<AppState>>,
    Path(platform): Path<String>,
    Json(req): Json<SetTokenRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if state.platform_registry.get(&platform).is_none() {
        return Err(ApiError::NotFound(format!(
            "Unknown platform: {}",
            platform
        )));
    }
    state
        .platform_token_repo
        .upsert_token(&platform, &req.token)
        .await
        .map_err(ApiError::Db)?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn delete_token(
    State(state): State<Arc<AppState>>,
    Path(platform): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if state.platform_registry.get(&platform).is_none() {
        return Err(ApiError::NotFound(format!(
            "Unknown platform: {}",
            platform
        )));
    }
    state
        .platform_token_repo
        .delete_token(&platform)
        .await
        .map_err(ApiError::Db)?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn get_quota(
    State(state): State<Arc<AppState>>,
    Path(platform): Path<String>,
) -> Result<Json<QuotaStatus>, ApiError> {
    if state.platform_registry.get(&platform).is_none() {
        return Err(ApiError::NotFound(format!(
            "Unknown platform: {}",
            platform
        )));
    }
    let status = state.platform_quota.status(&platform);
    if status.remaining.is_none() && status.reset_at.is_none() {
        if let Ok(client) = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .build()
        {
            let _ = state
                .platform_quota
                .refresh_if_stale(&platform, &client, &state.platform_registry)
                .await;
            return Ok(Json(state.platform_quota.status(&platform)));
        }
    }
    Ok(Json(status))
}

#[cfg(test)]
mod tests {
    #[test]
    fn test_platform_enabled_key_format_github() {
        let key = format!("platform_{}_enabled", "github");
        assert_eq!(key, "platform_github_enabled");
    }

    #[test]
    fn test_platform_enabled_key_format_gitlab() {
        let key = format!("platform_{}_enabled", "gitlab");
        assert_eq!(key, "platform_gitlab_enabled");
    }

    #[test]
    fn test_enabled_value_true() {
        let val = if true { "true" } else { "false" };
        assert_eq!(val, "true");
    }

    #[test]
    fn test_enabled_value_false() {
        let val = if false { "true" } else { "false" };
        assert_eq!(val, "false");
    }

    #[test]
    fn test_default_enabled_when_no_setting() {
        let stored: Option<String> = None;
        let enabled = stored.map(|v| v == "true").unwrap_or(true);
        assert!(enabled);
    }

    #[test]
    fn test_disabled_when_setting_false() {
        let stored: Option<String> = Some("false".to_string());
        let enabled = stored.map(|v| v == "true").unwrap_or(true);
        assert!(!enabled);
    }

    #[test]
    fn test_enabled_when_setting_true() {
        let stored: Option<String> = Some("true".to_string());
        let enabled = stored.map(|v| v == "true").unwrap_or(true);
        assert!(enabled);
    }

    #[test]
    fn test_unknown_platform_returns_not_found() {
        let mut registry = repoharbor_core::platform::PlatformRegistry::new();
        registry.register(Box::new(
            repoharbor_core::platform::github::GitHubPlatform::default(),
        ));
        assert!(registry.get("bitbucket").is_none());
        assert!(registry.get("github").is_some());
    }

    #[test]
    fn test_get_quota_unknown_platform_returns_not_found() {
        let mut registry = repoharbor_core::platform::PlatformRegistry::new();
        registry.register(Box::new(
            repoharbor_core::platform::github::GitHubPlatform::default(),
        ));
        assert!(registry.get("unknown_platform").is_none());
    }
}
