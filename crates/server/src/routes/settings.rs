use crate::event_broadcaster::SystemEvent;
use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{extract::State, Json};
use repoharbor_core::keyring;
use repoharbor_core::models::Settings;
use repoharbor_core::scheduler;
use repoharbor_core::task_manager::TaskError;
use repoharbor_core::utils::redact_credentials;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

fn is_test_binary() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.file_name().map(|n| n.to_string_lossy().to_string()))
        .map(|name| name.contains("test"))
        .unwrap_or(false)
}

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
    pub llm_api_key_set: bool,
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
    pub max_concurrent_release_syncs: Option<i64>,
    pub sync_timeout_minutes: Option<i64>,
    pub max_retry_attempts: Option<i64>,
    pub notif_sync_events: Option<bool>,
    pub notif_disk_warnings: Option<bool>,
    pub notif_auth_events: Option<bool>,
    pub scheduler_interval_secs: Option<u32>,
    pub log_level: Option<String>,
    pub log_file_path: Option<String>,
    pub log_rotation_size_mb: Option<u32>,
    pub log_rotation_count: Option<u32>,
    pub webhook_configured: bool,
    pub webhook_payload_template: Option<String>,
    pub anomaly_threshold_percent: f64,
    pub mass_deletion_threshold_percent: u32,
    pub cache_dir_path: Option<String>,
    pub cache_cleanup_interval: u32,
    pub last_cache_cleanup: Option<String>,
    pub open_browser_on_tray_fail: bool,
    pub default_sync_frequency: Option<String>,
    pub sync_item_editor_mode: Option<String>,
    pub collection_removal_behavior: String,
    pub collection_panel_visible: bool,
    pub collection_filter_recursive: bool,
}

pub async fn get_settings(
    State(state): State<Arc<AppState>>,
) -> Result<Json<SettingsResponse>, ApiError> {
    let all = state.settings_repo.get_all().await?;
    let s = Settings::from_map(&all).map_err(|e| match e {
        repoharbor_core::error::SyncException::SettingsParse { field, message } => {
            ApiError::BadRequestField {
                field,
                reason: message,
            }
        }
        other => ApiError::Internal(format!("Settings parse error: {other:?}")),
    })?;
    Ok(Json(SettingsResponse {
        default_proxy: s.default_proxy.map(|p| redact_credentials(&p)),
        cache_ttl_days: s.cache_ttl_days,
        db_path: s.db_path,
        pause_timeout_hours: s.pause_timeout_hours,
        git_path: s.git_path,
        theme: s.theme,
        llm_api_key_set: keyring::get_credential("llm_api_key").is_ok(),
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
        auto_start: state.autostart_manager.is_enabled().await,
        api_quota_threshold: s.api_quota_threshold,
        disk_space_threshold_gb: s.disk_space_threshold_gb,
        default_landing_page: s.default_landing_page,
        custom_primary_color: s.custom_primary_color,
        custom_secondary_color: s.custom_secondary_color,
        custom_background_color: s.custom_background_color,
        max_concurrent_syncs: s.max_concurrent_syncs,
        max_concurrent_release_syncs: s.max_concurrent_release_syncs,
        sync_timeout_minutes: s.sync_timeout_minutes,
        max_retry_attempts: s.max_retry_attempts,
        notif_sync_events: s.notif_sync_events,
        notif_disk_warnings: s.notif_disk_warnings,
        notif_auth_events: s.notif_auth_events,
        scheduler_interval_secs: s.scheduler_interval_secs,
        log_level: s.log_level,
        log_file_path: s.log_file_path,
        log_rotation_size_mb: s.log_rotation_size_mb,
        log_rotation_count: s.log_rotation_count,
        webhook_configured: s.webhook_url.is_some(),
        webhook_payload_template: s.webhook_payload_template,
        anomaly_threshold_percent: s.anomaly_threshold_percent,
        mass_deletion_threshold_percent: s.mass_deletion_threshold_percent,
        cache_dir_path: s.cache_dir_path,
        cache_cleanup_interval: s.cache_cleanup_interval,
        last_cache_cleanup: s.last_cache_cleanup,
        open_browser_on_tray_fail: s.open_browser_on_tray_fail.unwrap_or(true),
        default_sync_frequency: s.default_sync_frequency,
        sync_item_editor_mode: s.sync_item_editor_mode,
        collection_removal_behavior: s.collection_removal_behavior,
        collection_panel_visible: s.collection_panel_visible,
        collection_filter_recursive: s.collection_filter_recursive,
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
    pub max_concurrent_release_syncs: Option<i64>,
    pub sync_timeout_minutes: Option<i64>,
    pub max_retry_attempts: Option<i64>,
    pub notif_sync_events: Option<bool>,
    pub notif_disk_warnings: Option<bool>,
    pub notif_auth_events: Option<bool>,
    pub scheduler_interval_secs: Option<u32>,
    pub log_level: Option<String>,
    #[serde(default, deserialize_with = "deserialize_nullable_string")]
    pub log_file_path: Option<Option<String>>,
    pub log_rotation_size_mb: Option<u32>,
    pub log_rotation_count: Option<u32>,
    #[serde(default, deserialize_with = "deserialize_nullable_string")]
    pub webhook_url: Option<Option<String>>,
    pub webhook_payload_template: Option<String>,
    pub anomaly_threshold_percent: Option<f64>,
    pub mass_deletion_threshold_percent: Option<u32>,
    #[serde(default, deserialize_with = "deserialize_nullable_string")]
    pub cache_dir_path: Option<Option<String>>,
    pub cache_cleanup_interval: Option<u32>,
    pub open_browser_on_tray_fail: Option<bool>,
    /// Global default sync frequency. `None` (absent) leaves the stored value;
    /// `Some(None)` (explicit null/empty) clears it to manual; `Some(Some(f))`
    /// sets it. A non-empty value must be a valid frequency.
    #[serde(default, deserialize_with = "deserialize_nullable_string")]
    pub default_sync_frequency: Option<Option<String>>,
    /// Preferred sync-item editor surface. `None` leaves it; `Some(None)`
    /// clears it; `Some(Some(m))` sets it. Must be `"stepper"` or
    /// `"single-page"` when non-empty.
    #[serde(default, deserialize_with = "deserialize_nullable_string")]
    pub sync_item_editor_mode: Option<Option<String>>,
    /// Fleet (collections) removal behavior (§3.4/D8). Must be
    /// `"remove_only"` or `"ask"` when present — no value can imply a
    /// deletion (removal never cascades, INV-RC-5).
    pub collection_removal_behavior: Option<String>,
    /// Whether the repositories page shows the fleet panel.
    pub collection_panel_visible: Option<bool>,
    /// Whether clicking a fleet filters recursively (sub-fleets included).
    pub collection_filter_recursive: Option<bool>,
}

pub async fn update_settings(
    State(state): State<Arc<AppState>>,
    Json(body): Json<UpdateSettingsBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if let Some(v) = body.scheduler_interval_secs {
        if !(1..=86400).contains(&v) {
            return Err(ApiError::BadRequestField {
                field: "scheduler_interval_secs".to_string(),
                reason: "must be between 1 and 86400".to_string(),
            });
        }
    }
    if let Some(v) = body.cache_ttl_days {
        if v > 365 {
            return Err(ApiError::BadRequestField {
                field: "cache_ttl_days".to_string(),
                reason: "must be between 0 and 365".to_string(),
            });
        }
    }
    if let Some(v) = body.max_concurrent_syncs {
        if !(1..=100).contains(&v) {
            return Err(ApiError::BadRequestField {
                field: "max_concurrent_syncs".to_string(),
                reason: "must be between 1 and 100".to_string(),
            });
        }
    }
    if let Some(v) = body.max_concurrent_release_syncs {
        if !(1..=100).contains(&v) {
            return Err(ApiError::BadRequestField {
                field: "max_concurrent_release_syncs".to_string(),
                reason: "must be between 1 and 100".to_string(),
            });
        }
    }
    if let Some(v) = body.disk_space_threshold_gb {
        if v > 10000 {
            return Err(ApiError::BadRequestField {
                field: "disk_space_threshold_gb".to_string(),
                reason: "must be between 0 and 10000".to_string(),
            });
        }
    }
    if let Some(v) = body.pause_timeout_hours {
        if v > 720 {
            return Err(ApiError::BadRequestField {
                field: "pause_timeout_hours".to_string(),
                reason: "must be between 0 and 720".to_string(),
            });
        }
    }
    if let Some(v) = body.sync_timeout_minutes {
        if !(1..=1440).contains(&v) {
            return Err(ApiError::BadRequestField {
                field: "sync_timeout_minutes".to_string(),
                reason: "must be between 1 and 1440".to_string(),
            });
        }
    }
    if let Some(v) = body.max_retry_attempts {
        if !(0..=100).contains(&v) {
            return Err(ApiError::BadRequestField {
                field: "max_retry_attempts".to_string(),
                reason: "must be between 0 and 100".to_string(),
            });
        }
    }
    if let Some(v) = body.log_auto_cleanup_interval {
        if v != 0 && v < 60 {
            return Err(ApiError::BadRequestField {
                field: "log_auto_cleanup_interval".to_string(),
                reason: "must be 0 (disabled) or at least 60 seconds".to_string(),
            });
        }
    }
    if let Some(v) = body.log_rotation_size_mb {
        if !(1..=1024).contains(&v) {
            return Err(ApiError::BadRequestField {
                field: "log_rotation_size_mb".to_string(),
                reason: "must be between 1 and 1024".to_string(),
            });
        }
    }
    if let Some(v) = body.log_rotation_count {
        if !(1..=100).contains(&v) {
            return Err(ApiError::BadRequestField {
                field: "log_rotation_count".to_string(),
                reason: "must be between 1 and 100".to_string(),
            });
        }
    }
    if let Some(ref v) = body.log_level {
        if !Settings::ALLOWED_LOG_LEVELS.contains(&v.as_str()) {
            return Err(ApiError::BadRequestField {
                field: "log_level".to_string(),
                reason: "must be one of: trace, debug, info, warn, error".to_string(),
            });
        }
    }
    if let Some(ref v) = body.default_landing_page {
        let valid_pages = [
            "dashboard",
            "repositories",
            "sync-items",
            "tasks",
            "docks",
            "settings",
        ];
        if !valid_pages.contains(&v.as_str()) {
            return Err(ApiError::BadRequestField {
                field: "default_landing_page".to_string(),
                reason:
                    "must be one of: dashboard, repositories, sync-items, tasks, docks, settings"
                        .to_string(),
            });
        }
    }
    // TOCTOU note: This port availability check is a best-effort validation, not a
    // resource acquisition. The actual binding happens at server startup via
    // bind_available_port(), which atomically binds+listens and falls back to
    // alternative ports. The window between this check and server restart is too
    // large for a Mutex to provide meaningful protection. See design doc D17.
    if let Some(port) = body.listen_port {
        let current = state
            .settings
            .read()
            .unwrap_or_else(|e| {
                tracing::warn!("settings: settings RwLock poisoned, recovering");
                e.into_inner()
            })
            .listen_port;
        if current != Some(port) && std::net::TcpListener::bind(("127.0.0.1", port)).is_err() {
            return Err(ApiError::BadRequestField {
                field: "listen_port".to_string(),
                reason: format!("Port {} is already in use", port),
            });
        }
    }
    if let Some(ref git_path) = body.git_path {
        let path = std::path::Path::new(git_path);
        if !path.exists() {
            return Err(ApiError::BadRequestField {
                field: "git_path".to_string(),
                reason: "does not exist".to_string(),
            });
        }
    }
    if let Some(v) = body.anomaly_threshold_percent {
        if !v.is_finite() || v <= 0.0 {
            return Err(ApiError::BadRequest(
                "anomaly_threshold_percent must be a positive finite number".to_string(),
            ));
        }
        if v > 1000.0 {
            return Err(ApiError::BadRequest(
                "anomaly_threshold_percent must not exceed 1000".to_string(),
            ));
        }
    }
    if let Some(v) = body.mass_deletion_threshold_percent {
        if !(1..=100).contains(&v) {
            return Err(ApiError::BadRequestField {
                field: "mass_deletion_threshold_percent".to_string(),
                reason: "must be between 1 and 100".to_string(),
            });
        }
    }
    // D-05: global default sync frequency — empty/null means manual; a
    // non-empty value must parse as a valid frequency (same check the dock
    // default and the item create path use).
    if let Some(Some(ref freq)) = body.default_sync_frequency {
        if !freq.is_empty() && scheduler::parse_frequency(freq).is_none() {
            return Err(ApiError::BadRequestField {
                field: "default_sync_frequency".to_string(),
                reason: format!("Invalid default_sync_frequency value: {freq}"),
            });
        }
    }
    // Editor preference: only the two supported surfaces are accepted.
    if let Some(Some(ref mode)) = body.sync_item_editor_mode {
        if !mode.is_empty() && !matches!(mode.as_str(), "stepper" | "single-page") {
            return Err(ApiError::BadRequestField {
                field: "sync_item_editor_mode".to_string(),
                reason: "must be one of: stepper, single-page".to_string(),
            });
        }
    }
    // Fleet removal behavior (§5.4/D8): the enum is closed so no value can
    // ever express a deletion — removal stays remove-only or asks (INV-RC-5).
    if let Some(ref v) = body.collection_removal_behavior {
        if !Settings::ALLOWED_COLLECTION_REMOVAL_BEHAVIORS.contains(&v.as_str()) {
            return Err(ApiError::BadRequestField {
                field: "collection_removal_behavior".to_string(),
                reason: format!(
                    "must be one of: {}",
                    Settings::ALLOWED_COLLECTION_REMOVAL_BEHAVIORS.join(", ")
                ),
            });
        }
    }

    let db_path_changed = body.db_path.is_some();

    let mut batch: Vec<(String, String)> = Vec::new();

    if let Some(v) = body.cache_ttl_days {
        batch.push(("cache_ttl_days".to_string(), v.to_string()));
    }
    if let Some(v) = body.pause_timeout_hours {
        batch.push(("pause_timeout_hours".to_string(), v.to_string()));
    }
    if let Some(v) = body.theme {
        batch.push(("theme".to_string(), v));
    }
    if let Some(v) = body.default_proxy {
        if !v.is_empty() && !is_redacted_url(&v) {
            if let Some(credential) = extract_proxy_credential(&v) {
                if let Err(e) = keyring::store_credential("proxy_credential", &credential) {
                    tracing::warn!(
                        error = %e,
                        "settings: failed to store proxy credential in keyring, falling back to database"
                    );
                }
                let sanitized = redact_credentials(&v);
                batch.push(("default_proxy".to_string(), sanitized));
            } else {
                let _ = keyring::delete_credential("proxy_credential");
                batch.push(("default_proxy".to_string(), v));
            }
        }
    }
    if let Some(ref git_path) = body.git_path {
        batch.push(("git_path".to_string(), git_path.clone()));
    }
    let mut post_batch_deletes: Vec<&str> = Vec::new();
    match body.db_path {
        Some(Some(v)) => {
            batch.push(("db_path".to_string(), v));
        }
        Some(None) => {
            post_batch_deletes.push("db_path");
        }
        None => {}
    }
    if let Some(v) = body.llm_api_key {
        if !v.is_empty() {
            if let Err(e) = keyring::store_credential("llm_api_key", &v) {
                tracing::warn!(
                    error = %e,
                    "settings: failed to store llm_api_key in keyring, falling back to database"
                );
                batch.push(("llm_api_key".to_string(), v));
            }
        }
    }
    if let Some(v) = body.llm_model {
        batch.push(("llm_model".to_string(), v));
    }
    if let Some(v) = body.llm_endpoint {
        batch.push(("llm_endpoint".to_string(), v));
    }
    if let Some(v) = body.llm_api_format {
        batch.push(("llm_api_format".to_string(), v));
    }
    let language_value = body.language.clone();
    if let Some(v) = body.language {
        batch.push(("language".to_string(), v));
    }
    if let Some(v) = body.font_size {
        batch.push(("font_size".to_string(), v));
    }
    if let Some(v) = body.log_retention_days {
        batch.push(("log_retention_days".to_string(), v.to_string()));
    }
    if let Some(v) = body.log_retention_count {
        batch.push(("log_retention_count".to_string(), v.to_string()));
    }
    if let Some(v) = body.log_auto_cleanup_interval {
        batch.push(("log_auto_cleanup_interval".to_string(), v.to_string()));
    }
    if let Some(v) = body.wizard_completed {
        batch.push(("wizard_completed".to_string(), v));
    }
    if let Some(v) = body.scheduled_checksum_action {
        batch.push(("scheduled_checksum_action".to_string(), v));
    }
    if let Some(v) = body.listen_port {
        batch.push(("listen_port".to_string(), v.to_string()));
    }
    let mut autostart_enable: Option<bool> = None;
    if let Some(v) = body.auto_start {
        autostart_enable = Some(v);
    }
    if let Some(v) = body.api_quota_threshold {
        batch.push(("api_quota_threshold".to_string(), v.to_string()));
    }
    if let Some(v) = body.disk_space_threshold_gb {
        batch.push(("disk_space_threshold_gb".to_string(), v.to_string()));
    }
    if let Some(v) = body.default_landing_page {
        batch.push(("default_landing_page".to_string(), v));
    }
    if let Some(v) = body.custom_primary_color {
        batch.push(("custom_primary_color".to_string(), v));
    }
    if let Some(v) = body.custom_secondary_color {
        batch.push(("custom_secondary_color".to_string(), v));
    }
    if let Some(v) = body.custom_background_color {
        batch.push(("custom_background_color".to_string(), v));
    }
    if let Some(v) = body.max_concurrent_syncs {
        batch.push(("max_concurrent_syncs".to_string(), v.to_string()));
    }
    if let Some(v) = body.max_concurrent_release_syncs {
        batch.push(("max_concurrent_release_syncs".to_string(), v.to_string()));
    }
    if let Some(v) = body.sync_timeout_minutes {
        batch.push(("sync_timeout_minutes".to_string(), v.to_string()));
    }
    if let Some(v) = body.max_retry_attempts {
        batch.push(("max_retry_attempts".to_string(), v.to_string()));
    }
    if let Some(v) = body.notif_sync_events {
        batch.push(("notif_sync_events".to_string(), v.to_string()));
    }
    if let Some(v) = body.notif_disk_warnings {
        batch.push(("notif_disk_warnings".to_string(), v.to_string()));
    }
    if let Some(v) = body.notif_auth_events {
        batch.push(("notif_auth_events".to_string(), v.to_string()));
    }
    if let Some(v) = body.scheduler_interval_secs {
        batch.push(("scheduler_interval_secs".to_string(), v.to_string()));
    }
    if let Some(ref v) = body.log_level {
        batch.push(("log_level".to_string(), v.clone()));
    }
    match body.log_file_path {
        Some(Some(v)) => {
            batch.push(("log_file_path".to_string(), v));
        }
        Some(None) => {
            post_batch_deletes.push("log_file_path");
        }
        None => {}
    }
    if let Some(v) = body.log_rotation_size_mb {
        batch.push(("log_rotation_size_mb".to_string(), v.to_string()));
    }
    if let Some(v) = body.log_rotation_count {
        batch.push(("log_rotation_count".to_string(), v.to_string()));
    }
    match body.webhook_url {
        Some(Some(v)) => {
            repoharbor_core::config::validate_webhook_url(&v)
                .await
                .map_err(|e| ApiError::BadRequestField {
                    field: "webhook_url".to_string(),
                    reason: e.to_string(),
                })?;
            if let Err(e) = keyring::store_credential("webhook_url", &v) {
                tracing::warn!(
                    error = %e,
                    "settings: failed to store webhook_url in keyring, falling back to database"
                );
            }
            batch.push(("webhook_url".to_string(), v));
            batch.push(("webhook_url_set".to_string(), "true".to_string()));
        }
        Some(None) => {
            let _ = keyring::delete_credential("webhook_url");
            post_batch_deletes.push("webhook_url");
            batch.push(("webhook_url_set".to_string(), "false".to_string()));
        }
        None => {}
    }
    if let Some(v) = body.webhook_payload_template {
        batch.push(("webhook_payload_template".to_string(), v));
    }
    if let Some(v) = body.anomaly_threshold_percent {
        batch.push(("anomaly_threshold_percent".to_string(), v.to_string()));
    }
    if let Some(v) = body.mass_deletion_threshold_percent {
        batch.push(("mass_deletion_threshold_percent".to_string(), v.to_string()));
    }
    let mut cache_dir_changed = false;
    match body.cache_dir_path {
        Some(Some(v)) => {
            if !v.is_empty() {
                let path = std::path::Path::new(&v);
                if let Err(e) = std::fs::create_dir_all(path) {
                    return Err(ApiError::BadRequestField {
                        field: "cache_dir_path".to_string(),
                        reason: format!("Failed to create directory: {}", e),
                    });
                }
            }
            batch.push(("cache_dir_path".to_string(), v));
            cache_dir_changed = true;
        }
        Some(None) => {
            post_batch_deletes.push("cache_dir_path");
            cache_dir_changed = true;
        }
        None => {}
    }
    if let Some(v) = body.cache_cleanup_interval {
        if v > 3 {
            return Err(ApiError::BadRequestField {
                field: "cache_cleanup_interval".to_string(),
                reason: "must be 0 (never), 1 (daily), 2 (weekly), or 3 (monthly)".to_string(),
            });
        }
        batch.push(("cache_cleanup_interval".to_string(), v.to_string()));
    }
    if let Some(v) = body.open_browser_on_tray_fail {
        batch.push(("open_browser_on_tray_fail".to_string(), v.to_string()));
    }
    match body.default_sync_frequency {
        Some(Some(ref freq)) if !freq.is_empty() => {
            batch.push(("default_sync_frequency".to_string(), freq.clone()));
        }
        Some(_) => {
            // Explicit null or empty string: clear to manual.
            post_batch_deletes.push("default_sync_frequency");
        }
        None => {}
    }
    match body.sync_item_editor_mode {
        Some(Some(ref mode)) if !mode.is_empty() => {
            batch.push(("sync_item_editor_mode".to_string(), mode.clone()));
        }
        Some(_) => {
            post_batch_deletes.push("sync_item_editor_mode");
        }
        None => {}
    }
    if let Some(v) = body.collection_removal_behavior {
        batch.push(("collection_removal_behavior".to_string(), v));
    }
    if let Some(v) = body.collection_panel_visible {
        batch.push(("collection_panel_visible".to_string(), v.to_string()));
    }
    if let Some(v) = body.collection_filter_recursive {
        batch.push(("collection_filter_recursive".to_string(), v.to_string()));
    }

    if let Some(v) = autostart_enable {
        batch.push(("auto_start".to_string(), v.to_string()));
    }

    if let Some(v) = autostart_enable {
        if v {
            let exe = std::env::current_exe()
                .map_err(|e| ApiError::Internal(format!("Cannot determine exe path: {}", e)))?;
            if let Err(e) = state.autostart_manager.enable(&exe.to_string_lossy()).await {
                tracing::error!(error = %e, "settings: failed to enable autostart");
                return Err(ApiError::Internal(format!(
                    "Failed to enable autostart: {}",
                    e
                )));
            }
        } else {
            if let Err(e) = state.autostart_manager.disable().await {
                tracing::error!(error = %e, "settings: failed to disable autostart");
                return Err(ApiError::Internal(format!(
                    "Failed to disable autostart: {}",
                    e
                )));
            }
        }
    }

    if !batch.is_empty() {
        if let Err(e) = state.settings_repo.batch_set(&batch).await {
            if let Some(v) = autostart_enable {
                if v {
                    if let Err(rb_err) = state.autostart_manager.disable().await {
                        tracing::error!(error = %rb_err, "settings: failed to rollback autostart after DB error");
                    }
                }
            }
            return Err(ApiError::from(e));
        }
    }

    for key in &post_batch_deletes {
        if let Err(e) = state.settings_repo.delete(key).await {
            tracing::warn!(key = %key, error = %e, "settings: failed to delete key after batch_set");
        }
    }

    let all = state.settings_repo.get_all().await?;
    {
        let mut settings = state.settings.write().unwrap_or_else(|e| {
            tracing::warn!("settings: settings RwLock poisoned, recovering");
            e.into_inner()
        });
        *settings = Settings::from_map(&all).map_err(|e| match e {
            repoharbor_core::error::SyncException::SettingsParse { field, message } => {
                ApiError::BadRequestField {
                    field,
                    reason: message,
                }
            }
            other => ApiError::Internal(format!("Settings parse error: {other:?}")),
        })?;
    }
    if let Some(ref level) = body.log_level {
        let new_filter = tracing_subscriber::EnvFilter::try_new(format!(
            "repoharbor_server={},tower_http={}",
            level, level
        ))
        .unwrap_or_else(|_| {
            tracing::warn!(level = %level, "settings: invalid log_level, falling back to info");
            tracing_subscriber::EnvFilter::new("repoharbor_server=info,tower_http=info")
        });
        if let Some(ref handle) = state.log_filter_handle {
            handle.reload(new_filter).map_err(|e| {
                tracing::error!(error = %e, "settings: failed to reload log filter");
                ApiError::Internal(format!("Failed to reload log level: {}", e))
            })?;
        }
        state.event_broadcaster.broadcast(SystemEvent::new(
            "settings_changed",
            serde_json::json!({
                "field": "log_level",
                "new_value": level,
            }),
        ));
    }
    if let Some(ref lang) = language_value {
        state.event_broadcaster.broadcast(SystemEvent::new(
            "settings_changed",
            serde_json::json!({
                "field": "language",
                "new_value": lang,
            }),
        ));
    }

    if cache_dir_changed {
        let new_cache_dir = {
            let settings = state.settings.read().unwrap_or_else(|e| {
                tracing::warn!("settings: settings RwLock poisoned, recovering");
                e.into_inner()
            });
            repoharbor_core::paths::resolve_cache_dir(&settings)
        };
        if let Err(e) = state
            .task_manager
            .update_cache_dir(new_cache_dir.clone())
            .await
        {
            tracing::warn!(error = %e, "settings: failed to update cache_dir at runtime");
        } else {
            tracing::info!(cache_dir = %new_cache_dir.display(), "settings: cache_dir updated at runtime");
        }
    }

    if db_path_changed {
        Ok(Json(serde_json::json!({
            "status": "ok",
            "requires_restart": true,
            "message": "Database path changed. Restart required for the new path to take effect."
        })))
    } else {
        Ok(Json(serde_json::json!({"status": "ok"})))
    }
}

pub async fn clear_cache(
    State(state): State<Arc<AppState>>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let freed_bytes = state
        .task_manager
        .clear_cache()
        .await
        .map_err(|e| match e {
            TaskError::NotFound(m) => ApiError::NotFound(m),
            TaskError::Db(e) => ApiError::Db(e),
            TaskError::AlreadyRunning(m) => ApiError::ConflictCode {
                code: "sync_running",
                message: m,
            },
            TaskError::Internal(m) => ApiError::Internal(m),
            TaskError::DockMigrationInProgress(m) => ApiError::ConflictCode {
                code: "migration_in_progress",
                message: m,
            },
            TaskError::Conflict(m) => ApiError::ConflictCode {
                code: "sync_running",
                message: m,
            },
        })?;
    Ok(Json(serde_json::json!({
        "status": "ok",
        "freed_bytes": freed_bytes
    })))
}

#[derive(Serialize)]
pub struct GitCheckResponse {
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
}

pub async fn git_check(
    State(state): State<Arc<AppState>>,
) -> Result<Json<GitCheckResponse>, ApiError> {
    let git_path = state
        .settings
        .read()
        .unwrap_or_else(|e| {
            tracing::warn!("settings: settings RwLock poisoned, recovering");
            e.into_inner()
        })
        .git_path
        .clone();

    let git_bin = git_path.as_deref().unwrap_or("git");
    tracing::debug!(git_bin = %git_bin, "settings: checking git availability");

    let output = repoharbor_core::process::hidden_command(git_bin)
        .arg("--version")
        .output();

    let (available, version) = match output {
        Ok(out) if out.status.success() => {
            let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
            (true, Some(v))
        }
        _ => (false, None),
    };

    Ok(Json(GitCheckResponse {
        available,
        path: git_path,
        version,
    }))
}

pub async fn restart_server(
    State(state): State<Arc<AppState>>,
) -> Result<Json<serde_json::Value>, ApiError> {
    // LAN lifecycle hook (D11): stop the LAN listener before spawning a new
    // process, so the old process releases port 8428. Sessions are not
    // invalidated — the new process restores LAN from the persisted config.
    if let Some(lan_ctx) = crate::lan::context::get() {
        if !lan_ctx.is_sealed() {
            if let Err(e) = lan_ctx.runtime.stop().await {
                tracing::warn!(error = %e, "settings: failed to stop LAN listener before restart");
            }
        }
    }

    if !is_test_binary() {
        let exe = std::env::current_exe()
            .map_err(|e| ApiError::Internal(format!("Cannot determine exe path: {}", e)))?;
        let args: Vec<String> = std::env::args().skip(1).collect();
        // Drop all --lan-* arguments so the new process starts from the
        // persisted configuration (E5).
        let args = crate::lan::runtime::filter_lan_args(&args);
        let child = repoharbor_core::process::hidden_command(exe)
            .args(&args)
            .spawn()
            .map_err(|e| ApiError::Internal(format!("Failed to spawn new process: {}", e)))?;

        let port = state
            .settings
            .read()
            .unwrap_or_else(|e| {
                tracing::warn!("settings: settings RwLock poisoned, recovering");
                e.into_inner()
            })
            .listen_port
            .unwrap_or(8427);

        let mut ready = false;
        for _ in 0..10 {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            if tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .is_ok()
            {
                ready = true;
                break;
            }
        }

        if ready {
            tracing::info!(pid = child.id(), "settings: new server process is ready");
        } else {
            tracing::warn!(
                pid = child.id(),
                port = port,
                "settings: new server process did not become ready within 5 seconds"
            );
        }
    }

    state
        .shutdown_flag
        .store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(Json(serde_json::json!({"status": "restarting"})))
}

fn is_redacted_url(s: &str) -> bool {
    if let Some(scheme_end) = s.find("://") {
        let after_scheme = &s[scheme_end + 3..];
        if let Some(at_pos) = after_scheme.find('@') {
            let credentials = &after_scheme[..at_pos];
            return credentials.contains("***");
        }
    }
    false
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
) -> Result<(axum::http::StatusCode, Json<serde_json::Value>), ApiError> {
    let running = state.task_manager.running_count().await;
    if running > 0 {
        return Err(ApiError::ConflictCode {
            code: "sync_running",
            message: format!("Cannot reset while {} tasks are running", running),
        });
    }

    let task_id = uuid::Uuid::new_v4().to_string();
    let task_id_clone = task_id.clone();
    let reset_state = state.clone();

    let reset_broadcaster = reset_state.event_broadcaster.clone();
    crate::event_broadcaster::spawn_with_panic_recovery(
        task_id_clone.clone(),
        "system".to_string(),
        reset_broadcaster,
        async move {
            let broadcaster = &reset_state.event_broadcaster;
            let total_steps: u64 = 5;

            broadcaster.broadcast_operation_progress(
                &task_id_clone,
                "system",
                "factory_reset",
                0,
                total_steps,
                None,
            );

            let timestamp = chrono::Utc::now().format("%Y%m%dT%H%M%S").to_string();
            let backup_name = format!("factory-reset-backup-{}.json", timestamp);
            let backup_path = reset_state.data_dir.join(&backup_name);

            let config = match reset_state.config_repo.export_config().await {
                Ok(c) => c,
                Err(e) => {
                    tracing::error!(error = %e, task_id = %task_id_clone, "settings: factory_reset failed to export config");
                    broadcaster.broadcast_operation_completed(
                        &task_id_clone,
                        "system",
                        false,
                        Some(serde_json::json!({"error": e.to_string()})),
                    );
                    return;
                }
            };
            let backup_json = match serde_json::to_string_pretty(&config) {
                Ok(s) => s,
                Err(e) => {
                    tracing::error!(error = %e, task_id = %task_id_clone, "settings: factory_reset failed to serialize backup");
                    broadcaster.broadcast_operation_completed(
                        &task_id_clone,
                        "system",
                        false,
                        Some(serde_json::json!({"error": e.to_string()})),
                    );
                    return;
                }
            };
            if let Err(e) = std::fs::write(&backup_path, backup_json) {
                tracing::error!(error = %e, task_id = %task_id_clone, "settings: factory_reset failed to write backup");
                broadcaster.broadcast_operation_completed(
                    &task_id_clone,
                    "system",
                    false,
                    Some(serde_json::json!({"error": e.to_string()})),
                );
                return;
            }

            broadcaster.broadcast_operation_progress(
                &task_id_clone,
                "system",
                "factory_reset",
                1,
                total_steps,
                None,
            );

            let _ = keyring::delete_credential("proxy_credential");
            let _ = keyring::delete_credential("llm_api_key");
            let _ = keyring::delete_credential("webhook_url");

            broadcaster.broadcast_operation_progress(
                &task_id_clone,
                "system",
                "factory_reset",
                2,
                total_steps,
                None,
            );

            if let Err(e) = reset_state.settings_repo.factory_reset().await {
                tracing::error!(error = %e, task_id = %task_id_clone, "settings: factory_reset failed to reset settings");
                broadcaster.broadcast_operation_completed(
                    &task_id_clone,
                    "system",
                    false,
                    Some(serde_json::json!({"error": e.to_string()})),
                );
                return;
            }

            broadcaster.broadcast_operation_progress(
                &task_id_clone,
                "system",
                "factory_reset",
                3,
                total_steps,
                None,
            );

            let cache_dir = reset_state.cache_dir.read().unwrap().clone();
            if cache_dir.exists() {
                if let Err(e) = std::fs::remove_dir_all(&*cache_dir) {
                    tracing::warn!(error = %e, task_id = %task_id_clone, "settings: factory_reset failed to remove cache directory");
                }
                if let Err(e) = std::fs::create_dir_all(&*cache_dir) {
                    tracing::warn!(error = %e, task_id = %task_id_clone, "settings: factory_reset failed to recreate cache directory");
                }
            }

            broadcaster.broadcast_operation_progress(
                &task_id_clone,
                "system",
                "factory_reset",
                4,
                total_steps,
                None,
            );

            // LAN lifecycle hook (D11): if the LAN context is installed,
            // invalidate all sessions, stop the listener, seal the context,
            // and delete the LAN material. Deletion failures are logged but
            // do not block the factory reset.
            if let Some(lan_ctx) = crate::lan::context::get() {
                if !lan_ctx.is_sealed() {
                    // Invalidate all sessions first.
                    let invalidator = lan_ctx.invalidator.clone();
                    invalidator
                        .invalidate_all(crate::lan::state_store::InvalidateReason::FactoryReset);

                    // Stop the listener (drain ≤2s, release 8428).
                    if let Err(e) = lan_ctx.runtime.stop().await {
                        tracing::warn!(
                            error = %e,
                            task_id = %task_id_clone,
                            "settings: factory_reset failed to stop LAN listener"
                        );
                    }

                    // Seal the context so no owner endpoint works anymore.
                    lan_ctx.seal();

                    // Delete LAN configuration, state, and TLS material.
                    let data_dir = &lan_ctx.data_dir;
                    let config_path = data_dir.join("lan-config.json");
                    let state_path = data_dir.join("lan-state.json");
                    let tls_dir = data_dir.join("lan-tls");

                    if let Err(e) = std::fs::remove_file(&config_path) {
                        if e.kind() != std::io::ErrorKind::NotFound {
                            tracing::error!(
                                error = %e,
                                path = %config_path.display(),
                                task_id = %task_id_clone,
                                "settings: factory_reset failed to delete lan-config.json"
                            );
                        }
                    }
                    if let Err(e) = std::fs::remove_file(&state_path) {
                        if e.kind() != std::io::ErrorKind::NotFound {
                            tracing::error!(
                                error = %e,
                                path = %state_path.display(),
                                task_id = %task_id_clone,
                                "settings: factory_reset failed to delete lan-state.json"
                            );
                        }
                    }
                    if let Err(e) = std::fs::remove_dir_all(&tls_dir) {
                        if e.kind() != std::io::ErrorKind::NotFound {
                            tracing::error!(
                                error = %e,
                                path = %tls_dir.display(),
                                task_id = %task_id_clone,
                                "settings: factory_reset failed to delete lan-tls directory"
                            );
                        }
                    }
                }
            }

            if !is_test_binary() {
                let exe = match std::env::current_exe() {
                    Ok(e) => e,
                    Err(e) => {
                        tracing::error!(error = %e, task_id = %task_id_clone, "settings: factory_reset cannot determine exe path");
                        broadcaster.broadcast_operation_completed(
                            &task_id_clone,
                            "system",
                            false,
                            Some(serde_json::json!({"error": e.to_string()})),
                        );
                        return;
                    }
                };
                let args: Vec<String> = std::env::args().skip(1).collect();
                // Drop all --lan-* arguments so the new process starts from
                // the (now-deleted) persisted configuration (E5).
                let args = crate::lan::runtime::filter_lan_args(&args);
                if let Err(e) = repoharbor_core::process::hidden_command(exe)
                    .args(&args)
                    .spawn()
                {
                    tracing::error!(error = %e, task_id = %task_id_clone, "settings: factory_reset failed to spawn new process");
                    broadcaster.broadcast_operation_completed(
                        &task_id_clone,
                        "system",
                        false,
                        Some(serde_json::json!({"error": e.to_string()})),
                    );
                    return;
                }
            }
            reset_state
                .shutdown_flag
                .store(true, std::sync::atomic::Ordering::SeqCst);

            broadcaster.broadcast_operation_progress(
                &task_id_clone,
                "system",
                "factory_reset",
                5,
                total_steps,
                None,
            );
            broadcaster.broadcast_operation_completed(&task_id_clone, "system", true, None);
        },
    );

    Ok((
        axum::http::StatusCode::ACCEPTED,
        Json(serde_json::json!({"status": "accepted", "task_id": task_id})),
    ))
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
            llm_api_key_set: false,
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
            max_concurrent_release_syncs: None,
            sync_timeout_minutes: None,
            max_retry_attempts: None,
            notif_sync_events: None,
            notif_disk_warnings: None,
            notif_auth_events: None,
            scheduler_interval_secs: None,
            log_level: None,
            log_file_path: None,
            log_rotation_size_mb: None,
            log_rotation_count: None,
            webhook_configured: false,
            webhook_payload_template: None,
            anomaly_threshold_percent: 10.0,
            mass_deletion_threshold_percent: 50,
            cache_dir_path: None,
            cache_cleanup_interval: 0,
            last_cache_cleanup: None,
            open_browser_on_tray_fail: true,
            default_sync_frequency: None,
            sync_item_editor_mode: None,
            collection_removal_behavior: "remove_only".to_string(),
            collection_panel_visible: true,
            collection_filter_recursive: true,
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
    fn test_settings_response_includes_collection_fields() {
        let resp = default_response_fields();
        let json = serde_json::to_value(&resp).unwrap();
        assert_eq!(json["collection_removal_behavior"], "remove_only");
        assert_eq!(json["collection_panel_visible"], true);
        assert_eq!(json["collection_filter_recursive"], true);
    }

    #[test]
    fn test_webhook_configured_false_when_no_url() {
        let s = Settings::default();
        assert!(s.webhook_url.is_none());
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
            tracing_subscriber::EnvFilter::new("repoharbor_server=info,tower_http=info");
        assert!(valid_filter.max_level_hint().is_some());

        let fallback_filter = tracing_subscriber::EnvFilter::try_new(
            "repoharbor_server=INVALID_LEVEL,tower_http=INVALID_LEVEL",
        )
        .unwrap_or_else(|_| {
            tracing_subscriber::EnvFilter::new("repoharbor_server=info,tower_http=info")
        });
        assert!(fallback_filter.max_level_hint().is_some());
    }
}
