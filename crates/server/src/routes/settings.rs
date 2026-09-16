use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{extract::State, Json};
use repoharbor_core::paths;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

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
}

pub async fn get_settings(
    State(state): State<Arc<AppState>>,
) -> Result<Json<SettingsResponse>, ApiError> {
    let all = state.settings_repo.get_all().await?;
    let settings = state.settings.read().unwrap();
    let resolved_db_path = paths::resolve_db_path(&settings);
    Ok(Json(SettingsResponse {
        default_proxy: all.get("default_proxy").cloned(),
        cache_ttl_days: all
            .get("cache_ttl_days")
            .and_then(|v| v.parse().ok())
            .unwrap_or(7),
        db_path: Some(resolved_db_path.to_string_lossy().to_string()),
        pause_timeout_hours: all
            .get("pause_timeout_hours")
            .and_then(|v| v.parse().ok())
            .unwrap_or(24),
        git_path: all.get("git_path").cloned(),
        theme: all.get("theme").cloned(),
        llm_api_key: String::new(),
        llm_model: all.get("llm_model").cloned(),
        llm_endpoint: all.get("llm_endpoint").cloned(),
        llm_api_format: all.get("llm_api_format").cloned(),
        language: all.get("language").cloned(),
        font_size: all.get("font_size").cloned(),
        log_retention_days: all
            .get("log_retention_days")
            .and_then(|v| v.parse().ok())
            .unwrap_or(30),
        log_retention_count: all
            .get("log_retention_count")
            .and_then(|v| v.parse().ok())
            .unwrap_or(1000),
        log_auto_cleanup_interval: all
            .get("log_auto_cleanup_interval")
            .and_then(|v| v.parse().ok())
            .unwrap_or(300),
        wizard_completed: all.get("wizard_completed").cloned(),
        scheduled_checksum_action: all
            .get("scheduled_checksum_action")
            .cloned()
            .or_else(|| Some("skip_mismatched".to_string())),
        listen_port: all.get("listen_port").and_then(|v| v.parse().ok()),
        auto_start: crate::autostart::is_autostart_enabled(),
        api_quota_threshold: all
            .get("api_quota_threshold")
            .and_then(|v| v.parse().ok())
            .unwrap_or(5),
        disk_space_threshold_gb: all
            .get("disk_space_threshold_gb")
            .and_then(|v| v.parse().ok())
            .unwrap_or(1),
        default_landing_page: all.get("default_landing_page").cloned(),
    }))
}

#[derive(Deserialize)]
pub struct UpdateSettingsBody {
    pub cache_ttl_days: Option<u32>,
    pub pause_timeout_hours: Option<u32>,
    pub theme: Option<String>,
    pub default_proxy: Option<String>,
    pub git_path: Option<String>,
    pub db_path: Option<String>,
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
}

pub async fn update_settings(
    State(state): State<Arc<AppState>>,
    Json(body): Json<UpdateSettingsBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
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
        state.settings_repo.set("default_proxy", &v).await?;
    }
    if let Some(v) = body.git_path {
        state.settings_repo.set("git_path", &v).await?;
    }
    if let Some(v) = body.db_path {
        state.settings_repo.set("db_path", &v).await?;
    }
    if let Some(v) = body.llm_api_key {
        state.settings_repo.set("llm_api_key", &v).await?;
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
        if v < 60 {
            return Err(ApiError::BadRequest(
                "log_auto_cleanup_interval must be at least 60 seconds".to_string(),
            ));
        }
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
        let valid_pages = ["dashboard", "repositories", "tasks", "settings"];
        if !valid_pages.contains(&v.as_str()) {
            return Err(ApiError::BadRequest(
                "Invalid default_landing_page value".into(),
            ));
        }
        state.settings_repo.set("default_landing_page", &v).await?;
    }
    let all = state.settings_repo.get_all().await?;
    {
        let mut settings = state.settings.write().unwrap();
        settings.default_proxy = all.get("default_proxy").cloned();
        settings.cache_ttl_days = all
            .get("cache_ttl_days")
            .and_then(|v| v.parse().ok())
            .unwrap_or(7);
        settings.db_path = all.get("db_path").cloned();
        settings.pause_timeout_hours = all
            .get("pause_timeout_hours")
            .and_then(|v| v.parse().ok())
            .unwrap_or(24);
        settings.git_path = all.get("git_path").cloned();
        settings.theme = all.get("theme").cloned();
        settings.llm_api_key = all.get("llm_api_key").cloned();
        settings.llm_model = all.get("llm_model").cloned();
        settings.llm_endpoint = all.get("llm_endpoint").cloned();
        settings.llm_api_format = all.get("llm_api_format").cloned();
        settings.language = all.get("language").cloned();
        settings.font_size = all.get("font_size").cloned();
        settings.log_retention_days = all
            .get("log_retention_days")
            .and_then(|v| v.parse().ok())
            .unwrap_or(30);
        settings.log_retention_count = all
            .get("log_retention_count")
            .and_then(|v| v.parse().ok())
            .unwrap_or(1000);
        settings.log_auto_cleanup_interval = all
            .get("log_auto_cleanup_interval")
            .and_then(|v| v.parse().ok())
            .unwrap_or(300);
        settings.wizard_completed = all.get("wizard_completed").cloned();
        settings.scheduled_checksum_action = all
            .get("scheduled_checksum_action")
            .cloned()
            .or_else(|| Some("skip_mismatched".to_string()));
        settings.listen_port = all.get("listen_port").and_then(|v| v.parse().ok());
        settings.auto_start = all.get("auto_start").map(|v| v == "true");
        settings.api_quota_threshold = all
            .get("api_quota_threshold")
            .and_then(|v| v.parse().ok())
            .unwrap_or(5);
        settings.disk_space_threshold_gb = all
            .get("disk_space_threshold_gb")
            .and_then(|v| v.parse().ok())
            .unwrap_or(1);
        settings.default_landing_page = all.get("default_landing_page").cloned();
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
