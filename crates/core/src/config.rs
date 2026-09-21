use crate::models::{ReleaseFilter, Settings};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    #[serde(rename = "schemaVersion")]
    pub schema_version: u32,
    pub settings: ConfigSettings,
    #[serde(rename = "rootDirectories")]
    pub root_directories: Vec<ConfigRootDirectory>,
    #[serde(rename = "folderGroups")]
    pub folder_groups: Vec<ConfigFolderGroup>,
    pub items: Vec<ConfigItem>,
    pub llm: ConfigLlm,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ConfigSettings {
    #[serde(rename = "defaultProxy")]
    pub default_proxy: Option<String>,
    #[serde(rename = "cacheTtlDays", default = "default_cache_ttl")]
    pub cache_ttl_days: u32,
    #[serde(rename = "dbPath")]
    pub db_path: Option<String>,
    #[serde(rename = "pauseTimeoutHours", default = "default_pause_timeout")]
    pub pause_timeout_hours: u32,
    #[serde(rename = "gitPath")]
    pub git_path: Option<String>,
    pub theme: Option<String>,
    pub language: Option<String>,
    #[serde(rename = "fontSize")]
    pub font_size: Option<String>,
    #[serde(rename = "logRetentionDays", default = "default_log_retention_days")]
    pub log_retention_days: u32,
    #[serde(rename = "logRetentionCount", default = "default_log_retention_count")]
    pub log_retention_count: u32,
    #[serde(
        rename = "logAutoCleanupInterval",
        default = "default_log_auto_cleanup_interval"
    )]
    pub log_auto_cleanup_interval: u32,
    #[serde(rename = "wizardCompleted")]
    pub wizard_completed: Option<String>,
    #[serde(rename = "listenPort")]
    pub listen_port: Option<u16>,
    #[serde(rename = "autoStart")]
    pub auto_start: Option<bool>,
}
fn default_cache_ttl() -> u32 {
    7
}
fn default_pause_timeout() -> u32 {
    24
}
fn default_log_retention_days() -> u32 {
    30
}
fn default_log_retention_count() -> u32 {
    1000
}
fn default_log_auto_cleanup_interval() -> u32 {
    300
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigRootDirectory {
    pub id: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigFolderGroup {
    #[serde(rename = "rootId")]
    pub root_id: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigItem {
    #[serde(rename = "sourceUrl")]
    pub source_url: String,
    #[serde(rename = "repoUrl")]
    pub repo_url: String,
    pub branch: String,
    #[serde(rename = "sourcePath")]
    pub source_path: String,
    #[serde(rename = "type")]
    pub item_type: String,
    pub mirror: bool,
    pub proxy: Option<String>,
    #[serde(rename = "excludePatterns", default)]
    pub exclude_patterns: Vec<String>,
    #[serde(rename = "releaseFilter", default)]
    pub release_filter: Option<ReleaseFilter>,
    pub destinations: Vec<ConfigDestination>,
    #[serde(default)]
    pub schedule: Option<ConfigSchedule>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ConfigDestination {
    #[serde(rename = "rootId")]
    pub root_id: String,
    #[serde(rename = "folderGroup")]
    pub folder_group: String,
    #[serde(rename = "destinationName")]
    pub destination_name: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigSchedule {
    pub cron: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ConfigLlm {
    #[serde(rename = "apiKey", skip_serializing)]
    pub api_key: Option<String>,
    pub model: Option<String>,
    pub endpoint: Option<String>,
    #[serde(rename = "apiFormat")]
    pub api_format: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("invalid schemaVersion: {0}, only v3 and v4 are supported")]
    InvalidVersion(u32),
    #[error("validation failed: {0}")]
    Validation(String),
    #[error("JSON parse error: {0}")]
    Json(#[from] serde_json::Error),
}

pub fn parse_config_json(
    json_str: &str,
    gitlab_instances: &[String],
) -> Result<Config, ConfigError> {
    let value: serde_json::Value = serde_json::from_str(json_str)?;
    let version = value
        .get("schemaVersion")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| ConfigError::Validation("missing schemaVersion".to_string()))?
        as u32;
    match version {
        4 => {
            let config: Config = serde_json::from_value(value)?;
            validate_config(&config, gitlab_instances)?;
            Ok(config)
        }
        3 => {
            let config = migrate_v3_to_v4(value)?;
            validate_config(&config, gitlab_instances)?;
            Ok(config)
        }
        2 => Err(ConfigError::InvalidVersion(2)),
        v => Err(ConfigError::InvalidVersion(v)),
    }
}

pub fn migrate_v3_to_v4(value: serde_json::Value) -> Result<Config, ConfigError> {
    let v3_items = value
        .get("items")
        .and_then(|v| v.as_array())
        .ok_or_else(|| ConfigError::Validation("missing items array".to_string()))?;
    let mut v4_items = Vec::new();
    for item in v3_items {
        let source_url = item.get("sourceUrl").and_then(|v| v.as_str()).unwrap_or("");
        let source_path = item
            .get("sourcePath")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let has_tree = source_url.contains("/tree/");
        let item_type = if source_path.is_empty() && !has_tree {
            "repo"
        } else {
            "directory"
        };
        let destination = ConfigDestination {
            root_id: item
                .get("rootId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            folder_group: item
                .get("folderGroup")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            destination_name: item
                .get("destinationName")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            mode: "direct".to_string(),
        };
        v4_items.push(ConfigItem {
            source_url: source_url.to_string(),
            repo_url: item
                .get("repoUrl")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            branch: if has_tree {
                item.get("branch")
                    .and_then(|v| v.as_str())
                    .unwrap_or("main")
                    .to_string()
            } else {
                String::new()
            },
            source_path: source_path.to_string(),
            item_type: item_type.to_string(),
            mirror: item
                .get("mirror")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            proxy: item.get("proxy").and_then(|v| v.as_str()).map(String::from),
            exclude_patterns: vec![],
            release_filter: None,
            destinations: vec![destination],
            schedule: None,
        });
    }
    let settings = ConfigSettings {
        default_proxy: value
            .get("settings")
            .and_then(|s| s.get("defaultProxy"))
            .and_then(|v| v.as_str())
            .map(String::from),
        cache_ttl_days: 7,
        pause_timeout_hours: 24,
        git_path: None,
        theme: None,
        ..Default::default()
    };
    let root_directories = value
        .get("rootDirectories")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value::<ConfigRootDirectory>(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    let folder_groups = value
        .get("folderGroups")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| serde_json::from_value::<ConfigFolderGroup>(v.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    let llm = ConfigLlm {
        api_key: None,
        model: value
            .get("llm")
            .and_then(|l| l.get("model"))
            .and_then(|v| v.as_str())
            .map(String::from),
        endpoint: None,
        api_format: None,
    };
    Ok(Config {
        schema_version: 4,
        settings,
        root_directories,
        folder_groups,
        items: v4_items,
        llm,
    })
}

pub fn validate_config(config: &Config, gitlab_instances: &[String]) -> Result<(), ConfigError> {
    let mut errors = Vec::new();
    for item in &config.items {
        if crate::platform::detection::detect_platform(&item.source_url, gitlab_instances).is_err()
        {
            errors.push(format!("Invalid sourceUrl: {}", item.source_url));
        }
        let has_tree = item.source_url.contains("/tree/");
        if item.item_type == "directory" && !has_tree {
            errors.push(format!(
                "Directory item missing /tree/ in sourceUrl: {}",
                item.source_url
            ));
        }
        if item.item_type == "release" && (!item.branch.is_empty() || !item.source_path.is_empty())
        {
            errors.push(format!(
                "Release item should not have branch/sourcePath: {}",
                item.source_url
            ));
        }
        let direct_count = item
            .destinations
            .iter()
            .filter(|d| d.mode == "direct")
            .count();
        if direct_count > 1 {
            errors.push(format!(
                "Item {} has multiple direct destinations",
                item.source_url
            ));
        }
        for dest in &item.destinations {
            if !["direct", "copy", "symlink"].contains(&dest.mode.as_str()) {
                errors.push(format!("Invalid destination mode: {}", dest.mode));
            }
        }
    }
    let mut dest_paths = std::collections::HashSet::new();
    for item in &config.items {
        for dest in &item.destinations {
            let path = format!(
                "{}/{}/{}",
                dest.root_id, dest.folder_group, dest.destination_name
            );
            if !dest_paths.insert(path) {
                errors.push(format!("Duplicate destination: {}", dest.destination_name));
            }
        }
    }
    for fg in &config.folder_groups {
        if fg.path.contains("/./")
            || fg.path.contains("/../")
            || fg.path.starts_with("./")
            || fg.path.starts_with("../")
        {
            errors.push(format!("Folder group path has . or .. : {}", fg.path));
        }
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(ConfigError::Validation(errors.join("; ")))
    }
}

pub fn config_to_settings(config: &Config) -> Settings {
    Settings {
        default_proxy: config.settings.default_proxy.clone(),
        cache_ttl_days: config.settings.cache_ttl_days,
        db_path: config.settings.db_path.clone(),
        pause_timeout_hours: config.settings.pause_timeout_hours,
        git_path: config.settings.git_path.clone(),
        theme: config.settings.theme.clone(),
        llm_api_key: config.llm.api_key.clone(),
        llm_model: config.llm.model.clone(),
        llm_endpoint: config.llm.endpoint.clone(),
        llm_api_format: config.llm.api_format.clone(),
        language: config.settings.language.clone(),
        font_size: config.settings.font_size.clone(),
        log_retention_days: config.settings.log_retention_days,
        log_retention_count: config.settings.log_retention_count,
        log_auto_cleanup_interval: config.settings.log_auto_cleanup_interval,
        wizard_completed: config.settings.wizard_completed.clone(),
        scheduled_checksum_action: Some("skip_mismatched".to_string()),
        listen_port: config.settings.listen_port,
        auto_start: config.settings.auto_start,
        api_quota_threshold: 5,
        disk_space_threshold_gb: 1,
        default_landing_page: None,
        runtime_config_retention_days: 14,
        custom_primary_color: None,
        custom_secondary_color: None,
        custom_background_color: None,
        max_concurrent_syncs: None,
        sync_timeout_minutes: None,
        max_retry_attempts: None,
        notif_sync_events: Some(true),
        notif_disk_warnings: Some(true),
        notif_auth_events: Some(true),
        notif_email_digest: Some(false),
        scheduler_interval_secs: None,
        anomaly_threshold_percent: 10.0,
    }
}
