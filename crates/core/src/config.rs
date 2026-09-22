use crate::models::{ReleaseFilter, Settings};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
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
    #[serde(
        rename = "exportedAt",
        skip_serializing_if = "Option::is_none",
        default
    )]
    pub exported_at: Option<String>,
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
    #[serde(rename = "scheduledChecksumAction")]
    pub scheduled_checksum_action: Option<String>,
    #[serde(rename = "apiQuotaThreshold", default = "default_api_quota_threshold")]
    pub api_quota_threshold: u32,
    #[serde(
        rename = "diskSpaceThresholdGb",
        default = "default_disk_space_threshold_gb"
    )]
    pub disk_space_threshold_gb: u64,
    #[serde(rename = "defaultLandingPage")]
    pub default_landing_page: Option<String>,
    #[serde(
        rename = "runtimeConfigRetentionDays",
        default = "default_runtime_config_retention_days"
    )]
    pub runtime_config_retention_days: u32,
    #[serde(rename = "customPrimaryColor")]
    pub custom_primary_color: Option<String>,
    #[serde(rename = "customSecondaryColor")]
    pub custom_secondary_color: Option<String>,
    #[serde(rename = "customBackgroundColor")]
    pub custom_background_color: Option<String>,
    #[serde(rename = "maxConcurrentSyncs")]
    pub max_concurrent_syncs: Option<i64>,
    #[serde(rename = "syncTimeoutMinutes")]
    pub sync_timeout_minutes: Option<i64>,
    #[serde(rename = "maxRetryAttempts")]
    pub max_retry_attempts: Option<i64>,
    #[serde(rename = "notifSyncEvents")]
    pub notif_sync_events: Option<bool>,
    #[serde(rename = "notifDiskWarnings")]
    pub notif_disk_warnings: Option<bool>,
    #[serde(rename = "notifAuthEvents")]
    pub notif_auth_events: Option<bool>,
    #[serde(rename = "notifEmailDigest")]
    pub notif_email_digest: Option<bool>,
    #[serde(rename = "schedulerIntervalSecs")]
    pub scheduler_interval_secs: Option<u32>,
    #[serde(rename = "logLevel")]
    pub log_level: Option<String>,
    #[serde(rename = "logFilePath")]
    pub log_file_path: Option<String>,
    #[serde(rename = "logRotationSizeMb")]
    pub log_rotation_size_mb: Option<u32>,
    #[serde(rename = "logRotationCount")]
    pub log_rotation_count: Option<u32>,
    #[serde(rename = "webhookUrl")]
    pub webhook_url: Option<String>,
    #[serde(rename = "webhookPayloadTemplate")]
    pub webhook_payload_template: Option<String>,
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
fn default_api_quota_threshold() -> u32 {
    5
}
fn default_disk_space_threshold_gb() -> u64 {
    1
}
fn default_runtime_config_retention_days() -> u32 {
    14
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
    #[serde(rename = "apiKey")]
    pub api_key: Option<String>,
    pub model: Option<String>,
    pub endpoint: Option<String>,
    #[serde(rename = "apiFormat")]
    pub api_format: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MergeMode {
    #[default]
    Full,
    Incremental,
}

#[derive(Debug, Clone, Default)]
pub struct GroupPresence {
    pub root_directories: bool,
    pub folder_groups: bool,
    pub items: bool,
    pub settings: bool,
    pub llm: bool,
}

impl GroupPresence {
    pub fn all_true() -> Self {
        Self {
            root_directories: true,
            folder_groups: true,
            items: true,
            settings: true,
            llm: true,
        }
    }

    pub fn detect(value: &serde_json::Value) -> Self {
        Self {
            root_directories: value.get("rootDirectories").is_some(),
            folder_groups: value.get("folderGroups").is_some(),
            items: value.get("items").is_some(),
            settings: value.get("settings").is_some(),
            llm: value.get("llm").is_some(),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("invalid schemaVersion: {0}, only v3 and v4 are supported")]
    InvalidVersion(u32),
    #[error("validation failed: {0}")]
    Validation(String),
    #[error("JSON parse error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("SSRF check failed: {0}")]
    Ssrf(String),
}

pub async fn validate_webhook_url(url: &str) -> Result<(), ConfigError> {
    if url.is_empty() {
        return Ok(());
    }

    let parsed =
        reqwest::Url::parse(url).map_err(|e| ConfigError::Ssrf(format!("Invalid URL: {}", e)))?;

    match parsed.scheme() {
        "http" | "https" => {}
        other => {
            return Err(ConfigError::Ssrf(format!(
                "URL scheme '{}' not allowed, only http/https",
                other
            )))
        }
    }

    let host = parsed
        .host_str()
        .ok_or_else(|| ConfigError::Ssrf("URL missing host".to_string()))?;

    if host == "localhost" {
        return Err(ConfigError::Ssrf("localhost is not allowed".to_string()));
    }

    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        let canonical = ip.to_canonical();
        if is_blocked_ip(&canonical) {
            return Err(ConfigError::Ssrf(format!(
                "Private/reserved IP address {} is not allowed",
                canonical
            )));
        }
        return Ok(());
    }

    let port = parsed.port_or_known_default().unwrap_or(80);
    let addr_str = format!("{}:{}", host, port);
    let resolved = tokio::net::lookup_host(&addr_str)
        .await
        .map_err(|e| ConfigError::Ssrf(format!("DNS resolution failed for {}: {}", host, e)))?;

    for socket_addr in resolved {
        let ip = socket_addr.ip().to_canonical();
        if is_blocked_ip(&ip) {
            return Err(ConfigError::Ssrf(format!(
                "Domain {} resolves to private IP {}",
                host, ip
            )));
        }
    }

    Ok(())
}

fn is_blocked_ip(ip: &std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified()
        }
        std::net::IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || (v6.octets()[0] == 0xfc || v6.octets()[0] == 0xfd)
                || (v6.octets()[0] == 0xfe && (v6.octets()[1] & 0xc0) == 0x80)
        }
    }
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

pub fn parse_config_auto(
    content: &str,
    gitlab_instances: &[String],
) -> Result<Config, ConfigError> {
    if serde_json::from_str::<serde_json::Value>(content).is_ok() {
        return parse_config_json(content, gitlab_instances);
    }
    match toml::from_str::<Config>(content) {
        Ok(config) => {
            if config.schema_version != 4 {
                return Err(ConfigError::InvalidVersion(config.schema_version));
            }
            validate_config(&config, gitlab_instances)?;
            Ok(config)
        }
        Err(_) => Err(ConfigError::Validation(
            "Content is neither valid JSON nor valid TOML".to_string(),
        )),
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
        exported_at: None,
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
    if let Some(ref git_path) = config.settings.git_path {
        if !git_path.is_empty() && !std::path::Path::new(git_path).exists() {
            errors.push(format!("gitPath does not exist: {}", git_path));
        }
    }
    if let Some(port) = config.settings.listen_port {
        if port < 1024 {
            errors.push(format!(
                "listenPort must be between 1024 and 65535, got: {}",
                port
            ));
        }
    }
    if config.settings.log_auto_cleanup_interval != 0
        && config.settings.log_auto_cleanup_interval < 60
    {
        errors.push(format!(
            "logAutoCleanupInterval must be >= 60 or == 0, got: {}",
            config.settings.log_auto_cleanup_interval
        ));
    }
    if let Some(ref proxy) = config.settings.default_proxy {
        if !proxy.is_empty()
            && !proxy.starts_with("http://")
            && !proxy.starts_with("https://")
            && !proxy.starts_with("socks5://")
        {
            errors.push(format!(
                "defaultProxy must start with http://, https://, or socks5://, got: {}",
                proxy
            ));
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
        scheduled_checksum_action: config
            .settings
            .scheduled_checksum_action
            .clone()
            .or_else(|| Some("skip_mismatched".to_string())),
        listen_port: config.settings.listen_port,
        auto_start: config.settings.auto_start,
        api_quota_threshold: config.settings.api_quota_threshold,
        disk_space_threshold_gb: config.settings.disk_space_threshold_gb,
        default_landing_page: config.settings.default_landing_page.clone(),
        runtime_config_retention_days: config.settings.runtime_config_retention_days,
        custom_primary_color: config.settings.custom_primary_color.clone(),
        custom_secondary_color: config.settings.custom_secondary_color.clone(),
        custom_background_color: config.settings.custom_background_color.clone(),
        max_concurrent_syncs: config.settings.max_concurrent_syncs,
        sync_timeout_minutes: config.settings.sync_timeout_minutes,
        max_retry_attempts: config.settings.max_retry_attempts,
        notif_sync_events: config.settings.notif_sync_events,
        notif_disk_warnings: config.settings.notif_disk_warnings,
        notif_auth_events: config.settings.notif_auth_events,
        notif_email_digest: config.settings.notif_email_digest,
        scheduler_interval_secs: config.settings.scheduler_interval_secs,
        log_level: config.settings.log_level.clone(),
        log_file_path: config.settings.log_file_path.clone(),
        log_rotation_size_mb: config.settings.log_rotation_size_mb,
        log_rotation_count: config.settings.log_rotation_count,
        webhook_url: config.settings.webhook_url.clone(),
        webhook_payload_template: config.settings.webhook_payload_template.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_config_with_settings(settings: ConfigSettings) -> Config {
        Config {
            schema_version: 4,
            settings,
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        }
    }

    #[test]
    fn config_to_settings_maps_all_fields() {
        let config = make_config_with_settings(ConfigSettings {
            log_level: Some("debug".to_string()),
            log_file_path: Some("/var/log/repoharbor.log".to_string()),
            log_rotation_size_mb: Some(50),
            log_rotation_count: Some(10),
            webhook_url: Some("https://example.com/webhook".to_string()),
            webhook_payload_template: Some("{{.Event}}".to_string()),
            ..Default::default()
        });

        let settings = config_to_settings(&config);

        assert_eq!(settings.log_level, Some("debug".to_string()));
        assert_eq!(
            settings.log_file_path,
            Some("/var/log/repoharbor.log".to_string())
        );
        assert_eq!(settings.log_rotation_size_mb, Some(50));
        assert_eq!(settings.log_rotation_count, Some(10));
        assert_eq!(
            settings.webhook_url,
            Some("https://example.com/webhook".to_string())
        );
        assert_eq!(
            settings.webhook_payload_template,
            Some("{{.Event}}".to_string())
        );
    }

    #[test]
    fn config_to_settings_maps_none_fields() {
        let config = make_config_with_settings(ConfigSettings::default());
        let settings = config_to_settings(&config);

        assert!(settings.log_level.is_none());
        assert!(settings.log_file_path.is_none());
        assert!(settings.log_rotation_size_mb.is_none());
        assert!(settings.log_rotation_count.is_none());
        assert!(settings.webhook_url.is_none());
        assert!(settings.webhook_payload_template.is_none());
    }

    #[test]
    fn config_settings_serde_roundtrip() {
        let settings = ConfigSettings {
            log_level: Some("info".to_string()),
            log_file_path: Some("/tmp/log".to_string()),
            log_rotation_size_mb: Some(20),
            log_rotation_count: Some(5),
            webhook_url: Some("https://hook.example.com".to_string()),
            webhook_payload_template: Some("template".to_string()),
            ..Default::default()
        };
        let config = make_config_with_settings(settings);
        let json = serde_json::to_string(&config).unwrap();
        let parsed: Config = serde_json::from_str(&json).unwrap();

        assert_eq!(parsed.settings.log_level, Some("info".to_string()));
        assert_eq!(parsed.settings.log_file_path, Some("/tmp/log".to_string()));
        assert_eq!(parsed.settings.log_rotation_size_mb, Some(20));
        assert_eq!(parsed.settings.log_rotation_count, Some(5));
        assert_eq!(
            parsed.settings.webhook_url,
            Some("https://hook.example.com".to_string())
        );
        assert_eq!(
            parsed.settings.webhook_payload_template,
            Some("template".to_string())
        );
    }

    #[test]
    fn config_settings_serde_camel_case_keys() {
        let config = make_config_with_settings(ConfigSettings {
            log_level: Some("warn".to_string()),
            log_file_path: Some("/var/log".to_string()),
            log_rotation_size_mb: Some(100),
            log_rotation_count: Some(3),
            webhook_url: Some("https://example.com/hook".to_string()),
            webhook_payload_template: Some("tpl".to_string()),
            ..Default::default()
        });
        let json = serde_json::to_string(&config).unwrap();

        assert!(json.contains("\"logLevel\""));
        assert!(json.contains("\"logFilePath\""));
        assert!(json.contains("\"logRotationSizeMb\""));
        assert!(json.contains("\"logRotationCount\""));
        assert!(json.contains("\"webhookUrl\""));
        assert!(json.contains("\"webhookPayloadTemplate\""));
    }

    #[tokio::test]
    async fn validate_webhook_url_rejects_private_ipv4() {
        assert!(validate_webhook_url("http://10.0.0.1/webhook")
            .await
            .is_err());
        assert!(validate_webhook_url("http://172.16.0.1/webhook")
            .await
            .is_err());
        assert!(validate_webhook_url("http://192.168.1.1/webhook")
            .await
            .is_err());
        assert!(validate_webhook_url("http://127.0.0.1/webhook")
            .await
            .is_err());
        assert!(validate_webhook_url("http://0.0.0.0/webhook")
            .await
            .is_err());
        assert!(validate_webhook_url("http://169.254.1.1/webhook")
            .await
            .is_err());
    }

    #[tokio::test]
    async fn validate_webhook_url_rejects_private_ipv6() {
        assert!(validate_webhook_url("http://[::1]/webhook").await.is_err());
        assert!(validate_webhook_url("http://[fc00::1]/webhook")
            .await
            .is_err());
        assert!(validate_webhook_url("http://[fe80::1]/webhook")
            .await
            .is_err());
        assert!(validate_webhook_url("http://[::]/webhook").await.is_err());
    }

    #[tokio::test]
    async fn validate_webhook_url_rejects_localhost() {
        assert!(validate_webhook_url("http://localhost/webhook")
            .await
            .is_err());
    }

    #[tokio::test]
    async fn validate_webhook_url_allows_public_url() {
        assert!(validate_webhook_url("https://example.com/webhook")
            .await
            .is_ok());
        assert!(validate_webhook_url("http://example.com/webhook")
            .await
            .is_ok());
    }

    #[tokio::test]
    async fn validate_webhook_url_skips_empty() {
        assert!(validate_webhook_url("").await.is_ok());
    }

    #[tokio::test]
    async fn validate_webhook_url_rejects_invalid_scheme() {
        assert!(validate_webhook_url("ftp://example.com/webhook")
            .await
            .is_err());
    }

    #[test]
    fn parse_config_auto_detects_json() {
        let json = r#"{
            "schemaVersion": 4,
            "settings": {},
            "rootDirectories": [],
            "folderGroups": [],
            "items": [],
            "llm": {}
        }"#;
        let result = parse_config_auto(json, &[]);
        assert!(result.is_ok(), "JSON should be detected: {:?}", result);
        let config = result.unwrap();
        assert_eq!(config.schema_version, 4);
    }

    #[test]
    fn parse_config_auto_detects_toml() {
        let toml = r#"
schemaVersion = 4
rootDirectories = []
folderGroups = []
items = []
[settings]
[llm]
"#;
        let result = parse_config_auto(toml, &[]);
        assert!(result.is_ok(), "TOML should be detected: {:?}", result);
        let config = result.unwrap();
        assert_eq!(config.schema_version, 4);
    }

    #[test]
    fn parse_config_auto_detects_toml_with_items() {
        let toml = r#"
schemaVersion = 4
[[rootDirectories]]
id = "test"
path = "/test"
[[folderGroups]]
rootId = "test"
path = "/test/sub"
[[items]]
sourceUrl = "https://github.com/test/repo"
repoUrl = "https://github.com/test/repo"
branch = "main"
sourcePath = ""
type = "repo"
mirror = false
excludePatterns = []
destinations = []
[settings]
[llm]
"#;
        let result = parse_config_auto(toml, &[]);
        assert!(result.is_ok(), "TOML should be detected: {:?}", result);
        let config = result.unwrap();
        assert_eq!(config.schema_version, 4);
        assert_eq!(config.root_directories.len(), 1);
        assert_eq!(config.folder_groups.len(), 1);
        assert_eq!(config.items.len(), 1);
    }

    #[test]
    fn parse_config_auto_rejects_unknown_format() {
        let garbage = "this is neither JSON nor TOML";
        let result = parse_config_auto(garbage, &[]);
        assert!(result.is_err(), "Unknown format should be rejected");
    }
}
