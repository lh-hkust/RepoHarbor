use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{extract::State, Json};
use repoharbor_core::config::{parse_config_json, Config, ConfigError};
use serde::Deserialize;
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
) -> Result<Json<serde_json::Value>, ApiError> {
    let config = parse_config_json(&body.json, &state.gitlab_instances).map_err(|e| match e {
        ConfigError::InvalidVersion(v) => {
            ApiError::BadRequest(format!("Unsupported schemaVersion: {}", v))
        }
        ConfigError::Validation(m) => ApiError::BadRequest(m),
        ConfigError::Json(e) => ApiError::BadRequest(format!("JSON parse error: {}", e)),
    })?;

    let timestamp = chrono::Utc::now().format("%Y%m%d_%H%M%S");
    let backup_file = state
        .data_dir
        .join(format!("config-backup-{}.json", timestamp));
    let current_config = state.config_repo.export_config().await?;
    let backup_json = serde_json::to_string_pretty(&current_config)
        .map_err(|e| ApiError::Internal(format!("Failed to serialize backup: {}", e)))?;
    std::fs::write(&backup_file, backup_json).map_err(|e| {
        ApiError::Internal(format!(
            "Failed to write backup to {}: {}",
            backup_file.display(),
            e
        ))
    })?;

    state.config_repo.import_config(&config).await?;
    Ok(Json(serde_json::json!({
        "status": "ok",
        "backup": backup_file.to_string_lossy().to_string()
    })))
}

pub async fn export_config(State(state): State<Arc<AppState>>) -> Result<Json<Config>, ApiError> {
    Ok(Json(state.config_repo.export_config().await?))
}

pub async fn preview_config(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ImportBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let incoming = parse_config_json(&body.json, &state.gitlab_instances).map_err(|e| match e {
        ConfigError::InvalidVersion(v) => {
            ApiError::BadRequest(format!("Unsupported schemaVersion: {}", v))
        }
        ConfigError::Validation(m) => ApiError::BadRequest(m),
        ConfigError::Json(e) => ApiError::BadRequest(format!("JSON parse error: {}", e)),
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
        diff.insert(
            "items".to_string(),
            serde_json::json!({
                "added": incoming_arr.len().saturating_sub(current_arr.len()),
                "removed": current_arr.len().saturating_sub(incoming_arr.len()),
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
        diff.insert(
            "rootDirectories".to_string(),
            serde_json::json!({
                "added": incoming_arr.len().saturating_sub(current_arr.len()),
                "removed": current_arr.len().saturating_sub(incoming_arr.len()),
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
        diff.insert(
            "folderGroups".to_string(),
            serde_json::json!({
                "added": incoming_arr.len().saturating_sub(current_arr.len()),
                "removed": current_arr.len().saturating_sub(incoming_arr.len()),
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
