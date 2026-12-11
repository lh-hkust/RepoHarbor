use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::extract::{Query, State};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::Json;
use repoharbor_core::config::{
    parse_config_auto, Config, ConfigError, ConfigLlm, ConfigSettings, GroupPresence, MergeMode,
};
use repoharbor_core::models::Settings;
use sea_orm::TransactionTrait;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct ImportBody {
    pub json: String,
    #[serde(default)]
    pub preview_token: Option<String>,
}

#[derive(Deserialize)]
pub struct ImportQuery {
    #[serde(rename = "merge_mode", default)]
    pub merge_mode: MergeMode,
}

pub async fn get_config(State(state): State<Arc<AppState>>) -> Result<Json<Config>, ApiError> {
    Ok(Json(state.config_repo.export_config().await?))
}

pub async fn import_config(
    State(state): State<Arc<AppState>>,
    Query(_query): Query<ImportQuery>,
    Json(body): Json<ImportBody>,
) -> Result<Json<ConfigPreviewResult>, ApiError> {
    const MAX_IMPORT_SIZE: usize = 10 * 1024 * 1024;
    if body.json.len() > MAX_IMPORT_SIZE {
        return Err(ApiError::BadRequest(format!(
            "Import payload exceeds maximum size of {} bytes",
            MAX_IMPORT_SIZE
        )));
    }
    let new_config = parse_config_auto(&body.json, &state.gitlab_instances).map_err(|e| {
        tracing::error!(error = %e, "config: parse error during import preview");
        match e {
            ConfigError::InvalidVersion(v) => {
                ApiError::BadRequest(format!("Unsupported schemaVersion: {}", v))
            }
            ConfigError::Validation(_) | ConfigError::Json(_) => {
                ApiError::BadRequest("Configuration file format is invalid".to_string())
            }
            ConfigError::Ssrf(_) => {
                ApiError::BadRequest("Configuration contains blocked or unsafe URLs".to_string())
            }
        }
    })?;
    validate_config_settings(&new_config)?;
    let current = state.config_repo.export_config().await?;
    let preview = compute_config_diff(&current, &new_config);
    let token = compute_preview_token(&new_config);
    Ok(Json(ConfigPreviewResult {
        added_root_directories: preview.added_root_directories,
        removed_root_directories: preview.removed_root_directories,
        added_folder_groups: preview.added_folder_groups,
        removed_folder_groups: preview.removed_folder_groups,
        added_items: preview.added_items,
        removed_items: preview.removed_items,
        modified_items: preview.modified_items,
        changed_settings: preview.changed_settings,
        preview_token: token,
    }))
}

pub async fn import_config_apply(
    State(state): State<Arc<AppState>>,
    Query(query): Query<ImportQuery>,
    Json(body): Json<ImportBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    const MAX_IMPORT_SIZE: usize = 10 * 1024 * 1024;
    if body.json.len() > MAX_IMPORT_SIZE {
        return Err(ApiError::BadRequest(format!(
            "Import payload exceeds maximum size of {} bytes",
            MAX_IMPORT_SIZE
        )));
    }

    let config = parse_config_auto(&body.json, &state.gitlab_instances).map_err(|e| {
        tracing::error!(error = %e, "config: parse error during import");
        match e {
            ConfigError::InvalidVersion(v) => {
                ApiError::BadRequest(format!("Unsupported schemaVersion: {}", v))
            }
            ConfigError::Validation(_) | ConfigError::Json(_) => {
                ApiError::BadRequest("Configuration file format is invalid".to_string())
            }
            ConfigError::Ssrf(_) => {
                ApiError::BadRequest("Configuration contains blocked or unsafe URLs".to_string())
            }
        }
    })?;

    let expected_token = compute_preview_token(&config);
    match &body.preview_token {
        Some(provided_token) if provided_token != &expected_token => {
            return Err(ApiError::BadRequest(
                "Preview token mismatch: the configuration has changed since preview".to_string(),
            ));
        }
        None => {
            tracing::warn!(
                "config: apply requested without preview_token — TOCTOU protection disabled"
            );
        }
        _ => {}
    }

    let value: serde_json::Value = serde_json::from_str(&body.json)
        .or_else(|_| {
            toml::from_str::<toml::Value>(&body.json)
                .map(|tv| serde_json::to_value(&tv).unwrap_or(serde_json::Value::Null))
        })
        .unwrap_or(serde_json::Value::Null);
    let presence = GroupPresence::detect(&value);

    let backup_json = serde_json::to_string_pretty(&state.config_repo.export_config().await?)
        .map_err(|e| {
            tracing::error!(error = %e, "config: failed to serialize backup");
            ApiError::Internal("Failed to create backup".to_string())
        })?;
    let backup_file = state.data_dir.join("config-backup.json");
    std::fs::write(&backup_file, &backup_json).map_err(|e| {
        tracing::error!(error = %e, "config: failed to write backup file");
        ApiError::Internal("No write permission for data directory".to_string())
    })?;

    validate_config_settings(&config)?;
    let config_repo = state.config_repo.clone();
    let db = state.db.clone();
    let merge_mode = query.merge_mode;
    db.transaction::<_, _, repoharbor_core::error::DbError>(|txn| {
        Box::pin(async move {
            config_repo
                .import_config_in_transaction(&config, merge_mode, &presence, txn)
                .await
        })
    })
    .await
    .map_err(|e| {
        tracing::error!(error = %e, "config: database error during import");
        ApiError::Internal("Database error occurred during import".to_string())
    })?;

    let all = state.settings_repo.get_all().await?;
    {
        let mut settings = state.settings.write().unwrap_or_else(|e| {
            tracing::warn!("config: settings RwLock poisoned, recovering");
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

    Ok(Json(serde_json::json!({
        "status": "ok",
        "backup_created": true
    })))
}

#[derive(Deserialize)]
pub struct ExportQuery {
    #[serde(default = "default_format")]
    pub format: String,
    #[serde(rename = "include_groups", default)]
    pub include_groups: Option<String>,
}

fn default_format() -> String {
    "json".to_string()
}

pub async fn export_config(
    State(state): State<Arc<AppState>>,
    Query(query): Query<ExportQuery>,
) -> Result<Response, ApiError> {
    let config = state.config_repo.export_config().await?;
    let config = match &query.include_groups {
        Some(groups) if !groups.is_empty() => {
            let valid_groups = [
                "general", "sync", "advanced", "llm", "log", "webhook", "docks",
            ];
            for g in groups
                .split(',')
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
            {
                if !valid_groups.contains(&g) {
                    return Err(ApiError::BadRequest(format!(
                        "Unknown include_groups value: '{}'. Valid groups: {}",
                        g,
                        valid_groups.join(", ")
                    )));
                }
            }
            filter_config_by_groups(config, groups)
        }
        _ => config,
    };
    let date = chrono::Utc::now().format("%Y%m%d").to_string();
    match query.format.as_str() {
        "toml" => {
            let toml_str = toml::to_string(&config)
                .map_err(|e| ApiError::Internal(format!("TOML serialization error: {e}")))?;
            let filename = format!("repoharbor-config-{}.toml", date);
            Ok((
                [
                    (header::CONTENT_TYPE, "application/toml; charset=utf-8"),
                    (
                        header::CONTENT_DISPOSITION,
                        format!("attachment; filename=\"{}\"", filename).as_str(),
                    ),
                ],
                toml_str,
            )
                .into_response())
        }
        "json" => {
            let filename = format!("repoharbor-config-{}.json", date);
            let mut resp = Json(config).into_response();
            resp.headers_mut().insert(
                header::CONTENT_DISPOSITION,
                header::HeaderValue::from_str(&format!("attachment; filename=\"{}\"", filename))
                    .unwrap(),
            );
            Ok(resp)
        }
        other => Err(ApiError::BadRequest(format!(
            "Unknown export format: '{}'. Supported formats: json, toml",
            other
        ))),
    }
}

fn filter_config_by_groups(mut config: Config, include_groups: &str) -> Config {
    let groups: HashSet<&str> = include_groups
        .split(',')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();

    if groups.is_empty() {
        return config;
    }

    let include_settings =
        groups.contains("general") || groups.contains("log") || groups.contains("webhook");
    let include_items = groups.contains("sync");
    let include_advanced = groups.contains("advanced") || groups.contains("docks");
    let include_llm = groups.contains("llm");

    if !include_settings {
        config.settings = ConfigSettings::default();
    }
    if !include_items {
        config.items.clear();
    }
    if !include_advanced {
        config.root_directories.clear();
        config.folder_groups.clear();
    }
    if !include_llm {
        config.llm = ConfigLlm::default();
    }

    config
}

pub async fn preview_config(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ImportBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    const MAX_IMPORT_SIZE: usize = 10 * 1024 * 1024;
    if body.json.len() > MAX_IMPORT_SIZE {
        return Err(ApiError::BadRequest(format!(
            "Import payload exceeds maximum size of {} bytes",
            MAX_IMPORT_SIZE
        )));
    }
    let incoming = parse_config_auto(&body.json, &state.gitlab_instances).map_err(|e| {
        tracing::error!(error = %e, "config: parse error during preview");
        match e {
            ConfigError::InvalidVersion(v) => {
                ApiError::BadRequest(format!("Unsupported schemaVersion: {}", v))
            }
            ConfigError::Validation(_) | ConfigError::Json(_) => {
                ApiError::BadRequest("Configuration file format is invalid".to_string())
            }
            ConfigError::Ssrf(_) => {
                ApiError::BadRequest("Configuration contains blocked or unsafe URLs".to_string())
            }
        }
    })?;
    let current = state.config_repo.export_config().await?;

    let mut diff = serde_json::Map::new();

    let incoming_settings =
        serde_json::to_value(&incoming.settings).unwrap_or(serde_json::Value::Null);
    let current_settings =
        serde_json::to_value(&current.settings).unwrap_or(serde_json::Value::Null);
    if incoming_settings != current_settings {
        let mut settings_diff = serde_json::Map::new();
        if let (Some(incoming_obj), Some(current_obj)) =
            (incoming_settings.as_object(), current_settings.as_object())
        {
            for (key, incoming_val) in incoming_obj {
                let current_val = current_obj.get(key).unwrap_or(&serde_json::Value::Null);
                if incoming_val != current_val {
                    settings_diff.insert(
                        key.clone(),
                        serde_json::json!({
                            "old_value": current_val,
                            "new_value": incoming_val,
                        }),
                    );
                }
            }
            for (key, current_val) in current_obj {
                if !incoming_obj.contains_key(key) {
                    settings_diff.insert(
                        key.clone(),
                        serde_json::json!({
                            "old_value": current_val,
                            "new_value": serde_json::Value::Null,
                        }),
                    );
                }
            }
        }
        if !settings_diff.is_empty() {
            diff.insert("settings".to_string(), serde_json::json!(settings_diff));
        }
    }

    let incoming_items = serde_json::to_value(&incoming.items).unwrap_or(serde_json::Value::Null);
    let current_items = serde_json::to_value(&current.items).unwrap_or(serde_json::Value::Null);
    if incoming_items != current_items {
        let incoming_arr = incoming_items.as_array().cloned().unwrap_or_default();
        let current_arr = current_items.as_array().cloned().unwrap_or_default();
        let incoming_urls: HashSet<String> = incoming_arr
            .iter()
            .filter_map(|i| {
                i.get("repoUrl")
                    .and_then(|u| u.as_str())
                    .map(|s| s.to_string())
            })
            .collect();
        let current_urls: HashSet<String> = current_arr
            .iter()
            .filter_map(|i| {
                i.get("repoUrl")
                    .and_then(|u| u.as_str())
                    .map(|s| s.to_string())
            })
            .collect();
        let added = incoming_urls.difference(&current_urls).count();
        let removed = current_urls.difference(&incoming_urls).count();
        diff.insert(
            "items".to_string(),
            serde_json::json!({
                "added": added,
                "removed": removed,
                "incoming": incoming_items,
                "current": current_items,
            }),
        );
    }

    let incoming_roots =
        serde_json::to_value(&incoming.root_directories).unwrap_or(serde_json::Value::Null);
    let current_roots =
        serde_json::to_value(&current.root_directories).unwrap_or(serde_json::Value::Null);
    if incoming_roots != current_roots {
        let incoming_arr = incoming_roots.as_array().cloned().unwrap_or_default();
        let current_arr = current_roots.as_array().cloned().unwrap_or_default();
        let incoming_ids: HashSet<String> = incoming_arr
            .iter()
            .filter_map(|r| r.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
            .collect();
        let current_ids: HashSet<String> = current_arr
            .iter()
            .filter_map(|r| r.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
            .collect();
        let added = incoming_ids.difference(&current_ids).count();
        let removed = current_ids.difference(&incoming_ids).count();
        diff.insert(
            "rootDirectories".to_string(),
            serde_json::json!({
                "added": added,
                "removed": removed,
                "incoming": incoming_roots,
                "current": current_roots,
            }),
        );
    }

    let incoming_fgs =
        serde_json::to_value(&incoming.folder_groups).unwrap_or(serde_json::Value::Null);
    let current_fgs =
        serde_json::to_value(&current.folder_groups).unwrap_or(serde_json::Value::Null);
    if incoming_fgs != current_fgs {
        let incoming_arr = incoming_fgs.as_array().cloned().unwrap_or_default();
        let current_arr = current_fgs.as_array().cloned().unwrap_or_default();
        let incoming_keys: HashSet<String> = incoming_arr
            .iter()
            .filter_map(|fg| {
                let root_id = fg.get("rootId").and_then(|v| v.as_str())?;
                let path = fg.get("path").and_then(|v| v.as_str())?;
                Some(format!("{}/{}", root_id, path))
            })
            .collect();
        let current_keys: HashSet<String> = current_arr
            .iter()
            .filter_map(|fg| {
                let root_id = fg.get("rootId").and_then(|v| v.as_str())?;
                let path = fg.get("path").and_then(|v| v.as_str())?;
                Some(format!("{}/{}", root_id, path))
            })
            .collect();
        let added = incoming_keys.difference(&current_keys).count();
        let removed = current_keys.difference(&incoming_keys).count();
        diff.insert(
            "folderGroups".to_string(),
            serde_json::json!({
                "added": added,
                "removed": removed,
                "incoming": incoming_fgs,
                "current": current_fgs,
            }),
        );
    }

    let incoming_llm = serde_json::to_value(&incoming.llm).unwrap_or(serde_json::Value::Null);
    let current_llm = serde_json::to_value(&current.llm).unwrap_or(serde_json::Value::Null);
    if incoming_llm != current_llm {
        let mut llm_diff = serde_json::Map::new();
        if let (Some(incoming_obj), Some(current_obj)) =
            (incoming_llm.as_object(), current_llm.as_object())
        {
            for (key, incoming_val) in incoming_obj {
                let current_val = current_obj.get(key).unwrap_or(&serde_json::Value::Null);
                if incoming_val != current_val {
                    llm_diff.insert(
                        key.clone(),
                        serde_json::json!({
                            "old_value": current_val,
                            "new_value": incoming_val,
                        }),
                    );
                }
            }
            for (key, current_val) in current_obj {
                if !incoming_obj.contains_key(key) {
                    llm_diff.insert(
                        key.clone(),
                        serde_json::json!({
                            "old_value": current_val,
                            "new_value": serde_json::Value::Null,
                        }),
                    );
                }
            }
        }
        if !llm_diff.is_empty() {
            diff.insert("llm".to_string(), serde_json::json!(llm_diff));
        }
    }

    let has_changes = !diff.is_empty();
    Ok(Json(serde_json::json!({
        "hasChanges": has_changes,
        "diff": diff,
    })))
}

#[derive(Serialize)]
pub struct ConfigPreviewResult {
    pub added_root_directories: Vec<String>,
    pub removed_root_directories: Vec<String>,
    pub added_folder_groups: Vec<String>,
    pub removed_folder_groups: Vec<String>,
    pub added_items: Vec<String>,
    pub removed_items: Vec<String>,
    pub modified_items: Vec<String>,
    pub changed_settings: HashMap<String, String>,
    pub preview_token: String,
}

fn compute_preview_token(config: &Config) -> String {
    use std::hash::{Hash, Hasher};
    let json = serde_json::to_string(config).unwrap_or_default();
    let mut hasher = std::hash::DefaultHasher::new();
    json.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn validate_config_settings(config: &Config) -> Result<(), ApiError> {
    let s = repoharbor_core::config::config_to_settings(config);
    if let Some(v) = s.scheduler_interval_secs {
        if !(60..=86400).contains(&v) {
            return Err(ApiError::BadRequest(
                "Scheduler interval must be between 60 and 86400 seconds".to_string(),
            ));
        }
    }
    if let Some(v) = s.max_retry_attempts {
        if !(0..=100).contains(&v) {
            return Err(ApiError::BadRequest(
                "Max retry attempts must be between 0 and 100".to_string(),
            ));
        }
    }
    if s.cache_ttl_days > 365 {
        return Err(ApiError::BadRequest(
            "Cache TTL days must be between 0 and 365".to_string(),
        ));
    }
    if s.pause_timeout_hours > 720 {
        return Err(ApiError::BadRequest(
            "Pause timeout hours must be between 0 and 720".to_string(),
        ));
    }
    if let Some(v) = s.max_concurrent_syncs {
        if !(1..=100).contains(&v) {
            return Err(ApiError::BadRequest(
                "Max concurrent syncs must be between 1 and 100".to_string(),
            ));
        }
    }
    if let Some(v) = s.sync_timeout_minutes {
        if !(1..=1440).contains(&v) {
            return Err(ApiError::BadRequest(
                "Sync timeout minutes must be between 1 and 1440".to_string(),
            ));
        }
    }
    if s.disk_space_threshold_gb > 10000 {
        return Err(ApiError::BadRequest(
            "Disk space threshold GB must be between 0 and 10000".to_string(),
        ));
    }
    if s.log_auto_cleanup_interval != 0 && s.log_auto_cleanup_interval < 60 {
        return Err(ApiError::BadRequest(
            "Log auto cleanup interval must be 0 (disabled) or at least 60 seconds".to_string(),
        ));
    }
    if let Some(ref v) = s.log_level {
        let allowed = ["trace", "debug", "info", "warn", "error"];
        if !allowed.contains(&v.as_str()) {
            return Err(ApiError::BadRequest(
                "Log level must be one of: trace, debug, info, warn, error".to_string(),
            ));
        }
    }
    if let Some(v) = s.log_rotation_size_mb {
        if !(1..=1024).contains(&v) {
            return Err(ApiError::BadRequest(
                "Log rotation size MB must be between 1 and 1024".to_string(),
            ));
        }
    }
    if let Some(v) = s.log_rotation_count {
        if !(1..=100).contains(&v) {
            return Err(ApiError::BadRequest(
                "Log rotation count must be between 1 and 100".to_string(),
            ));
        }
    }
    if let Some(ref v) = s.default_landing_page {
        let valid_pages = [
            "dashboard",
            "repositories",
            "sync-items",
            "tasks",
            "docks",
            "settings",
        ];
        if !valid_pages.contains(&v.as_str()) {
            return Err(ApiError::BadRequest(
                "Default landing page must be one of: dashboard, repositories, sync-items, tasks, docks, settings"
                    .to_string(),
            ));
        }
    }
    if s.anomaly_threshold_percent <= 0.0 || !s.anomaly_threshold_percent.is_finite() {
        return Err(ApiError::BadRequest(
            "Anomaly threshold percent must be a positive finite number".to_string(),
        ));
    }
    if s.anomaly_threshold_percent > 1000.0 {
        return Err(ApiError::BadRequest(
            "Anomaly threshold percent must not exceed 1000".to_string(),
        ));
    }
    Ok(())
}

fn compute_config_diff(current: &Config, new: &Config) -> ConfigPreviewResult {
    let current_roots: HashSet<String> = current
        .root_directories
        .iter()
        .map(|r| r.id.clone())
        .collect();
    let new_roots: HashSet<String> = new.root_directories.iter().map(|r| r.id.clone()).collect();
    let added_root_directories: Vec<String> =
        new_roots.difference(&current_roots).cloned().collect();
    let removed_root_directories: Vec<String> =
        current_roots.difference(&new_roots).cloned().collect();

    let current_fgs: HashSet<String> = current
        .folder_groups
        .iter()
        .map(|fg| format!("{}/{}", fg.root_id, fg.path))
        .collect();
    let new_fgs: HashSet<String> = new
        .folder_groups
        .iter()
        .map(|fg| format!("{}/{}", fg.root_id, fg.path))
        .collect();
    let added_folder_groups: Vec<String> = new_fgs.difference(&current_fgs).cloned().collect();
    let removed_folder_groups: Vec<String> = current_fgs.difference(&new_fgs).cloned().collect();

    let current_items: HashMap<String, &repoharbor_core::config::ConfigItem> = current
        .items
        .iter()
        .map(|it| (it.repo_url.clone(), it))
        .collect();
    let new_items: HashMap<String, &repoharbor_core::config::ConfigItem> = new
        .items
        .iter()
        .map(|it| (it.repo_url.clone(), it))
        .collect();
    let current_item_keys: HashSet<String> = current_items.keys().cloned().collect();
    let new_item_keys: HashSet<String> = new_items.keys().cloned().collect();
    let added_items: Vec<String> = new_item_keys
        .difference(&current_item_keys)
        .cloned()
        .collect();
    let removed_items: Vec<String> = current_item_keys
        .difference(&new_item_keys)
        .cloned()
        .collect();
    let modified_items: Vec<String> = new_item_keys
        .intersection(&current_item_keys)
        .filter(|key| {
            let old = current_items.get(*key).unwrap();
            let new_item = new_items.get(*key).unwrap();
            old.branch != new_item.branch
                || old.source_path != new_item.source_path
                || old.item_type != new_item.item_type
                || old.mirror != new_item.mirror
                || old.proxy != new_item.proxy
                || old.exclude_patterns != new_item.exclude_patterns
                || old.destinations != new_item.destinations
        })
        .cloned()
        .collect();

    let mut changed_settings: HashMap<String, String> = HashMap::new();
    if current.settings.default_proxy != new.settings.default_proxy {
        changed_settings.insert(
            "default_proxy".to_string(),
            new.settings.default_proxy.clone().unwrap_or_default(),
        );
    }
    if current.settings.cache_ttl_days != new.settings.cache_ttl_days {
        changed_settings.insert(
            "cache_ttl_days".to_string(),
            new.settings.cache_ttl_days.to_string(),
        );
    }
    if current.settings.db_path != new.settings.db_path {
        changed_settings.insert(
            "db_path".to_string(),
            new.settings.db_path.clone().unwrap_or_default(),
        );
    }
    if current.settings.pause_timeout_hours != new.settings.pause_timeout_hours {
        changed_settings.insert(
            "pause_timeout_hours".to_string(),
            new.settings.pause_timeout_hours.to_string(),
        );
    }
    if current.settings.git_path != new.settings.git_path {
        changed_settings.insert(
            "git_path".to_string(),
            new.settings.git_path.clone().unwrap_or_default(),
        );
    }
    if current.settings.theme != new.settings.theme {
        changed_settings.insert(
            "theme".to_string(),
            new.settings.theme.clone().unwrap_or_default(),
        );
    }
    if current.settings.language != new.settings.language {
        changed_settings.insert(
            "language".to_string(),
            new.settings.language.clone().unwrap_or_default(),
        );
    }
    if current.settings.font_size != new.settings.font_size {
        changed_settings.insert(
            "font_size".to_string(),
            new.settings.font_size.clone().unwrap_or_default(),
        );
    }
    if current.settings.log_retention_days != new.settings.log_retention_days {
        changed_settings.insert(
            "log_retention_days".to_string(),
            new.settings.log_retention_days.to_string(),
        );
    }
    if current.settings.log_retention_count != new.settings.log_retention_count {
        changed_settings.insert(
            "log_retention_count".to_string(),
            new.settings.log_retention_count.to_string(),
        );
    }
    if current.settings.log_auto_cleanup_interval != new.settings.log_auto_cleanup_interval {
        changed_settings.insert(
            "log_auto_cleanup_interval".to_string(),
            new.settings.log_auto_cleanup_interval.to_string(),
        );
    }
    if current.settings.wizard_completed != new.settings.wizard_completed {
        changed_settings.insert(
            "wizard_completed".to_string(),
            new.settings.wizard_completed.clone().unwrap_or_default(),
        );
    }
    if current.settings.listen_port != new.settings.listen_port {
        changed_settings.insert(
            "listen_port".to_string(),
            new.settings.listen_port.unwrap_or(0).to_string(),
        );
    }
    if current.settings.auto_start != new.settings.auto_start {
        changed_settings.insert(
            "auto_start".to_string(),
            new.settings.auto_start.unwrap_or(false).to_string(),
        );
    }
    if current.llm.model != new.llm.model {
        changed_settings.insert(
            "llm_model".to_string(),
            new.llm.model.clone().unwrap_or_default(),
        );
    }
    if current.llm.endpoint != new.llm.endpoint {
        changed_settings.insert(
            "llm_endpoint".to_string(),
            new.llm.endpoint.clone().unwrap_or_default(),
        );
    }
    if current.llm.api_format != new.llm.api_format {
        changed_settings.insert(
            "llm_api_format".to_string(),
            new.llm.api_format.clone().unwrap_or_default(),
        );
    }

    ConfigPreviewResult {
        added_root_directories,
        removed_root_directories,
        added_folder_groups,
        removed_folder_groups,
        added_items,
        removed_items,
        modified_items,
        changed_settings,
        preview_token: String::new(),
    }
}
