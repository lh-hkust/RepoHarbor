use crate::event_broadcaster::SystemEvent;
use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{extract::State, Json};
use repoharbor_core::keyring;
use repoharbor_core::models::Settings;
use repoharbor_core::utils::redact_credentials;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

fn deserialize_nullable_string<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::deserialize(deserializer)?))
}

#[derive(Serialize)]
pub struct SettingsResponse {
    pub default_proxy: Option<String>,
    pub cache_ttl_days: u32,
    pub db_path: Option<String>,
    pub pause_timeout_hours: u32,
    pub git_path: Option<String>,
    pub theme: Option<String>,
    pub llm_api_key: String,
    pub llm_model: Option<String>,
    pub llm_endpoint: Option<String>,
    pub llm_api_format: Option<String>,
    pub language: Option<String>,
    pub font_size: Option<String>,
    pub log_retention_days: u32,
    pub log_retention_count: u32,
    pub log_auto_cleanup_interval: u32,
    pub wizard_completed: Option<String>,
    pub scheduled_checksum_action: Option<String>,
    pub listen_port: Option<u16>,
    pub auto_start: bool,
    pub api_quota_threshold: u32,
    pub disk_space_threshold_gb: u64,
    pub default_landing_page: Option<String>,
    pub custom_primary_color: Option<String>,
    pub custom_secondary_color: Option<String>,
    pub custom_background_color: Option<String>,
    pub max_concurrent_syncs: Option<i64>,
    pub sync_timeout_minutes: Option<i64>,
    pub max_retry_attempts: Option<i64>,
    pub notif_sync_events: Option<bool>,
    pub notif_disk_warnings: Option<bool>,
    pub notif_auth_events: Option<bool>,
    pub notif_email_digest: Option<bool>,
    pub scheduler_interval_secs: Option<u32>,
    pub log_level: Option<String>,
    pub log_file_path: Option<String>,
    pub log_rotation_size_mb: Option<u32>,
    pub log_rotation_count: Option<u32>,
    pub webhook_configured: bool,
    pub webhook_payload_template: Option<String>,
}

pub async fn get_settings(
    State(state): State<Arc<AppState>>,
) -> Result<Json<SettingsResponse>, ApiError> {
    let all = state.settings_repo.get_all().await?;
    let s = Settings::from_map(&all).unwrap_or_else(|e| {
        tracing::warn!("Failed to parse settings from map: {:?}", e);
        Settings::default()
    });
    Ok(Json(SettingsResponse {
        default_proxy: s.default_proxy.map(|p| redact_credentials(&p)),
        cache_ttl_days: s.cache_ttl_days,
        db_path: s.db_path,
        pause_timeout_hours: s.pause_timeout_hours,
        git_path: s.git_path,
        theme: s.theme,
        llm_api_key: String::new(),
        llm_model: s.llm_model,
        llm_endpoint: s.llm_endpoint,
        llm_api_format: s.llm_api_format,
        language: s.language,
        font_size: s.font_size,
        log_retention_days: s.log_retention_days,
        log_retention_count: s.log_retention_count,
        log_auto_cleanup_interval: s.log_auto_cleanup_interval,
        wizard_completed: s.wizard_completed,
        scheduled_checksum_action: s.scheduled_checksum_action,
        listen_port: s.listen_port,
        auto_start: crate::autostart::is_autostart_enabled(),
        api_quota_threshold: s.api_quota_threshold,
        disk_space_threshold_gb: s.disk_space_threshold_gb,
        default_landing_page: s.default_landing_page,
        custom_primary_color: s.custom_primary_color,
        custom_secondary_color: s.custom_secondary_color,
        custom_background_color: s.custom_background_color,
        max_concurrent_syncs: s.max_concurrent_syncs,
        sync_timeout_minutes: s.sync_timeout_minutes,
        max_retry_attempts: s.max_retry_attempts,
        notif_sync_events: s.notif_sync_events,
        notif_disk_warnings: s.notif_disk_warnings,
        notif_auth_events: s.notif_auth_events,
        notif_email_digest: s.notif_email_digest,
        scheduler_interval_secs: s.scheduler_interval_secs,
        log_level: s.log_level,
        log_file_path: s.log_file_path,
        log_rotation_size_mb: s.log_rotation_size_mb,
        log_rotation_count: s.log_rotation_count,
        webhook_configured: s.webhook_url.is_some(),
        webhook_payload_template: s.webhook_payload_template,
    }))
}

#[derive(Deserialize)]
pub struct UpdateSettingsBody {
    pub cache_ttl_days: Option<u32>,
    pub pause_timeout_hours: Option<u32>,
    pub theme: Option<String>,
    pub default_proxy: Option<String>,
    pub git_path: Option<String>,
    #[serde(default, deserialize_with = "deserialize_nullable_string")]
    pub db_path: Option<Option<String>>,
    pub llm_api_key: Option<String>,
    pub llm_model: Option<String>,
    pub llm_endpoint: Option<String>,
    pub llm_api_format: Option<String>,
    pub language: Option<String>,
    pub font_size: Option<String>,
    pub log_retention_days: Option<u32>,
    pub log_retention_count: Option<u32>,
    pub log_auto_cleanup_interval: Option<u32>,
    pub wizard_completed: Option<String>,
    pub scheduled_checksum_action: Option<String>,
    pub listen_port: Option<u16>,
    pub auto_start: Option<bool>,
    pub api_quota_threshold: Option<u32>,
    pub disk_space_threshold_gb: Option<u64>,
    pub default_landing_page: Option<String>,
    pub custom_primary_color: Option<String>,
    pub custom_secondary_color: Option<String>,
    pub custom_background_color: Option<String>,
    pub max_concurrent_syncs: Option<i64>,
    pub sync_timeout_minutes: Option<i64>,
    pub max_retry_attempts: Option<i64>,
    pub notif_sync_events: Option<bool>,
    pub notif_disk_warnings: Option<bool>,
    pub notif_auth_events: Option<bool>,
    pub notif_email_digest: Option<bool>,
    pub scheduler_interval_secs: Option<u32>,
    pub log_level: Option<String>,
    #[serde(default, deserialize_with = "deserialize_nullable_string")]
    pub log_file_path: Option<Option<String>>,
    pub log_rotation_size_mb: Option<u32>,
    pub log_rotation_count: Option<u32>,
    #[serde(default, deserialize_with = "deserialize_nullable_string")]
    pub webhook_url: Option<Option<String>>,
    pub webhook_payload_template: Option<String>,
}

pub async fn update_settings(
    State(state): State<Arc<AppState>>,
    Json(body): Json<UpdateSettingsBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if let Some(v) = body.scheduler_interval_secs {
        if !(1..=86400).contains(&v) {
            return Err(ApiError::BadRequest(
                "scheduler_interval_secs must be between 1 and 86400".to_string(),
            ));
        }
    }
    if let Some(v) = body.cache_ttl_days {
        if v > 365 {
            return Err(ApiError::BadRequest(
                "cache_ttl_days must be between 0 and 365".to_string(),
            ));
        }
    }
    if let Some(v) = body.max_concurrent_syncs {
        if !(1..=100).contains(&v) {
            return Err(ApiError::BadRequest(
                "max_concurrent_syncs must be between 1 and 100".to_string(),
            ));
        }
    }
    if let Some(v) = body.disk_space_threshold_gb {
        if v > 10000 {
            return Err(ApiError::BadRequest(
                "disk_space_threshold_gb must be between 0 and 10000".to_string(),
            ));
        }
    }
    if let Some(v) = body.pause_timeout_hours {
        if v > 720 {
            return Err(ApiError::BadRequest(
                "pause_timeout_hours must be between 0 and 720".to_string(),
            ));
        }
    }
    if let Some(v) = body.sync_timeout_minutes {
        if !(1..=1440).contains(&v) {
            return Err(ApiError::BadRequest(
                "sync_timeout_minutes must be between 1 and 1440".to_string(),
            ));
        }
    }
    if let Some(v) = body.max_retry_attempts {
        if !(0..=100).contains(&v) {
            return Err(ApiError::BadRequest(
                "max_retry_attempts must be between 0 and 100".to_string(),
            ));
        }
    }
    if let Some(v) = body.log_auto_cleanup_interval {
        if v != 0 && v < 60 {
            return Err(ApiError::BadRequest(
                "log_auto_cleanup_interval must be 0 (disabled) or at least 60 seconds".to_string(),
            ));
        }
    }
    if let Some(v) = body.log_rotation_size_mb {
        if !(1..=1024).contains(&v) {
            return Err(ApiError::BadRequest(
                "log_rotation_size_mb must be between 1 and 1024".to_string(),
            ));
        }
    }
    if let Some(v) = body.log_rotation_count {
        if !(1..=100).contains(&v) {
            return Err(ApiError::BadRequest(
                "log_rotation_count must be between 1 and 100".to_string(),
            ));
        }
    }
    if let Some(ref v) = body.log_level {
        let valid_levels = ["trace", "debug", "info", "warn", "error"];
        if !valid_levels.contains(&v.as_str()) {
            return Err(ApiError::BadRequest(
                "log_level must be one of: trace, debug, info, warn, error".to_string(),
            ));
        }
    }
    if let Some(ref v) = body.default_landing_page {
        let valid_pages = ["dashboard", "repositories", "tasks", "settings"];
        if !valid_pages.contains(&v.as_str()) {
            return Err(ApiError::BadRequest(
                "Invalid default_landing_page value".into(),
            ));
        }
    }
    if let Some(port) = body.listen_port {
        let current = state
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .listen_port;
        if current != Some(port) && std::net::TcpListener::bind(("127.0.0.1", port)).is_err() {
            return Err(ApiError::BadRequest(format!(
                "Port {} is already in use",
                port
            )));
        }
    }
    if let Some(ref git_path) = body.git_path {
        let path = std::path::Path::new(git_path);
        if !path.exists() {
            return Err(ApiError::BadRequest("git_path does not exist".to_string()));
        }
    }
    if let Some(v) = body.cache_ttl_days {
        state
            .settings_repo
            .set("cache_ttl_days", &v.to_string())
            .await?;
    }
    if let Some(v) = body.pause_timeout_hours {
        state
            .settings_repo
            .set("pause_timeout_hours", &v.to_string())
            .await?;
    }
    if let Some(v) = body.theme {
        state.settings_repo.set("theme", &v).await?;
    }
    if let Some(v) = body.default_proxy {
        if !v.is_empty() && !v.contains("***@") {
            if let Some(credential) = extract_proxy_credential(&v) {
                if let Err(e) = keyring::store_credential("proxy_credential", &credential) {
                    tracing::warn!(
                        "Failed to store proxy credential in keyring: {}, falling back to database",
                        e
                    );
                }
                let sanitized = redact_credentials(&v);
                state.settings_repo.set("default_proxy", &sanitized).await?;
            } else {
                let _ = keyring::delete_credential("proxy_credential");
                state.settings_repo.set("default_proxy", &v).await?;
            }
        }
    }
    if let Some(ref git_path) = body.git_path {
        state.settings_repo.set("git_path", git_path).await?;
    }
    match body.db_path {
        Some(Some(v)) => {
            state.settings_repo.set("db_path", &v).await?;
        }
        Some(None) => {
            state.settings_repo.delete("db_path").await?;
        }
        None => {}
    }
    if let Some(v) = body.llm_api_key {
        if !v.is_empty() {
            if let Err(e) = keyring::store_credential("llm_api_key", &v) {
                tracing::warn!(
                    "Failed to store llm_api_key in keyring: {}, falling back to database",
                    e
                );
                state.settings_repo.set("llm_api_key", &v).await?;
            }
        }
    }
    if let Some(v) = body.llm_model {
        state.settings_repo.set("llm_model", &v).await?;
    }
    if let Some(v) = body.llm_endpoint {
        state.settings_repo.set("llm_endpoint", &v).await?;
    }
    if let Some(v) = body.llm_api_format {
        state.settings_repo.set("llm_api_format", &v).await?;
    }
    if let Some(v) = body.language {
        state.settings_repo.set("language", &v).await?;
    }
    if let Some(v) = body.font_size {
        state.settings_repo.set("font_size", &v).await?;
    }
    if let Some(v) = body.log_retention_days {
        state
            .settings_repo
            .set("log_retention_days", &v.to_string())
            .await?;
    }
    if let Some(v) = body.log_retention_count {
        state
            .settings_repo
            .set("log_retention_count", &v.to_string())
            .await?;
    }
    if let Some(v) = body.log_auto_cleanup_interval {
        state
            .settings_repo
            .set("log_auto_cleanup_interval", &v.to_string())
            .await?;
    }
    if let Some(v) = body.wizard_completed {
        state.settings_repo.set("wizard_completed", &v).await?;
    }
    if let Some(v) = body.scheduled_checksum_action {
        state
            .settings_repo
            .set("scheduled_checksum_action", &v)
            .await?;
    }
    if let Some(v) = body.listen_port {
        state
            .settings_repo
            .set("listen_port", &v.to_string())
            .await?;
    }
    if let Some(v) = body.auto_start {
        state
            .settings_repo
            .set("auto_start", &v.to_string())
            .await?;
        if v {
            let exe = std::env::current_exe()
                .map_err(|e| ApiError::Internal(format!("Cannot determine exe path: {}", e)))?;
            crate::autostart::enable_autostart(&exe.to_string_lossy())
                .map_err(|e| ApiError::Internal(format!("Failed to enable autostart: {}", e)))?;
        } else {
            crate::autostart::disable_autostart()
                .map_err(|e| ApiError::Internal(format!("Failed to disable autostart: {}", e)))?;
        }
    }
    if let Some(v) = body.api_quota_threshold {
        state
            .settings_repo
            .set("api_quota_threshold", &v.to_string())
            .await?;
    }
    if let Some(v) = body.disk_space_threshold_gb {
        state
            .settings_repo
            .set("disk_space_threshold_gb", &v.to_string())
            .await?;
    }
    if let Some(v) = body.default_landing_page {
        state.settings_repo.set("default_landing_page", &v).await?;
    }
    if let Some(v) = body.custom_primary_color {
        state.settings_repo.set("custom_primary_color", &v).await?;
    }
    if let Some(v) = body.custom_secondary_color {
        state
            .settings_repo
            .set("custom_secondary_color", &v)
            .await?;
    }
    if let Some(v) = body.custom_background_color {
        state
            .settings_repo
            .set("custom_background_color", &v)
            .await?;
    }
    if let Some(v) = body.max_concurrent_syncs {
        state
            .settings_repo
            .set("max_concurrent_syncs", &v.to_string())
            .await?;
    }
    if let Some(v) = body.sync_timeout_minutes {
        state
            .settings_repo
            .set("sync_timeout_minutes", &v.to_string())
            .await?;
    }
    if let Some(v) = body.max_retry_attempts {
        state
            .settings_repo
            .set("max_retry_attempts", &v.to_string())
            .await?;
    }
    if let Some(v) = body.notif_sync_events {
        state
            .settings_repo
            .set("notif_sync_events", &v.to_string())
            .await?;
    }
    if let Some(v) = body.notif_disk_warnings {
        state
            .settings_repo
            .set("notif_disk_warnings", &v.to_string())
            .await?;
    }
    if let Some(v) = body.notif_auth_events {
        state
            .settings_repo
            .set("notif_auth_events", &v.to_string())
            .await?;
    }
    if let Some(v) = body.notif_email_digest {
        state
            .settings_repo
            .set("notif_email_digest", &v.to_string())
            .await?;
    }
    if let Some(v) = body.scheduler_interval_secs {
        state
            .settings_repo
            .set("scheduler_interval_secs", &v.to_string())
            .await?;
    }
    if let Some(ref v) = body.log_level {
        state.settings_repo.set("log_level", v).await?;
    }
    match body.log_file_path {
        Some(Some(v)) => {
            state.settings_repo.set("log_file_path", &v).await?;
        }
        Some(None) => {
            state.settings_repo.delete("log_file_path").await?;
        }
        None => {}
    }
    if let Some(v) = body.log_rotation_size_mb {
        state
            .settings_repo
            .set("log_rotation_size_mb", &v.to_string())
            .await?;
    }
    if let Some(v) = body.log_rotation_count {
        state
            .settings_repo
            .set("log_rotation_count", &v.to_string())
            .await?;
    }
    match body.webhook_url {
        Some(Some(v)) => {
            crate::webhook::validate_webhook_url(&v)
                .map_err(|e| ApiError::BadRequest(format!("Invalid webhook URL: {}", e)))?;
            if let Err(e) = keyring::store_credential("webhook_url", &v) {
                tracing::warn!(
                    "Failed to store webhook_url in keyring: {}, falling back to database",
                    e
                );
                state.settings_repo.set("webhook_url", &v).await?;
            } else {
                state.settings_repo.set("webhook_url", &v).await?;
            }
        }
        Some(None) => {
            let _ = keyring::delete_credential("webhook_url");
            state.settings_repo.delete("webhook_url").await?;
        }
        None => {}
    }
    if let Some(v) = body.webhook_payload_template {
        state
            .settings_repo
            .set("webhook_payload_template", &v)
            .await?;
    }
    let all = state.settings_repo.get_all().await?;
    {
        let mut settings = state.settings.write().unwrap_or_else(|e| e.into_inner());
        *settings = Settings::from_map(&all).unwrap_or_else(|e| {
            tracing::warn!("Failed to parse settings from map: {:?}", e);
            Settings::default()
        });
    }
    if let Some(ref level) = body.log_level {
        let new_filter = tracing_subscriber::EnvFilter::try_new(format!(
            "repoharbor_server=debug,tower_http=debug,{}",
            level
        ))
        .unwrap_or_else(|_| {
            tracing::warn!("Invalid log_level '{}', falling back to info", level);
            tracing_subscriber::EnvFilter::new("repoharbor_server=debug,tower_http=debug,info")
        });
        if let Some(ref handle) = state.log_filter_handle {
            handle.reload(new_filter).map_err(|e| {
                tracing::error!("Failed to reload log filter: {}", e);
                ApiError::Internal(format!("Failed to reload log level: {}", e))
            })?;
        }
        state.event_broadcaster.broadcast(SystemEvent {
            event_type: "settings_changed".to_string(),
            data: serde_json::json!({
                "field": "log_level",
                "new_value": level,
            }),
            timestamp: chrono::Utc::now().to_rfc3339(),
        });
    }
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn restart_server(
    State(state): State<Arc<AppState>>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let exe = std::env::current_exe()
        .map_err(|e| ApiError::Internal(format!("Cannot determine exe path: {}", e)))?;
    std::process::Command::new(exe)
        .spawn()
        .map_err(|e| ApiError::Internal(format!("Failed to spawn new process: {}", e)))?;
    state
        .shutdown_flag
        .store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(Json(serde_json::json!({"status": "restarting"})))
}

fn extract_proxy_credential(proxy_url: &str) -> Option<String> {
    let after_scheme = proxy_url.split("://").nth(1)?;
    let at_pos = after_scheme.find('@')?;
    let credentials = &after_scheme[..at_pos];
    if credentials.is_empty() {
        return None;
    }
    Some(credentials.to_string())
}

pub async fn factory_reset(
    State(state): State<Arc<AppState>>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let running = state.task_manager.running_count().await;
    if running > 0 {
        return Err(ApiError::Conflict(format!(
            "Cannot reset while {} tasks are running",
            running
        )));
    }

    let timestamp = chrono::Utc::now().format("%Y%m%dT%H%M%S").to_string();
    let backup_name = format!("factory-reset-backup-{}.json", timestamp);
    let backup_path = state.data_dir.join(&backup_name);
    let config = state.config_repo.export_config().await?;
    let backup_json = serde_json::to_string_pretty(&config)
        .map_err(|e| ApiError::Internal(format!("Failed to serialize backup: {}", e)))?;
    std::fs::write(&backup_path, backup_json)
        .map_err(|e| ApiError::Internal(format!("Failed to write backup: {}", e)))?;

    state.settings_repo.factory_reset().await?;

    if state.cache_dir.exists() {
        std::fs::remove_dir_all(&state.cache_dir).ok();
        std::fs::create_dir_all(&state.cache_dir).ok();
    }

    let exe = std::env::current_exe()
        .map_err(|e| ApiError::Internal(format!("Cannot determine exe path: {}", e)))?;
    std::process::Command::new(exe)
        .spawn()
        .map_err(|e| ApiError::Internal(format!("Failed to spawn new process: {}", e)))?;
    state
        .shutdown_flag
        .store(true, std::sync::atomic::Ordering::SeqCst);

    Ok(Json(serde_json::json!({
        "status": "resetting",
        "backup_file": backup_name,
        "backup_path": backup_path.to_string_lossy().to_string()
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn default_response_fields() -> SettingsResponse {
        SettingsResponse {
            default_proxy: None,
            cache_ttl_days: 7,
            db_path: None,
            pause_timeout_hours: 24,
            git_path: None,
            theme: None,
            llm_api_key: String::new(),
            llm_model: None,
            llm_endpoint: None,
            llm_api_format: None,
            language: None,
            font_size: None,
            log_retention_days: 30,
            log_retention_count: 1000,
            log_auto_cleanup_interval: 300,
            wizard_completed: None,
            scheduled_checksum_action: None,
            listen_port: None,
            auto_start: false,
            api_quota_threshold: 5,
            disk_space_threshold_gb: 1,
            default_landing_page: None,
            custom_primary_color: None,
            custom_secondary_color: None,
            custom_background_color: None,
            max_concurrent_syncs: None,
            sync_timeout_minutes: None,
            max_retry_attempts: None,
            notif_sync_events: None,
            notif_disk_warnings: None,
            notif_auth_events: None,
            notif_email_digest: None,
            scheduler_interval_secs: None,
            log_level: None,
            log_file_path: None,
            log_rotation_size_mb: None,
            log_rotation_count: None,
            webhook_configured: false,
            webhook_payload_template: None,
        }
    }

    #[test]
    fn test_settings_response_includes_new_fields() {
        let resp = default_response_fields();
        let json = serde_json::to_string(&resp).unwrap();
        assert!(json.contains("log_level"));
        assert!(json.contains("log_file_path"));
        assert!(json.contains("log_rotation_size_mb"));
        assert!(json.contains("log_rotation_count"));
        assert!(json.contains("webhook_configured"));
        assert!(json.contains("webhook_payload_template"));
    }

    #[test]
    fn test_webhook_configured_false_when_no_url() {
        let s = Settings::default();
        assert!(!s.webhook_url.is_some());
        let resp = SettingsResponse {
            webhook_configured: s.webhook_url.is_some(),
            ..default_response_fields()
        };
        assert!(!resp.webhook_configured);
    }

    #[test]
    fn test_webhook_configured_true_when_url_present() {
        let s = Settings {
            webhook_url: Some("https://example.com/hook".to_string()),
            ..Settings::default()
        };
        assert!(s.webhook_url.is_some());
        let resp = SettingsResponse {
            webhook_configured: s.webhook_url.is_some(),
            ..default_response_fields()
        };
        assert!(resp.webhook_configured);
    }

    #[test]
    fn test_log_level_fallback() {
        let valid_filter =
            tracing_subscriber::EnvFilter::new("repoharbor_server=debug,tower_http=debug,info");
        assert!(valid_filter.max_level_hint().is_some());

        let fallback_filter = tracing_subscriber::EnvFilter::try_new(
            "repoharbor_server=debug,tower_http=debug,INVALID_LEVEL",
        )
        .unwrap_or_else(|_| {
            tracing_subscriber::EnvFilter::new("repoharbor_server=debug,tower_http=debug,info")
        });
        assert!(fallback_filter.max_level_hint().is_some());
    }
}
