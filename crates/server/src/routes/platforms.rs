use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use repoharbor_core::platform::account::{
    create_account_provider, AccountClientConfig, AccountError, ACCOUNT_PLATFORMS,
};
use repoharbor_core::quota::QuotaStatus;
use repoharbor_core::utils::resolve_global_proxy;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// The keyring entry in which the settings routes keep the credentials of
/// the global proxy. Mirrors the constant in `platform_accounts.rs`.
const PROXY_CREDENTIAL_KEY: &str = "proxy_credential";

/// The category of a request that failed before the platform was reached.
const VALIDATION: &str = "validation";

/// How a platform this build does not know is spoken of, in a response as
/// in a log: as a platform nobody has an account implementation for. The
/// value that came in is never repeated — it may be a token that was pasted
/// into the wrong field. Mirrors the constant in `platform_accounts.rs`.
const UNKNOWN_PLATFORM: &str = "unknown";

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

/// The body of `POST /api/platforms/:platform/verify`. The `token` field is
/// optional: when it is present and non-empty, that token is verified
/// without being stored first; when it is absent or empty, the token
/// already stored for the platform is verified instead.
#[derive(Deserialize)]
pub struct VerifyTokenRequest {
    #[serde(default)]
    pub token: Option<String>,
}

/// The identity reported by a successful verification.
#[derive(Serialize)]
pub struct VerifyTokenResponse {
    pub valid: bool,
    pub login: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_url: Option<String>,
}

/// Verifies a platform token by asking the platform whom it authenticates
/// as. The token to verify is taken from the request body when it carries a
/// non-empty `token`; otherwise the token already stored for the platform is
/// used. The token is never stored by this route — a caller that wants the
/// token kept calls `PUT /api/platforms/:platform/token` after this route
/// answers, so an invalid token is never written to storage.
///
/// The platform is asked through the same account client the account routes
/// use, so the error codes and categories of a refusal are the same:
/// `account_invalid_token`, `account_insufficient_permissions`,
/// `account_rate_limited`, `account_upstream_unavailable`,
/// `account_timeout` and `account_unexpected_response`. A platform without
/// an account client answers `400 account_platform_unsupported`; a client
/// that could not be built (for example because the proxy address is
/// invalid) answers `502 account_upstream_unavailable`. This route
/// does not check list permissions: a platform token is used for mirroring
/// and release downloads, not for reading star or watch lists.
pub async fn verify_platform_token(
    State(state): State<Arc<AppState>>,
    Path(platform): Path<String>,
    body: Option<Json<VerifyTokenRequest>>,
) -> Result<Json<VerifyTokenResponse>, ApiError> {
    // Whatever `platform` turns out to be, only the name of a known platform
    // is ever spoken of; the unsupported-platform answer names this one
    // instead, in case the value is a token pasted into the wrong field.
    let shown = if is_known_platform(&state, &platform) {
        platform.as_str()
    } else {
        UNKNOWN_PLATFORM
    };

    // The token to verify: the one the request body carried, or the one
    // already stored for the platform. A request that carries neither is
    // asking to verify a token that was never set.
    let token = match body.and_then(|Json(req)| req.token) {
        Some(token) if !token.trim().is_empty() => token,
        _ => {
            let stored = state
                .platform_token_repo
                .get_token(&platform)
                .await
                .map_err(ApiError::Db)?;
            stored.ok_or_else(|| {
                ApiError::BadRequest(format!(
                    "No token is stored for platform '{shown}', and the request body carried none"
                ))
            })?
        }
    };

    // A platform this build has no account implementation for is
    // unsupported; a platform whose client could not be built (for example
    // because the proxy address is invalid) is an upstream failure.
    if !ACCOUNT_PLATFORMS.contains(&platform.as_str()) {
        tracing::warn!(
            platform = %shown,
            "platforms: no account client for the verify route"
        );
        return Err(ApiError::Coded {
            status: StatusCode::BAD_REQUEST,
            code: "account_platform_unsupported",
            category: VALIDATION,
            message: format!("Account support is not available for platform '{shown}'"),
        });
    }
    let provider =
        create_account_provider(&platform, &account_client_config(&state)).ok_or_else(|| {
            tracing::warn!(
                platform = %shown,
                "platforms: failed to build the account client for the verify route"
            );
            ApiError::Coded {
                status: StatusCode::BAD_GATEWAY,
                code: "account_upstream_unavailable",
                category: "network",
                message: "Could not build the platform client".to_string(),
            }
        })?;

    let identity = provider
        .get_authenticated_user(&token)
        .await
        .map_err(|error| account_failure("verify_platform_token", None, error))?;

    tracing::info!(
        platform = %platform,
        login = %identity.login,
        "platforms: verified platform token"
    );
    Ok(Json(VerifyTokenResponse {
        valid: true,
        login: identity.login,
        display_name: identity.display_name,
        avatar_url: identity.avatar_url,
        profile_url: identity.profile_url,
    }))
}

/// Whether `platform` is the name of a platform this build knows: one with
/// an account implementation, or one the platform registry serves. Mirrors
/// the helper in `platform_accounts.rs`.
fn is_known_platform(state: &AppState, platform: &str) -> bool {
    ACCOUNT_PLATFORMS.contains(&platform) || state.platform_registry.list().contains(&platform)
}

/// Connection settings of the platform clients: the API root a test fixture
/// may redirect, the global proxy with its credentials as of now, and the
/// default timeouts. Mirrors the helper in `platform_accounts.rs`.
fn account_client_config(state: &AppState) -> AccountClientConfig {
    let default_proxy = {
        let settings = state.settings.read().unwrap_or_else(|poisoned| {
            tracing::warn!("platforms: settings lock was poisoned, recovering");
            poisoned.into_inner()
        });
        settings.default_proxy.clone()
    };
    let credential = match default_proxy.as_deref() {
        Some(proxy) if proxy.contains("***@") => {
            match repoharbor_core::keyring::get_credential(PROXY_CREDENTIAL_KEY) {
                Ok(credential) => credential,
                Err(error) => {
                    tracing::warn!(
                        error = %error,
                        "platforms: failed to read the proxy credential, using the proxy without it"
                    );
                    None
                }
            }
        }
        _ => None,
    };
    AccountClientConfig {
        base_url: state.account_api_base_override.clone(),
        proxy: resolve_global_proxy(default_proxy.as_deref(), credential.as_deref()),
        ..AccountClientConfig::default()
    }
}

/// The API error of a failed platform request. The codes and categories
/// match those of the account routes exactly, so the frontend maps them
/// with the same `getAccountErrorMessageKey`. Mirrors the helper in
/// `platform_accounts.rs`.
fn account_failure(
    operation: &'static str,
    account_id: Option<&str>,
    error: AccountError,
) -> ApiError {
    let upstream_status = match &error {
        AccountError::UnexpectedStatus { status, .. } => Some(*status),
        _ => None,
    };
    let (status, code, category, message) = match error {
        AccountError::InvalidToken => (
            StatusCode::UNAUTHORIZED,
            "account_invalid_token",
            "auth",
            "The platform rejected the access token".to_string(),
        ),
        AccountError::InsufficientPermissions => (
            StatusCode::FORBIDDEN,
            "account_insufficient_permissions",
            "auth",
            "The access token is missing required permissions".to_string(),
        ),
        AccountError::RateLimited {
            retry_after_seconds,
        } => (
            StatusCode::TOO_MANY_REQUESTS,
            "account_rate_limited",
            "rate_limit",
            rate_limit_message(retry_after_seconds),
        ),
        AccountError::Upstream { .. } => (
            StatusCode::BAD_GATEWAY,
            "account_upstream_unavailable",
            "network",
            "Could not reach the platform".to_string(),
        ),
        AccountError::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            "account_timeout",
            "timeout",
            "The platform did not respond in time".to_string(),
        ),
        AccountError::UnexpectedStatus { status, .. } => (
            StatusCode::BAD_GATEWAY,
            "account_unexpected_response",
            "server",
            format!("Unexpected response from the platform (HTTP {status})"),
        ),
    };
    tracing::warn!(
        account_id = %account_id.unwrap_or("-"),
        operation = %operation,
        code = %code,
        upstream_status = ?upstream_status,
        "platforms: platform request failed"
    );
    ApiError::Coded {
        status,
        code,
        category,
        message,
    }
}

/// The rate-limit message in the wording the sync routes use, so that the
/// frontend reads the wait out of it the same way. Mirrors the helper in
/// `platform_accounts.rs`.
fn rate_limit_message(retry_after_seconds: Option<u64>) -> String {
    let Some(seconds) = retry_after_seconds else {
        return "API rate limit exceeded, reset time unknown".to_string();
    };
    let seconds = seconds.max(1);
    let now = chrono::Utc::now();
    let resets_at = i64::try_from(seconds)
        .ok()
        .and_then(chrono::TimeDelta::try_seconds)
        .and_then(|delta| now.checked_add_signed(delta))
        .unwrap_or(now);
    format!(
        "API rate limit exceeded, resets at {} (in {seconds} seconds)",
        resets_at.to_rfc3339()
    )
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
