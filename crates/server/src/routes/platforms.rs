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

pub async fn list_platforms(
    State(state): State<Arc<AppState>>,
) -> Json<Vec<PlatformInfo>> {
    let platforms = state.platform_registry.list();
    Json(
        platforms
            .into_iter()
            .map(|p| PlatformInfo {
                platform: p.to_string(),
                enabled: true,
            })
            .collect(),
    )
}

#[derive(Deserialize)]
pub struct SetEnabledRequest {
    pub enabled: bool,
}

pub async fn set_platform_enabled(
    State(_state): State<Arc<AppState>>,
    Path(platform): Path<String>,
    Json(req): Json<SetEnabledRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let _ = (platform, req.enabled);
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
) -> Json<QuotaStatus> {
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
            return Json(state.platform_quota.status(&platform));
        }
    }
    Json(status)
}
