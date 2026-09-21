use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{extract::State, Json};
use repoharbor_core::config::{parse_config_json, Config, ConfigError};
use repoharbor_core::models::Settings;
use sea_orm::TransactionTrait;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct ImportBody {
    pub json: String,
}

pub async fn get_config(State(state): State<Arc<AppState>>) -> Result<Json<Config>, ApiError> {
    Ok(Json(state.config_repo.export_config().await?))
}

pub async fn import_config(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ImportBody>,
) -> Result<Json<ConfigPreviewResult>, ApiError> {
    let new_config =
        parse_config_json(&body.json, &state.gitlab_instances).map_err(|e| match e {
            ConfigError::InvalidVersion(v) => {
                ApiError::BadRequest(format!("Unsupported schemaVersion: {}", v))
            }
            ConfigError::Validation(m) => ApiError::BadRequest(m),
            ConfigError::Json(e) => ApiError::BadRequest(format!("JSON parse error: {}", e)),
        })?;
    validate_config_settings(&new_config)?;
    let current = state.config_repo.export_config().await?;
    let preview = compute_config_diff(&current, &new_config);
    Ok(Json(preview))
}

pub async fn import_config_apply(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ImportBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let config = parse_config_json(&body.json, &state.gitlab_instances).map_err(|e| match e {
        ConfigError::InvalidVersion(v) => {
            ApiError::BadRequest(format!("Unsupported schemaVersion: {}", v))
        }
        ConfigError::Validation(m) => ApiError::BadRequest(m),
        ConfigError::Json(e) => ApiError::BadRequest(format!("JSON parse error: {}", e)),
    })?;
    validate_config_settings(&config)?;
    let config_repo = state.config_repo.clone();
    let db = state.db.clone();
    db.transaction::<_, _, repoharbor_core::error::DbError>(|txn| {
        Box::pin(async move { config_repo.import_config_in_transaction(&config, txn).await })
    })
    .await
    .map_err(|e| ApiError::Internal(e.to_string()))?;

    let all = state.settings_repo.get_all().await?;
    {
        let mut settings = state.settings.write().unwrap_or_else(|e| e.into_inner());
        *settings = Settings::from_map(&all);
    }

    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn export_config(State(state): State<Arc<AppState>>) -> Result<Json<Config>, ApiError> {
    Ok(Json(state.config_repo.export_config().await?))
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
    }
}
