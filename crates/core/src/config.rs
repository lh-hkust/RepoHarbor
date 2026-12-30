use crate::models::{ReleaseFilter, Settings};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    #[serde(rename = "schemaVersion")]
    pub schema_version: u32,
    pub settings: ConfigSettings,
    #[serde(rename = "rootDirectories", default)]
    pub root_directories: Vec<ConfigRootDirectory>,
    #[serde(rename = "folderGroups", default)]
    pub folder_groups: Vec<ConfigFolderGroup>,
    #[serde(default)]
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
    #[serde(rename = "maxConcurrentReleaseSyncs")]
    pub max_concurrent_release_syncs: Option<i64>,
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
    #[serde(
        rename = "anomalyThresholdPercent",
        default = "default_anomaly_threshold"
    )]
    pub anomaly_threshold_percent: f64,
    #[serde(
        rename = "massDeletionThresholdPercent",
        default = "default_mass_deletion_threshold"
    )]
    pub mass_deletion_threshold_percent: u32,
}
fn default_cache_ttl() -> u32 {
    crate::models::Settings::default().cache_ttl_days
}
fn default_pause_timeout() -> u32 {
    crate::models::Settings::default().pause_timeout_hours
}
fn default_log_retention_days() -> u32 {
    crate::models::Settings::default().log_retention_days
}
fn default_log_retention_count() -> u32 {
    crate::models::Settings::default().log_retention_count
}
fn default_log_auto_cleanup_interval() -> u32 {
    crate::models::Settings::default().log_auto_cleanup_interval
}
fn default_api_quota_threshold() -> u32 {
    crate::models::Settings::default().api_quota_threshold
}
fn default_disk_space_threshold_gb() -> u64 {
    crate::models::Settings::default().disk_space_threshold_gb
}
fn default_runtime_config_retention_days() -> u32 {
    crate::models::Settings::default().runtime_config_retention_days
}
fn default_anomaly_threshold() -> f64 {
    crate::models::Settings::default().anomaly_threshold_percent
}
fn default_mass_deletion_threshold() -> u32 {
    crate::models::Settings::default().mass_deletion_threshold_percent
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
    Skip,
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

    let host_trimmed = host.trim_end_matches('.');

    if is_localhost_host(host_trimmed) {
        return Err(ConfigError::Ssrf(format!(
            "localhost is not allowed: {}",
            host
        )));
    }

    if let Ok(ip) = host_trimmed.parse::<std::net::IpAddr>() {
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
    let addr_str = format!("{}:{}", host_trimmed, port);
    let resolved = tokio::net::lookup_host(&addr_str)
        .await
        .map_err(|e| ConfigError::Ssrf(format!("DNS resolution failed for {}: {}", host, e)))?;

    let mut resolved_ips: Vec<std::net::IpAddr> = Vec::new();
    for socket_addr in resolved {
        let ip = socket_addr.ip().to_canonical();
        if is_blocked_ip(&ip) {
            return Err(ConfigError::Ssrf(format!(
                "Domain {} resolves to private IP {}",
                host, ip
            )));
        }
        resolved_ips.push(ip);
    }

    if resolved_ips.is_empty() {
        return Err(ConfigError::Ssrf(format!(
            "DNS resolution returned no addresses for {}",
            host
        )));
    }

    let second_resolved = tokio::net::lookup_host(&addr_str).await.map_err(|e| {
        ConfigError::Ssrf(format!("DNS rebinding check failed for {}: {}", host, e))
    })?;
    for socket_addr in second_resolved {
        let ip = socket_addr.ip().to_canonical();
        if is_blocked_ip(&ip) {
            return Err(ConfigError::Ssrf(format!(
                "Domain {} resolves to private IP {} on second resolution (possible DNS rebinding)",
                host, ip
            )));
        }
    }

    tracing::debug!(
        host = %host,
        resolved_ips = ?resolved_ips,
        "validate_webhook_url: DNS resolved and rebinding check passed"
    );

    Ok(())
}

fn is_localhost_host(host: &str) -> bool {
    matches!(
        host,
        "localhost" | "127.0.0.1" | "0.0.0.0" | "::1" | "[::1]" | "localhost.localdomain"
    ) || host.starts_with("127.")
}

fn is_blocked_ip(ip: &std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            let octets = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_documentation()
                || (octets[0] == 192 && octets[1] == 0 && octets[2] == 2)
        }
        std::net::IpAddr::V6(v6) => {
            let octets = v6.octets();
            v6.is_loopback()
                || v6.is_unspecified()
                || (octets[0] == 0xfc || octets[0] == 0xfd)
                || (octets[0] == 0xfe && (octets[1] & 0xc0) == 0x80)
                || (octets[0] == 0x20
                    && octets[1] == 0x01
                    && octets[2] == 0x0d
                    && octets[3] == 0xb8)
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
        let v3_type = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let item_type = if v3_type == "release" {
            "release"
        } else if source_path.is_empty() && !has_tree {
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
                    .filter(|s| !s.is_empty())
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
            exclude_patterns: item
                .get("excludePatterns")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default(),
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
    if config.schema_version != 4 {
        errors.push(format!(
            "Unsupported schema version: {} (expected 4)",
            config.schema_version
        ));
    }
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
        if item.item_type == "release"
            && (!item.branch.trim().is_empty() || !item.source_path.trim().is_empty())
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
        if has_path_traversal(&fg.path) {
            errors.push(format!(
                "Folder group path has traversal pattern: {}",
                fg.path
            ));
        }
    }
    if let Some(port) = config.settings.listen_port {
        let port_val = port as u32;
        if !(1024..=65535).contains(&port_val) {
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
    if let Some(ref webhook_url) = config.settings.webhook_url {
        if !webhook_url.is_empty() {
            if let Err(e) = validate_webhook_url_sync(webhook_url) {
                errors.push(format!("Invalid webhookUrl: {}", e));
            }
        }
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(ConfigError::Validation(errors.join("; ")))
    }
}

fn has_path_traversal(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let decoded = percent_decode(path);
    decoded.contains("/./")
        || decoded.contains("/../")
        || decoded.contains("\\..\\")
        || decoded.contains("\\.\\")
        || decoded.starts_with("./")
        || decoded.starts_with("../")
        || decoded.starts_with(".\\")
        || decoded.starts_with("..\\")
        || lower.contains("..%2f")
        || lower.contains("..%5c")
        || lower.contains("%2e%2e%2f")
        || lower.contains("%2e%2e%5c")
        || lower.contains("%2e%2e/")
        || lower.contains("%2e%2e\\")
}

fn percent_decode(input: &str) -> String {
    let mut result = Vec::new();
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = hex_val(bytes[i + 1]);
            let lo = hex_val(bytes[i + 2]);
            if let (Some(h), Some(l)) = (hi, lo) {
                result.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        result.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&result).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn validate_webhook_url_sync(url: &str) -> Result<(), ConfigError> {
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

    let host_trimmed = host.trim_end_matches('.');

    if is_localhost_host(host_trimmed) {
        return Err(ConfigError::Ssrf(format!(
            "localhost is not allowed: {}",
            host
        )));
    }

    if let Ok(ip) = host_trimmed.parse::<std::net::IpAddr>() {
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
    let addr_str = format!("{}:{}", host_trimmed, port);
    use std::net::ToSocketAddrs;
    let resolved = addr_str
        .to_socket_addrs()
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

pub fn validate_git_path_exists(git_path: &str) -> bool {
    !git_path.is_empty() && std::path::Path::new(git_path).exists()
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
        scheduled_checksum_action: config.settings.scheduled_checksum_action.clone(),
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
        anomaly_threshold_percent: config.settings.anomaly_threshold_percent,
        mass_deletion_threshold_percent: config.settings.mass_deletion_threshold_percent,
        max_concurrent_release_syncs: config.settings.max_concurrent_release_syncs,
        cache_dir_path: None,
        cache_cleanup_interval: 0,
        last_cache_cleanup: None,
        open_browser_on_tray_fail: Some(true),
        default_sync_frequency: None,
        sync_item_editor_mode: None,
        // Fleet (collections) settings are runtime KV keys, never part of the
        // configuration export/import (D3), so the conversion yields the
        // documented defaults (collections design §3.4).
        collection_removal_behavior: "remove_only".to_string(),
        collection_panel_visible: true,
        collection_filter_recursive: true,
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
    async fn ssrf_rejects_all_private_addresses() {
        let private_urls = [
            "http://0.0.0.0/webhook",
            "http://10.0.0.1/webhook",
            "http://172.16.0.1/webhook",
            "http://192.168.1.1/webhook",
            "http://127.0.0.1/webhook",
            "http://169.254.1.1/webhook",
            "http://[::1]/webhook",
            "http://[fc00::1]/webhook",
            "http://[fe80::1]/webhook",
            "http://[::]/webhook",
            "http://[::ffff:127.0.0.1]/webhook",
        ];
        for url in private_urls {
            assert!(
                validate_webhook_url(url).await.is_err(),
                "SSRF check should reject private address: {}",
                url
            );
        }
    }

    #[tokio::test]
    async fn validate_webhook_url_rejects_localhost() {
        assert!(validate_webhook_url("http://localhost/webhook")
            .await
            .is_err());
    }

    #[tokio::test]
    async fn validate_webhook_url_allows_public_ip() {
        assert!(validate_webhook_url("http://8.8.8.8/webhook").await.is_ok());
        assert!(validate_webhook_url("https://1.1.1.1/webhook")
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

    #[test]
    fn validate_config_rejects_invalid_source_url() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![ConfigItem {
                source_url: "not-a-valid-url".to_string(),
                repo_url: "not-a-valid-url".to_string(),
                branch: String::new(),
                source_path: String::new(),
                item_type: "repo".to_string(),
                mirror: false,
                proxy: None,
                exclude_patterns: vec![],
                release_filter: None,
                destinations: vec![],
                schedule: None,
            }],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("Invalid sourceUrl"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_directory_without_tree() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![ConfigItem {
                source_url: "https://github.com/test/repo".to_string(),
                repo_url: "https://github.com/test/repo".to_string(),
                branch: String::new(),
                source_path: String::new(),
                item_type: "directory".to_string(),
                mirror: false,
                proxy: None,
                exclude_patterns: vec![],
                release_filter: None,
                destinations: vec![],
                schedule: None,
            }],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("/tree/"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_release_with_branch() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![ConfigItem {
                source_url: "https://github.com/test/repo".to_string(),
                repo_url: "https://github.com/test/repo".to_string(),
                branch: "main".to_string(),
                source_path: String::new(),
                item_type: "release".to_string(),
                mirror: false,
                proxy: None,
                exclude_patterns: vec![],
                release_filter: None,
                destinations: vec![],
                schedule: None,
            }],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("Release item should not have"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_multiple_direct_destinations() {
        let dest = ConfigDestination {
            root_id: "r1".to_string(),
            folder_group: "fg1".to_string(),
            destination_name: "dest1".to_string(),
            mode: "direct".to_string(),
        };
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![ConfigItem {
                source_url: "https://github.com/test/repo".to_string(),
                repo_url: "https://github.com/test/repo".to_string(),
                branch: String::new(),
                source_path: String::new(),
                item_type: "repo".to_string(),
                mirror: false,
                proxy: None,
                exclude_patterns: vec![],
                release_filter: None,
                destinations: vec![dest.clone(), dest.clone()],
                schedule: None,
            }],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("multiple direct destinations"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_invalid_destination_mode() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![ConfigItem {
                source_url: "https://github.com/test/repo".to_string(),
                repo_url: "https://github.com/test/repo".to_string(),
                branch: String::new(),
                source_path: String::new(),
                item_type: "repo".to_string(),
                mirror: false,
                proxy: None,
                exclude_patterns: vec![],
                release_filter: None,
                destinations: vec![ConfigDestination {
                    root_id: "r1".to_string(),
                    folder_group: "fg1".to_string(),
                    destination_name: "dest1".to_string(),
                    mode: "invalid_mode".to_string(),
                }],
                schedule: None,
            }],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("Invalid destination mode"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_duplicate_destination() {
        let dest = ConfigDestination {
            root_id: "r1".to_string(),
            folder_group: "fg1".to_string(),
            destination_name: "same_name".to_string(),
            mode: "direct".to_string(),
        };
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![
                ConfigItem {
                    source_url: "https://github.com/test/repo1".to_string(),
                    repo_url: "https://github.com/test/repo1".to_string(),
                    branch: String::new(),
                    source_path: String::new(),
                    item_type: "repo".to_string(),
                    mirror: false,
                    proxy: None,
                    exclude_patterns: vec![],
                    release_filter: None,
                    destinations: vec![dest.clone()],
                    schedule: None,
                },
                ConfigItem {
                    source_url: "https://github.com/test/repo2".to_string(),
                    repo_url: "https://github.com/test/repo2".to_string(),
                    branch: String::new(),
                    source_path: String::new(),
                    item_type: "repo".to_string(),
                    mirror: false,
                    proxy: None,
                    exclude_patterns: vec![],
                    release_filter: None,
                    destinations: vec![dest.clone()],
                    schedule: None,
                },
            ],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("Duplicate destination"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_path_traversal_in_folder_group() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![ConfigFolderGroup {
                root_id: "r1".to_string(),
                path: "../../../etc/passwd".to_string(),
            }],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("traversal"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_low_listen_port() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings {
                listen_port: Some(80),
                ..Default::default()
            },
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("listenPort"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_low_log_auto_cleanup_interval() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings {
                log_auto_cleanup_interval: 30,
                ..Default::default()
            },
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("logAutoCleanupInterval"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_invalid_default_proxy_scheme() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings {
                default_proxy: Some("ftp://proxy.example.com".to_string()),
                ..Default::default()
            },
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("defaultProxy"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_ssrf_webhook_url() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings {
                webhook_url: Some("http://127.0.0.1/webhook".to_string()),
                ..Default::default()
            },
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        let err = result.unwrap_err();
        match err {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("webhookUrl"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_accepts_valid_config() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings {
                listen_port: Some(8080),
                default_proxy: Some("http://proxy.example.com:8080".to_string()),
                ..Default::default()
            },
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(
            result.is_ok(),
            "valid config should pass: {:?}",
            result.err()
        );
    }

    #[test]
    fn migrate_v3_to_v4_maps_fields_correctly() {
        let v3 = serde_json::json!({
            "schemaVersion": 3,
            "settings": {
                "defaultProxy": "http://proxy.example.com:8080"
            },
            "rootDirectories": [
                {"id": "root-1", "path": "/data/mirror"}
            ],
            "folderGroups": [
                {"rootId": "root-1", "path": "/data/mirror/sub"}
            ],
            "items": [
                {
                    "sourceUrl": "https://github.com/test/repo",
                    "repoUrl": "https://github.com/test/repo",
                    "branch": "main",
                    "sourcePath": "",
                    "mirror": false,
                    "proxy": "http://proxy.example.com:8080",
                    "excludePatterns": ["*.tmp"],
                    "rootId": "root-1",
                    "folderGroup": "/data/mirror/sub",
                    "destinationName": "dest1"
                }
            ],
            "llm": {
                "model": "gpt-4"
            }
        });

        let config = migrate_v3_to_v4(v3).expect("migration should succeed");

        assert_eq!(config.schema_version, 4);

        assert_eq!(
            config.settings.default_proxy.as_deref(),
            Some("http://proxy.example.com:8080")
        );
        assert_eq!(config.settings.cache_ttl_days, 7);
        assert_eq!(config.settings.pause_timeout_hours, 24);

        assert_eq!(config.root_directories.len(), 1);
        assert_eq!(config.root_directories[0].id, "root-1");
        assert_eq!(config.root_directories[0].path, "/data/mirror");

        assert_eq!(config.folder_groups.len(), 1);
        assert_eq!(config.folder_groups[0].root_id, "root-1");
        assert_eq!(config.folder_groups[0].path, "/data/mirror/sub");

        assert_eq!(config.items.len(), 1);
        let item = &config.items[0];
        assert_eq!(item.source_url, "https://github.com/test/repo");
        assert_eq!(item.repo_url, "https://github.com/test/repo");
        assert_eq!(item.item_type, "repo");
        assert!(!item.mirror);
        assert_eq!(item.proxy.as_deref(), Some("http://proxy.example.com:8080"));
        assert_eq!(item.exclude_patterns, vec!["*.tmp"]);
        assert_eq!(item.destinations.len(), 1);
        assert_eq!(item.destinations[0].root_id, "root-1");
        assert_eq!(item.destinations[0].folder_group, "/data/mirror/sub");
        assert_eq!(item.destinations[0].destination_name, "dest1");
        assert_eq!(item.destinations[0].mode, "direct");

        assert_eq!(config.llm.model.as_deref(), Some("gpt-4"));
        assert!(config.llm.endpoint.is_none());
        assert!(config.llm.api_key.is_none());
    }

    #[test]
    fn migrate_v3_to_v4_directory_item_with_tree() {
        let v3 = serde_json::json!({
            "schemaVersion": 3,
            "settings": {},
            "rootDirectories": [],
            "folderGroups": [],
            "items": [
                {
                    "sourceUrl": "https://github.com/test/repo/tree/develop/src",
                    "repoUrl": "https://github.com/test/repo",
                    "branch": "",
                    "sourcePath": "src",
                    "mirror": false,
                    "excludePatterns": [],
                    "rootId": "r1",
                    "folderGroup": "fg1",
                    "destinationName": "dest1"
                }
            ],
            "llm": {}
        });

        let config = migrate_v3_to_v4(v3).expect("migration should succeed");
        assert_eq!(config.items.len(), 1);
        assert_eq!(config.items[0].item_type, "directory");
        assert_eq!(config.items[0].branch, "main");
        assert_eq!(config.items[0].source_path, "src");
    }

    #[test]
    fn migrate_v3_to_v4_missing_items_errors() {
        let v3 = serde_json::json!({
            "schemaVersion": 3,
            "settings": {}
        });
        let result = migrate_v3_to_v4(v3);
        assert!(result.is_err());
    }

    #[test]
    fn has_path_traversal_detects_dot_dot_slash() {
        assert!(has_path_traversal("../../../etc/passwd"));
        assert!(has_path_traversal("/safe/../unsafe"));
        assert!(has_path_traversal("..%2fetc%2fpasswd"));
        assert!(has_path_traversal("..%5cetc"));
        assert!(!has_path_traversal("/safe/path"));
        assert!(!has_path_traversal("normal/subdir"));
    }

    #[test]
    fn config_to_settings_maps_additional_fields() {
        let config = make_config_with_settings(ConfigSettings {
            cache_ttl_days: 14,
            pause_timeout_hours: 48,
            listen_port: Some(9090),
            auto_start: Some(true),
            api_quota_threshold: 90,
            disk_space_threshold_gb: 5,
            default_landing_page: Some("settings".to_string()),
            max_concurrent_syncs: Some(8),
            sync_timeout_minutes: Some(120),
            max_retry_attempts: Some(5),
            scheduler_interval_secs: Some(60),
            log_retention_days: 60,
            log_retention_count: 500,
            custom_primary_color: Some("#ff0000".to_string()),
            custom_secondary_color: Some("#00ff00".to_string()),
            custom_background_color: Some("#000000".to_string()),
            ..Default::default()
        });

        let settings = config_to_settings(&config);

        assert_eq!(settings.cache_ttl_days, 14);
        assert_eq!(settings.pause_timeout_hours, 48);
        assert_eq!(settings.listen_port, Some(9090));
        assert_eq!(settings.auto_start, Some(true));
        assert_eq!(settings.api_quota_threshold, 90);
        assert_eq!(settings.disk_space_threshold_gb, 5);
        assert_eq!(settings.default_landing_page.as_deref(), Some("settings"));
        assert_eq!(settings.max_concurrent_syncs, Some(8));
        assert_eq!(settings.sync_timeout_minutes, Some(120));
        assert_eq!(settings.max_retry_attempts, Some(5));
        assert_eq!(settings.scheduler_interval_secs, Some(60));
        assert_eq!(settings.log_retention_days, 60);
        assert_eq!(settings.log_retention_count, 500);
        assert_eq!(settings.custom_primary_color.as_deref(), Some("#ff0000"));
        assert_eq!(settings.custom_secondary_color.as_deref(), Some("#00ff00"));
        assert_eq!(settings.custom_background_color.as_deref(), Some("#000000"));
    }

    #[test]
    fn validate_config_rejects_high_listen_port() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings {
                listen_port: Some(0),
                ..Default::default()
            },
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
        match result.unwrap_err() {
            ConfigError::Validation(msg) => {
                assert!(msg.contains("listenPort"), "msg: {}", msg);
            }
            other => panic!("expected Validation error, got: {:?}", other),
        }
    }

    #[test]
    fn validate_config_rejects_empty_source_url() {
        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![ConfigItem {
                source_url: String::new(),
                repo_url: String::new(),
                branch: String::new(),
                source_path: String::new(),
                item_type: "repo".to_string(),
                mirror: false,
                proxy: None,
                exclude_patterns: vec![],
                release_filter: None,
                destinations: vec![],
                schedule: None,
            }],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
    }

    #[test]
    fn validate_config_rejects_unsupported_schema_version() {
        let config = Config {
            schema_version: 99,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };
        let result = validate_config(&config, &[]);
        assert!(result.is_err());
    }

    #[test]
    fn migrate_v3_to_v4_preserves_exclude_patterns() {
        let v3 = serde_json::json!({
            "schemaVersion": 3,
            "settings": {},
            "rootDirectories": [],
            "folderGroups": [],
            "items": [
                {
                    "sourceUrl": "https://github.com/test/repo",
                    "repoUrl": "https://github.com/test/repo",
                    "branch": "main",
                    "sourcePath": "",
                    "mirror": false,
                    "excludePatterns": ["*.tmp", "*.log", "build/"],
                    "rootId": "r1",
                    "folderGroup": "fg1",
                    "destinationName": "dest1"
                }
            ],
            "llm": {}
        });

        let config = migrate_v3_to_v4(v3).expect("migration should succeed");
        assert_eq!(config.items.len(), 1);
        assert_eq!(
            config.items[0].exclude_patterns,
            vec!["*.tmp", "*.log", "build/"]
        );
    }

    #[test]
    fn migrate_v3_to_v4_release_item_no_branch() {
        let v3 = serde_json::json!({
            "schemaVersion": 3,
            "settings": {},
            "rootDirectories": [],
            "folderGroups": [],
            "items": [
                {
                    "sourceUrl": "https://github.com/test/repo",
                    "repoUrl": "https://github.com/test/repo",
                    "branch": "",
                    "sourcePath": "",
                    "mirror": false,
                    "excludePatterns": [],
                    "type": "release",
                    "rootId": "r1",
                    "folderGroup": "fg1",
                    "destinationName": "dest1"
                }
            ],
            "llm": {}
        });

        let config = migrate_v3_to_v4(v3).expect("migration should succeed");
        assert_eq!(config.items.len(), 1);
        assert_eq!(config.items[0].item_type, "release");
        assert!(config.items[0].branch.is_empty());
    }

    #[test]
    fn config_to_settings_maps_notification_fields() {
        let config = make_config_with_settings(ConfigSettings {
            notif_sync_events: Some(true),
            notif_disk_warnings: Some(false),
            notif_auth_events: Some(true),
            notif_email_digest: Some(false),
            runtime_config_retention_days: 14,
            anomaly_threshold_percent: 50.0,
            mass_deletion_threshold_percent: 75,
            ..Default::default()
        });

        let settings = config_to_settings(&config);

        assert_eq!(settings.notif_sync_events, Some(true));
        assert_eq!(settings.notif_disk_warnings, Some(false));
        assert_eq!(settings.notif_auth_events, Some(true));
        assert_eq!(settings.notif_email_digest, Some(false));
        assert_eq!(settings.runtime_config_retention_days, 14);
        assert_eq!(settings.anomaly_threshold_percent, 50.0);
        assert_eq!(settings.mass_deletion_threshold_percent, 75);
    }

    #[test]
    fn validate_webhook_url_sync_rejects_localhost_variants() {
        assert!(validate_webhook_url_sync("http://localhost./webhook").is_err());
        assert!(validate_webhook_url_sync("http://localhost/webhook").is_err());
    }

    #[test]
    fn validate_webhook_url_sync_rejects_non_http_scheme() {
        assert!(validate_webhook_url_sync("gopher://example.com").is_err());
        assert!(validate_webhook_url_sync("file:///etc/passwd").is_err());
    }

    #[test]
    fn validate_webhook_url_sync_accepts_empty() {
        assert!(validate_webhook_url_sync("").is_ok());
    }

    #[test]
    fn validate_webhook_url_sync_accepts_public_ip() {
        assert!(validate_webhook_url_sync("http://8.8.8.8/webhook").is_ok());
        assert!(validate_webhook_url_sync("https://1.1.1.1/hook").is_ok());
    }

    #[test]
    fn has_path_traversal_detects_backslash_variants() {
        assert!(has_path_traversal("..\\..\\windows"));
        assert!(has_path_traversal("%2e%2e/"));
        assert!(has_path_traversal("%2e%2e\\"));
    }

    #[test]
    fn has_path_traversal_rejects_safe_paths() {
        assert!(!has_path_traversal("/data/mirror/repo"));
        assert!(!has_path_traversal("repo/branch/main"));
        assert!(!has_path_traversal("/a/b/c"));
    }

    #[test]
    fn validate_webhook_url_sync_rejects_ipv4_mapped_ipv6() {
        assert!(validate_webhook_url_sync("http://[::ffff:127.0.0.1]/webhook").is_err());
        assert!(validate_webhook_url_sync("http://[::ffff:10.0.0.1]/webhook").is_err());
    }

    #[test]
    fn validate_webhook_url_sync_rejects_ipv6_ula() {
        assert!(validate_webhook_url_sync("http://[fc00::1]/webhook").is_err());
        assert!(validate_webhook_url_sync("http://[fd12:3456::1]/webhook").is_err());
    }

    #[test]
    fn validate_webhook_url_sync_rejects_ipv6_link_local() {
        assert!(validate_webhook_url_sync("http://[fe80::1]/webhook").is_err());
    }

    #[test]
    fn validate_webhook_url_sync_rejects_broadcast_address() {
        assert!(validate_webhook_url_sync("http://255.255.255.255/webhook").is_err());
    }

    #[test]
    fn validate_webhook_url_sync_rejects_zero_address() {
        assert!(validate_webhook_url_sync("http://0.0.0.0/webhook").is_err());
    }

    #[test]
    fn validate_webhook_url_sync_accepts_https_with_port() {
        assert!(validate_webhook_url_sync("https://8.8.8.8:8443/webhook").is_ok());
    }

    #[test]
    fn redact_credentials_removes_webhook_url() {
        use crate::utils::redact_credentials;
        let url = "https://user:secret@example.com/webhook";
        let redacted = redact_credentials(url);
        assert!(
            !redacted.contains("user:secret"),
            "credentials should be redacted from webhook URL"
        );
        assert!(
            redacted.contains("***@"),
            "redacted URL should contain ***@ placeholder"
        );
        assert!(
            redacted.contains("example.com/webhook"),
            "non-credential part should be preserved"
        );
    }

    #[test]
    fn redact_credentials_removes_llm_api_key() {
        use crate::utils::redact_credentials;
        let url = "https://api-key:sk-secret@openai.com/v1/chat";
        let redacted = redact_credentials(url);
        assert!(
            !redacted.contains("sk-secret"),
            "API key should be redacted"
        );
        assert!(
            redacted.contains("***@"),
            "redacted URL should contain ***@ placeholder"
        );
    }

    #[test]
    fn redact_credentials_preserves_non_secret_fields() {
        use crate::utils::redact_credentials;
        let url = "https://example.com/webhook";
        let redacted = redact_credentials(url);
        assert_eq!(redacted, url, "URL without credentials should be unchanged");

        let plain = "/data/repos/mirror";
        assert_eq!(
            redact_credentials(plain),
            plain,
            "plain path should be unchanged"
        );
    }
}
