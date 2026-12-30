use crate::error::SyncException;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RootDirectory {
    pub id: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitRepository {
    pub id: String,
    pub url: String,
    pub protocol: String,
    pub platform: String,
    pub owner: String,
    pub repo: String,
    pub repo_created_at: Option<DateTime<Utc>>,
    pub repo_updated_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub license: Option<String>,
    pub description: Option<String>,
    pub default_branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepositoryListItem {
    pub id: String,
    pub url: String,
    pub protocol: String,
    pub platform: String,
    pub owner: String,
    pub repo: String,
    pub repo_created_at: Option<DateTime<Utc>>,
    pub repo_updated_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub total_size: i64,
    pub sync_item_count: i64,
    pub dock_names: Vec<String>,
    pub aggregated_status: String,
    pub has_dirty_items: bool,
    pub has_active_tasks: bool,
    pub all_paused: bool,
}

#[derive(Debug, Clone, Default)]
pub struct RepoSummary {
    pub total_size: i64,
    pub sync_item_count: i64,
    pub dock_names: Vec<String>,
    pub has_dirty_items: bool,
    pub item_statuses: Vec<Option<String>>,
    pub all_paused: bool,
    pub has_active_tasks: bool,
}

pub fn compute_aggregated_status(statuses: &[Option<String>]) -> String {
    if statuses.is_empty() {
        return "not_synced".to_string();
    }
    let has_failed = statuses.iter().any(|s| s.as_deref() == Some("failed"));
    let all_synced = statuses.iter().all(|s| s.as_deref() == Some("success"));
    if has_failed {
        "failed".to_string()
    } else if all_synced {
        "synced".to_string()
    } else {
        "partial".to_string()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StatusCounts {
    pub total: i64,
    pub success: i64,
    pub failed: i64,
    pub in_progress: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Dock {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub naming_strategy: String,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
    pub scheduler_enabled: bool,
    pub path_size: Option<i64>,
    pub path_files_count: Option<i64>,
    pub group_name: Option<String>,
    pub created_at: DateTime<Utc>,
    pub migration_state: Option<String>,
    pub sort_order: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockListItem {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub naming_strategy: String,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
    pub scheduler_enabled: bool,
    pub created_at: DateTime<Utc>,
    pub total_size: i64,
    pub group_name: Option<String>,
    pub sort_order: Option<i32>,
    /// Dock migration lifecycle: None/idle normally, "migrating" during a
    /// path move, "migration_failed" when the move and its rollback both
    /// failed (ER-20: surfaced so the frontend can lock editing).
    pub migration_state: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DockPatch {
    pub name: Option<String>,
    pub root_path: Option<String>,
    pub naming_strategy: Option<String>,
    #[serde(default, with = "double_option")]
    pub default_proxy: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    pub default_sync_frequency: Option<Option<String>>,
    pub scheduler_enabled: Option<bool>,
    pub move_files: Option<bool>,
    #[serde(default, with = "double_option")]
    pub group_name: Option<Option<String>>,
    pub migration_state: Option<String>,
    pub sort_order: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncTask {
    pub id: String,
    pub sync_item_id: String,
    pub dock_id: Option<String>,
    pub status: String,
    pub commit: Option<String>,
    pub files_added: i64,
    pub files_modified: i64,
    pub files_deleted: i64,
    pub error_message: Option<String>,
    pub error_category: Option<String>,
    pub started_at: DateTime<Utc>,
    pub finished_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub source: String,
    pub cancel_requested: bool,
    pub progress_phase: Option<String>,
    pub progress_current: i64,
    pub progress_total: i64,
    #[serde(alias = "dock_snapshot", rename = "runtime_config_snapshot")]
    pub runtime_config_snapshot: Option<String>,
    #[serde(default)]
    pub repo_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewSyncTask {
    pub sync_item_id: String,
    pub dock_id: Option<String>,
    pub status: String,
    pub commit: Option<String>,
    pub files_added: i64,
    pub files_modified: i64,
    pub files_deleted: i64,
    pub error_message: Option<String>,
    pub error_category: Option<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TaskFilter {
    pub item_id: Option<String>,
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,
    pub error_category: Option<String>,
    pub date_from: Option<DateTime<Utc>>,
    pub date_to: Option<DateTime<Utc>>,
    /// Filter by the task's recorded item type. Accepts the UI vocabulary
    /// ("sync" = non-release, "migrate" = release) and the raw item type
    /// values ("source" with legacy "repo" compatibility, "release").
    pub task_type: Option<String>,
    /// Exact-match filter on the task id, used by the /tasks?task_id=
    /// deep link to locate a single task row regardless of pagination.
    pub task_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskSort {
    pub field: String,
    pub direction: String,
}

impl Default for TaskSort {
    fn default() -> Self {
        Self {
            field: "started_at".into(),
            direction: "desc".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskListResponse {
    pub tasks: Vec<SyncTask>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderGroup {
    pub root_id: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseFilter {
    #[serde(default)]
    pub platforms: Vec<String>,
    #[serde(default)]
    pub architectures: Vec<String>,
    #[serde(default)]
    pub formats: Vec<String>,
    #[serde(default = "default_keep_versions")]
    pub keep_versions: u32,
    #[serde(default)]
    pub include_patterns: Vec<String>,
    #[serde(default)]
    pub exclude_patterns: Vec<String>,
    #[serde(default = "default_checksum_protection")]
    pub checksum_protection: bool,
}

fn default_keep_versions() -> u32 {
    3
}

fn default_checksum_protection() -> bool {
    true
}

impl Default for ReleaseFilter {
    fn default() -> Self {
        Self {
            platforms: Vec::new(),
            architectures: Vec::new(),
            formats: Vec::new(),
            keep_versions: 3,
            include_patterns: Vec::new(),
            exclude_patterns: Vec::new(),
            checksum_protection: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncItem {
    pub id: String,
    pub repo_id: String,
    pub dock_id: String,
    pub item_type: String,
    pub branch: String,
    pub source_path: String,
    pub mirror: bool,
    pub proxy: Option<String>,
    pub exclude_patterns: Vec<String>,
    pub release_filter: Option<ReleaseFilter>,
    pub local_path_override: Option<String>,
    pub sync_frequency: Option<String>,
    pub last_status: Option<String>,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub last_commit: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub current_state: String,
    pub dirty: bool,
    pub dirty_old_path: Option<String>,
    pub storage_size: i64,
    pub paused: bool,
    pub priority: i32,
    pub last_commit_date: Option<DateTime<Utc>>,
    pub latest_release_date: Option<DateTime<Utc>>,
    pub sync_timeout_seconds: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Destination {
    pub id: String,
    pub item_id: String,
    pub root_id: String,
    pub folder_group: String,
    pub destination_name: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Schedule {
    pub item_id: String,
    pub cron: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub default_proxy: Option<String>,
    pub cache_ttl_days: u32,
    pub db_path: Option<String>,
    pub pause_timeout_hours: u32,
    pub git_path: Option<String>,
    pub theme: Option<String>,
    pub llm_api_key: Option<String>,
    pub llm_model: Option<String>,
    pub llm_endpoint: Option<String>,
    pub llm_api_format: Option<String>,
    pub language: Option<String>,
    pub font_size: Option<String>,
    #[serde(default = "default_log_retention_days")]
    pub log_retention_days: u32,
    #[serde(default = "default_log_retention_count")]
    pub log_retention_count: u32,
    #[serde(default = "default_log_auto_cleanup_interval")]
    pub log_auto_cleanup_interval: u32,
    pub wizard_completed: Option<String>,
    pub scheduled_checksum_action: Option<String>,
    pub listen_port: Option<u16>,
    pub auto_start: Option<bool>,
    #[serde(default = "default_api_quota_threshold")]
    pub api_quota_threshold: u32,
    #[serde(default = "default_disk_space_threshold_gb")]
    pub disk_space_threshold_gb: u64,
    pub default_landing_page: Option<String>,
    #[serde(default = "default_runtime_config_retention_days")]
    pub runtime_config_retention_days: u32,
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
    pub notif_email_digest: Option<bool>,
    pub scheduler_interval_secs: Option<u32>,
    pub log_level: Option<String>,
    pub log_file_path: Option<String>,
    pub log_rotation_size_mb: Option<u32>,
    pub log_rotation_count: Option<u32>,
    pub webhook_url: Option<String>,
    pub webhook_payload_template: Option<String>,
    #[serde(default = "default_anomaly_threshold")]
    pub anomaly_threshold_percent: f64,
    #[serde(default = "default_mass_deletion_threshold")]
    pub mass_deletion_threshold_percent: u32,
    pub cache_dir_path: Option<String>,
    #[serde(default = "default_cache_cleanup_interval")]
    pub cache_cleanup_interval: u32,
    pub last_cache_cleanup: Option<String>,
    pub open_browser_on_tray_fail: Option<bool>,
    /// Global default sync frequency applied when a dock has no default of its
    /// own at item-creation time. `None`/empty means manual. Backward
    /// compatible: old state without the field deserializes to `None`.
    #[serde(default)]
    pub default_sync_frequency: Option<String>,
    /// Preferred sync-item editor surface: `"stepper"` (default) or
    /// `"single-page"`. Backward compatible: old state → `None`, treated as
    /// `"stepper"` by the frontend.
    #[serde(default)]
    pub sync_item_editor_mode: Option<String>,
    /// Default behavior when removing a repository from a fleet (collections
    /// design §3.4): `"remove_only"` (default) or `"ask"`. Removal never
    /// deletes anything (INV-RC-5 / D8); `ask` only adds a confirmation.
    #[serde(default = "default_collection_removal_behavior")]
    pub collection_removal_behavior: String,
    /// Whether the repositories page shows the fleet panel (default true).
    /// Hides the panel only — the fleet center page and navigation stay.
    #[serde(default = "default_collection_panel_visible")]
    pub collection_panel_visible: bool,
    /// Whether clicking a fleet filters recursively, sub-fleets included
    /// (default true); false means direct members only.
    #[serde(default = "default_collection_filter_recursive")]
    pub collection_filter_recursive: bool,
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
fn default_anomaly_threshold() -> f64 {
    10.0
}
fn default_mass_deletion_threshold() -> u32 {
    50
}
fn default_cache_cleanup_interval() -> u32 {
    0
}
fn default_collection_removal_behavior() -> String {
    "remove_only".to_string()
}
fn default_collection_panel_visible() -> bool {
    true
}
fn default_collection_filter_recursive() -> bool {
    true
}

fn is_truthy_str(v: &str) -> bool {
    matches!(v.to_ascii_lowercase().as_str(), "true" | "1" | "yes")
}

impl Settings {
    pub const ALLOWED_LOG_LEVELS: &[&str] = &["trace", "debug", "info", "warn", "error"];
    /// The valid values of `collection_removal_behavior` (collections design
    /// §3.4): removal is remove-only by default, `ask` confirms each removal.
    /// Nothing else is accepted, so no value can ever imply a deletion.
    pub const ALLOWED_COLLECTION_REMOVAL_BEHAVIORS: &[&str] = &["remove_only", "ask"];

    pub fn from_map(
        map: &std::collections::HashMap<String, String>,
    ) -> Result<Self, SyncException> {
        let parse =
            |key: &str| -> Result<Option<String>, SyncException> { Ok(map.get(key).cloned()) };
        let parse_u32 = |key: &str, default: u32| -> Result<u32, SyncException> {
            match map.get(key) {
                Some(v) => v.parse::<u32>().map_err(|e| SyncException::SettingsParse {
                    field: key.to_string(),
                    message: e.to_string(),
                }),
                None => Ok(default),
            }
        };
        let parse_u64 = |key: &str, default: u64| -> Result<u64, SyncException> {
            match map.get(key) {
                Some(v) => v.parse::<u64>().map_err(|e| SyncException::SettingsParse {
                    field: key.to_string(),
                    message: e.to_string(),
                }),
                None => Ok(default),
            }
        };
        let parse_i64 = |key: &str| -> Result<Option<i64>, SyncException> {
            match map.get(key) {
                Some(v) => v
                    .parse::<i64>()
                    .map(Some)
                    .map_err(|e| SyncException::SettingsParse {
                        field: key.to_string(),
                        message: e.to_string(),
                    }),
                None => Ok(None),
            }
        };
        let parse_u16 = |key: &str| -> Result<Option<u16>, SyncException> {
            match map.get(key) {
                Some(v) => v
                    .parse::<u16>()
                    .map(Some)
                    .map_err(|e| SyncException::SettingsParse {
                        field: key.to_string(),
                        message: e.to_string(),
                    }),
                None => Ok(None),
            }
        };
        let parse_u32_opt = |key: &str| -> Result<Option<u32>, SyncException> {
            match map.get(key) {
                Some(v) => v
                    .parse::<u32>()
                    .map(Some)
                    .map_err(|e| SyncException::SettingsParse {
                        field: key.to_string(),
                        message: e.to_string(),
                    }),
                None => Ok(None),
            }
        };
        let log_level = match map.get("log_level") {
            Some(v) => {
                if Self::ALLOWED_LOG_LEVELS.contains(&v.as_str()) {
                    Some(v.clone())
                } else {
                    return Err(SyncException::SettingsParse {
                        field: "log_level".to_string(),
                        message: format!(
                            "invalid log_level '{}', must be one of: {}",
                            v,
                            Self::ALLOWED_LOG_LEVELS.join(", ")
                        ),
                    });
                }
            }
            None => None,
        };
        let collection_removal_behavior = match map.get("collection_removal_behavior") {
            Some(v) => {
                if Self::ALLOWED_COLLECTION_REMOVAL_BEHAVIORS.contains(&v.as_str()) {
                    v.clone()
                } else {
                    return Err(SyncException::SettingsParse {
                        field: "collection_removal_behavior".to_string(),
                        message: format!(
                            "invalid collection_removal_behavior '{}', must be one of: {}",
                            v,
                            Self::ALLOWED_COLLECTION_REMOVAL_BEHAVIORS.join(", ")
                        ),
                    });
                }
            }
            None => "remove_only".to_string(),
        };

        Ok(Settings {
            default_proxy: parse("default_proxy")?,
            cache_ttl_days: parse_u32("cache_ttl_days", 7)?,
            db_path: parse("db_path")?,
            pause_timeout_hours: parse_u32("pause_timeout_hours", 24)?,
            git_path: parse("git_path")?,
            theme: parse("theme")?,
            llm_api_key: parse("llm_api_key")?,
            llm_model: parse("llm_model")?,
            llm_endpoint: parse("llm_endpoint")?,
            llm_api_format: parse("llm_api_format")?,
            language: parse("language")?,
            font_size: parse("font_size")?,
            log_retention_days: parse_u32("log_retention_days", 30)?,
            log_retention_count: parse_u32("log_retention_count", 1000)?,
            log_auto_cleanup_interval: parse_u32("log_auto_cleanup_interval", 300)?,
            wizard_completed: parse("wizard_completed")?,
            scheduled_checksum_action: parse("scheduled_checksum_action")?
                .or(Some("skip_mismatched".to_string())),
            listen_port: parse_u16("listen_port")?,
            auto_start: map.get("auto_start").map(|v| is_truthy_str(v)),
            api_quota_threshold: parse_u32("api_quota_threshold", 5)?,
            disk_space_threshold_gb: parse_u64("disk_space_threshold_gb", 1)?,
            default_landing_page: parse("default_landing_page")?,
            runtime_config_retention_days: parse_u32("runtime_config_retention_days", 14)?,
            custom_primary_color: parse("custom_primary_color")?,
            custom_secondary_color: parse("custom_secondary_color")?,
            custom_background_color: parse("custom_background_color")?,
            max_concurrent_syncs: parse_i64("max_concurrent_syncs")?,
            max_concurrent_release_syncs: parse_i64("max_concurrent_release_syncs")?,
            sync_timeout_minutes: parse_i64("sync_timeout_minutes")?,
            max_retry_attempts: parse_i64("max_retry_attempts")?,
            notif_sync_events: map
                .get("notif_sync_events")
                .map(|v| is_truthy_str(v))
                .or(Some(true)),
            notif_disk_warnings: map
                .get("notif_disk_warnings")
                .map(|v| is_truthy_str(v))
                .or(Some(true)),
            notif_auth_events: map
                .get("notif_auth_events")
                .map(|v| is_truthy_str(v))
                .or(Some(true)),
            notif_email_digest: map
                .get("notif_email_digest")
                .map(|v| is_truthy_str(v))
                .or(Some(false)),
            scheduler_interval_secs: match map.get("scheduler_interval_secs") {
                Some(v) => {
                    v.parse::<u32>()
                        .map(Some)
                        .map_err(|e| SyncException::SettingsParse {
                            field: "scheduler_interval_secs".to_string(),
                            message: e.to_string(),
                        })?
                }
                None => None,
            },
            log_level,
            log_file_path: parse("log_file_path")?,
            log_rotation_size_mb: parse_u32_opt("log_rotation_size_mb")?,
            log_rotation_count: parse_u32_opt("log_rotation_count")?,
            webhook_url: parse("webhook_url")?,
            webhook_payload_template: parse("webhook_payload_template")?,
            anomaly_threshold_percent: map
                .get("anomaly_threshold_percent")
                .and_then(|v| v.parse().ok())
                .unwrap_or(10.0),
            mass_deletion_threshold_percent: parse_u32("mass_deletion_threshold_percent", 50)?,
            cache_dir_path: parse("cache_dir_path")?,
            cache_cleanup_interval: parse_u32("cache_cleanup_interval", 0)?,
            last_cache_cleanup: parse("last_cache_cleanup")?,
            open_browser_on_tray_fail: map
                .get("open_browser_on_tray_fail")
                .map(|v| is_truthy_str(v))
                .or(Some(true)),
            default_sync_frequency: parse("default_sync_frequency")?,
            sync_item_editor_mode: parse("sync_item_editor_mode")?,
            collection_removal_behavior,
            collection_panel_visible: map
                .get("collection_panel_visible")
                .map(|v| is_truthy_str(v))
                .unwrap_or(true),
            collection_filter_recursive: map
                .get("collection_filter_recursive")
                .map(|v| is_truthy_str(v))
                .unwrap_or(true),
        })
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            default_proxy: None,
            cache_ttl_days: 7,
            db_path: None,
            pause_timeout_hours: 24,
            git_path: None,
            theme: None,
            llm_api_key: None,
            llm_model: None,
            llm_endpoint: None,
            llm_api_format: None,
            language: None,
            font_size: None,
            log_retention_days: 30,
            log_retention_count: 1000,
            log_auto_cleanup_interval: 300,
            wizard_completed: None,
            scheduled_checksum_action: Some("skip_mismatched".to_string()),
            listen_port: None,
            auto_start: None,
            api_quota_threshold: 5,
            disk_space_threshold_gb: 1,
            default_landing_page: None,
            runtime_config_retention_days: 14,
            custom_primary_color: None,
            custom_secondary_color: None,
            custom_background_color: None,
            max_concurrent_syncs: None,
            max_concurrent_release_syncs: None,
            sync_timeout_minutes: None,
            max_retry_attempts: None,
            notif_sync_events: Some(true),
            notif_disk_warnings: Some(true),
            notif_auth_events: Some(true),
            notif_email_digest: Some(false),
            scheduler_interval_secs: None,
            log_level: None,
            log_file_path: None,
            log_rotation_size_mb: None,
            log_rotation_count: None,
            webhook_url: None,
            webhook_payload_template: None,
            anomaly_threshold_percent: 10.0,
            mass_deletion_threshold_percent: 50,
            cache_dir_path: None,
            cache_cleanup_interval: 0,
            last_cache_cleanup: None,
            open_browser_on_tray_fail: Some(true),
            default_sync_frequency: None,
            sync_item_editor_mode: None,
            collection_removal_behavior: "remove_only".to_string(),
            collection_panel_visible: true,
            collection_filter_recursive: true,
        }
    }
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct TaskCleanupFilter {
    pub dock_id: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<Vec<String>>,
    pub source: Option<String>,
}

#[cfg(test)]
mod settings_tests {
    use super::*;

    #[test]
    fn test_settings_default_has_new_fields() {
        let s = Settings::default();
        assert_eq!(s.listen_port, None);
        assert_eq!(s.auto_start, None);
    }

    #[test]
    fn test_settings_with_new_fields() {
        let s = Settings {
            listen_port: Some(9090),
            auto_start: Some(true),
            ..Settings::default()
        };
        assert_eq!(s.listen_port, Some(9090));
        assert_eq!(s.auto_start, Some(true));
    }

    #[test]
    fn test_settings_default_log_auto_cleanup_interval() {
        let s = Settings::default();
        assert_eq!(s.log_auto_cleanup_interval, 300);
    }

    #[test]
    fn test_runtime_config_snapshot_old_json_compatibility() {
        let old_json = r#"{"root_path":"/data","naming_strategy":"flat"}"#;
        let snapshot: Result<RuntimeConfigSnapshot, _> = serde_json::from_str(old_json);
        assert!(snapshot.is_ok());
        let s = snapshot.unwrap();
        assert_eq!(s.root_path, "/data");
        assert_eq!(s.naming_strategy, "flat");
        assert_eq!(s.default_proxy, None);
        assert_eq!(s.default_sync_frequency, None);
        assert_eq!(s.item_type, None);
        assert_eq!(s.branch, None);
    }

    #[test]
    fn test_runtime_config_snapshot_full_json() {
        let json = r#"{"root_path":"/data","naming_strategy":"flat","default_proxy":"http://proxy:8080","default_sync_frequency":"0 2 * * *","item_type":"git","branch":"main","source_path":"/","mirror":false,"proxy":null,"exclude_patterns":[],"local_path_override":null,"sync_frequency":null}"#;
        let snapshot: RuntimeConfigSnapshot = serde_json::from_str(json).unwrap();
        assert_eq!(snapshot.default_proxy.as_deref(), Some("http://proxy:8080"));
        assert_eq!(snapshot.item_type.as_deref(), Some("git"));
    }

    #[test]
    fn test_sync_task_has_repo_name_and_runtime_config_snapshot() {
        let json = r#"{"id":"t1","sync_item_id":"i1","dock_id":null,"status":"success","commit":null,"files_added":0,"files_modified":0,"files_deleted":0,"error_message":null,"error_category":null,"started_at":"2026-01-01T00:00:00Z","finished_at":"2026-01-01T01:00:00Z","created_at":"2026-01-01T00:00:00Z","source":"manual","cancel_requested":false,"progress_phase":null,"progress_current":0,"progress_total":0,"runtime_config_snapshot":null,"repo_name":null}"#;
        let task: SyncTask = serde_json::from_str(json).unwrap();
        assert_eq!(task.repo_name, None);
        assert_eq!(task.runtime_config_snapshot, None);
    }

    #[test]
    fn test_sync_task_accepts_old_dock_snapshot_alias() {
        let json = r#"{"id":"t1","sync_item_id":"i1","dock_id":null,"status":"success","commit":null,"files_added":0,"files_modified":0,"files_deleted":0,"error_message":null,"error_category":null,"started_at":"2026-01-01T00:00:00Z","finished_at":null,"created_at":"2026-01-01T00:00:00Z","source":"manual","cancel_requested":false,"progress_phase":null,"progress_current":0,"progress_total":0,"dock_snapshot":"{\"root_path\":\"/d\",\"naming_strategy\":\"flat\"}"}"#;
        let task: SyncTask = serde_json::from_str(json).unwrap();
        assert!(task.runtime_config_snapshot.is_some());
        assert_eq!(task.repo_name, None);
    }

    #[test]
    fn test_settings_default_runtime_config_retention_days() {
        let s = Settings::default();
        assert_eq!(s.runtime_config_retention_days, 14);
    }

    #[test]
    fn test_settings_default_mass_deletion_threshold() {
        let s = Settings::default();
        assert_eq!(s.mass_deletion_threshold_percent, 50);
    }

    #[test]
    fn test_from_map_parses_mass_deletion_threshold() {
        let mut map = std::collections::HashMap::new();
        map.insert(
            "mass_deletion_threshold_percent".to_string(),
            "80".to_string(),
        );
        let s = Settings::from_map(&map).unwrap();
        assert_eq!(s.mass_deletion_threshold_percent, 80);
    }

    #[test]
    fn test_from_map_mass_deletion_threshold_absent_defaults_50() {
        let map = std::collections::HashMap::new();
        let s = Settings::from_map(&map).unwrap();
        assert_eq!(s.mass_deletion_threshold_percent, 50);
    }

    #[test]
    fn test_from_map_invalid_mass_deletion_threshold_returns_error() {
        let mut map = std::collections::HashMap::new();
        map.insert(
            "mass_deletion_threshold_percent".to_string(),
            "abc".to_string(),
        );
        let result = Settings::from_map(&map);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            matches!(err, SyncException::SettingsParse { ref field, .. } if field == "mass_deletion_threshold_percent"),
            "expected SettingsParse for mass_deletion_threshold_percent, got {:?}",
            err
        );
    }

    #[test]
    fn test_from_map_parses_new_settings_fields() {
        let mut map = std::collections::HashMap::new();
        map.insert("log_level".to_string(), "debug".to_string());
        map.insert(
            "log_file_path".to_string(),
            "/var/log/repoharbor.log".to_string(),
        );
        map.insert("log_rotation_size_mb".to_string(), "20".to_string());
        map.insert("log_rotation_count".to_string(), "10".to_string());
        map.insert(
            "webhook_url".to_string(),
            "https://example.com/webhook".to_string(),
        );
        map.insert(
            "webhook_payload_template".to_string(),
            "{\"text\":\"{{event}}\"}".to_string(),
        );

        let s = Settings::from_map(&map).unwrap();
        assert_eq!(s.log_level.as_deref(), Some("debug"));
        assert_eq!(s.log_file_path.as_deref(), Some("/var/log/repoharbor.log"));
        assert_eq!(s.log_rotation_size_mb, Some(20));
        assert_eq!(s.log_rotation_count, Some(10));
        assert_eq!(
            s.webhook_url.as_deref(),
            Some("https://example.com/webhook")
        );
        assert_eq!(
            s.webhook_payload_template.as_deref(),
            Some("{\"text\":\"{{event}}\"}")
        );
    }

    #[test]
    fn test_from_map_new_fields_absent_returns_none() {
        let map = std::collections::HashMap::new();
        let s = Settings::from_map(&map).unwrap();
        assert_eq!(s.log_level, None);
        assert_eq!(s.log_file_path, None);
        assert_eq!(s.log_rotation_size_mb, None);
        assert_eq!(s.log_rotation_count, None);
        assert_eq!(s.webhook_url, None);
        assert_eq!(s.webhook_payload_template, None);
    }

    #[test]
    fn test_from_map_invalid_log_level_returns_error() {
        let mut map = std::collections::HashMap::new();
        map.insert("log_level".to_string(), "invalid".to_string());
        let result = Settings::from_map(&map);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            matches!(err, SyncException::SettingsParse { ref field, .. } if field == "log_level"),
            "expected SettingsParse for log_level, got {:?}",
            err
        );
    }

    #[test]
    fn test_from_map_valid_log_levels_accepted() {
        for level in &["trace", "debug", "info", "warn", "error"] {
            let mut map = std::collections::HashMap::new();
            map.insert("log_level".to_string(), level.to_string());
            let s = Settings::from_map(&map).unwrap();
            assert_eq!(s.log_level.as_deref(), Some(*level));
        }
    }

    #[test]
    fn test_from_map_invalid_port_returns_error() {
        let mut map = std::collections::HashMap::new();
        map.insert("listen_port".to_string(), "abc".to_string());
        let result = Settings::from_map(&map);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            matches!(err, SyncException::SettingsParse { ref field, .. } if field == "listen_port"),
            "expected SettingsParse for listen_port, got {:?}",
            err
        );
    }

    #[test]
    fn test_settings_default_sync_frequency_and_editor_mode_absent() {
        let s = Settings::default();
        assert_eq!(s.default_sync_frequency, None);
        assert_eq!(s.sync_item_editor_mode, None);
    }

    #[test]
    fn test_from_map_parses_default_sync_frequency_and_editor_mode() {
        let mut map = std::collections::HashMap::new();
        map.insert("default_sync_frequency".to_string(), "1h".to_string());
        map.insert(
            "sync_item_editor_mode".to_string(),
            "single-page".to_string(),
        );
        let s = Settings::from_map(&map).unwrap();
        assert_eq!(s.default_sync_frequency.as_deref(), Some("1h"));
        assert_eq!(s.sync_item_editor_mode.as_deref(), Some("single-page"));
    }

    #[test]
    fn test_from_map_default_sync_frequency_and_editor_mode_absent_returns_none() {
        let map = std::collections::HashMap::new();
        let s = Settings::from_map(&map).unwrap();
        assert_eq!(s.default_sync_frequency, None);
        assert_eq!(s.sync_item_editor_mode, None);
    }

    #[test]
    fn test_settings_default_collection_keys() {
        let s = Settings::default();
        assert_eq!(s.collection_removal_behavior, "remove_only");
        assert!(s.collection_panel_visible);
        assert!(s.collection_filter_recursive);
    }

    #[test]
    fn test_from_map_collection_keys_absent_returns_defaults() {
        let map = std::collections::HashMap::new();
        let s = Settings::from_map(&map).unwrap();
        assert_eq!(s.collection_removal_behavior, "remove_only");
        assert!(s.collection_panel_visible);
        assert!(s.collection_filter_recursive);
    }

    #[test]
    fn test_from_map_parses_collection_keys() {
        let mut map = std::collections::HashMap::new();
        map.insert("collection_removal_behavior".to_string(), "ask".to_string());
        map.insert("collection_panel_visible".to_string(), "false".to_string());
        map.insert(
            "collection_filter_recursive".to_string(),
            "false".to_string(),
        );
        let s = Settings::from_map(&map).unwrap();
        assert_eq!(s.collection_removal_behavior, "ask");
        assert!(!s.collection_panel_visible);
        assert!(!s.collection_filter_recursive);
    }

    #[test]
    fn test_from_map_invalid_collection_removal_behavior_fails() {
        let mut map = std::collections::HashMap::new();
        map.insert(
            "collection_removal_behavior".to_string(),
            "delete".to_string(),
        );
        let err = Settings::from_map(&map).unwrap_err();
        match err {
            SyncException::SettingsParse { field, message } => {
                assert_eq!(field, "collection_removal_behavior");
                assert!(message.contains("remove_only"));
                assert!(message.contains("ask"));
            }
            other => panic!("expected SettingsParse, got {:?}", other),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewSyncItem {
    pub repo_id: String,
    pub dock_id: String,
    pub item_type: String,
    pub branch: String,
    pub source_path: String,
    pub mirror: bool,
    pub proxy: Option<String>,
    pub exclude_patterns: Vec<String>,
    pub release_filter: Option<ReleaseFilter>,
    pub local_path_override: Option<String>,
    pub sync_frequency: Option<String>,
    #[serde(default)]
    pub dirty: bool,
    #[serde(default)]
    pub dirty_old_path: Option<String>,
    #[serde(default)]
    pub sync_timeout_seconds: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StorageBreakdown {
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockStorageBreakdown {
    pub dock_id: String,
    pub dock_name: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoStorageBreakdown {
    pub repo_id: String,
    pub repo_owner: String,
    pub repo_name: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockRepoStorageBreakdown {
    pub dock_id: String,
    pub dock_name: String,
    pub repo_id: String,
    pub repo_owner: String,
    pub repo_name: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ItemFilter {
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub size_min: Option<i64>,
    pub size_max: Option<i64>,
}

pub mod double_option {
    use serde::{Deserialize, Deserializer, Serializer};
    pub fn serialize<S, T>(value: &Option<Option<T>>, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
        T: serde::Serialize,
    {
        match value {
            None | Some(None) => serializer.serialize_none(),
            Some(Some(v)) => serde::Serialize::serialize(v, serializer),
        }
    }
    pub fn deserialize<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
    where
        D: Deserializer<'de>,
        T: serde::Deserialize<'de>,
    {
        let opt = Option::<T>::deserialize(deserializer)?;
        Ok(Some(opt))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ItemPatch {
    pub mirror: Option<bool>,
    pub proxy: Option<String>,
    pub exclude_patterns: Option<Vec<String>>,
    pub branch: Option<String>,
    #[serde(default, with = "double_option")]
    pub release_filter: Option<Option<ReleaseFilter>>,
    #[serde(default, with = "double_option")]
    pub local_path_override: Option<Option<String>>,
    /// Patch semantics: `None` (field absent) leaves the stored value
    /// unchanged; `Some(None)` (explicit `null`) clears the frequency to
    /// manual; `Some(Some(f))` sets it to `f` (an empty string is treated
    /// the same as `null` by the repository layer).
    #[serde(default, with = "double_option")]
    pub sync_frequency: Option<Option<String>>,
    pub paused: Option<bool>,
    pub priority: Option<i32>,
    #[serde(default, with = "double_option")]
    pub sync_timeout_seconds: Option<Option<i64>>,
}

impl ItemPatch {
    pub fn has_dangerous_fields(&self) -> bool {
        self.branch.is_some()
            || self.local_path_override.is_some()
            || self.mirror.is_some()
            || self.exclude_patterns.is_some()
            || self.release_filter.is_some()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewDestination {
    pub root_id: String,
    pub folder_group: String,
    pub destination_name: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DestinationPatch {
    pub destination_name: Option<String>,
    pub mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewChange {
    pub path: PathBuf,
    pub kind: ChangeKind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ChangeKind {
    Add,
    Modify,
    Delete,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChecksumMismatch {
    pub path: String,
    pub old_checksum: String,
    pub new_checksum: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ChecksumAction {
    #[default]
    Overwrite,
    KeepExisting,
    SkipMismatched,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncResult {
    pub files_added: usize,
    pub files_modified: usize,
    pub files_deleted: usize,
    #[serde(default)]
    pub checksum_mismatches: Vec<ChecksumMismatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedPreview {
    pub preview_id: Uuid,
    pub item_id: String,
    pub commit: String,
    pub cache_dir: PathBuf,
    pub changes: Vec<PreviewChange>,
    pub exceptions: Vec<SyncException>,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_preview: Option<ReleaseSyncPreview>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ReleaseFileStatus {
    ToDownload,
    ToDelete,
    Unchanged,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseSyncFileEntry {
    pub path: String,
    pub size: u64,
    pub status: ReleaseFileStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseSyncPreview {
    pub to_download: Vec<ReleaseSyncFileEntry>,
    pub to_delete: Vec<ReleaseSyncFileEntry>,
    pub unchanged: Vec<ReleaseSyncFileEntry>,
    pub total_download_count: usize,
    pub total_delete_count: usize,
    pub total_unchanged_count: usize,
    pub total_download_size: u64,
    pub total_delete_size: u64,
    pub requires_secondary_confirmation: bool,
    pub checksum_protection_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RuntimeConfigSnapshot {
    pub root_path: String,
    pub naming_strategy: String,
    #[serde(default)]
    pub default_proxy: Option<String>,
    #[serde(default)]
    pub default_sync_frequency: Option<String>,
    #[serde(default)]
    pub item_type: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub source_path: Option<String>,
    #[serde(default)]
    pub mirror: Option<bool>,
    #[serde(default)]
    pub proxy: Option<String>,
    #[serde(default)]
    pub exclude_patterns: Option<Vec<String>>,
    #[serde(default)]
    pub local_path_override: Option<String>,
    #[serde(default)]
    pub sync_frequency: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockEditPreviewItem {
    pub item_id: String,
    pub repo_full_name: String,
    pub item_type: String,
    pub old_path: String,
    pub new_path: String,
    pub path_changed: bool,
    pub has_local_files: bool,
    pub file_count: u64,
    pub total_size: u64,
    pub is_custom_path: bool,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockEditPreview {
    pub dock_id: String,
    pub dock_name: String,
    pub old_root_path: String,
    pub new_root_path: String,
    pub old_naming_strategy: String,
    pub new_naming_strategy: String,
    pub root_path_changed: bool,
    pub naming_strategy_changed: bool,
    pub affected_items: Vec<DockEditPreviewItem>,
    pub items_needing_migration: usize,
    pub total_files_to_move: u64,
    pub total_size_to_move: u64,
    pub has_running_tasks: bool,
    pub running_item_ids: Vec<String>,
    pub cross_dock_conflicts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationError {
    pub item_id: String,
    pub repo_full_name: String,
    pub old_path: String,
    pub new_path: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationSummary {
    pub items_moved: usize,
    pub items_skipped: usize,
    pub items_failed: usize,
    pub errors: Vec<MigrationError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockUpdateResponse {
    pub dock: Dock,
    pub migration_summary: Option<MigrationSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigPreviewResult {
    pub has_impact: bool,
    pub old_path: Option<String>,
    pub new_path: Option<String>,
    pub path_changed: bool,
    pub orphan_path: Option<String>,
    pub orphan_path_exists: bool,
    pub new_path_exists: bool,
    pub dangerous_fields_changed: Vec<String>,
    pub change_type: String,
}

#[derive(Clone, Debug)]
pub struct StorageSnapshot {
    pub id: i32,
    pub dock_id: Option<String>,
    pub snapshot_date: String,
    pub dock_path_size: i64,
    pub sync_items_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub files_count: i64,
    pub sync_items_count: i32,
    pub created_at: String,
}

/// One row per repository and dock combination per UTC day, holding the
/// summed `storage_size` of the sync items of that combination.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RepoStorageSnapshot {
    pub id: i32,
    pub snapshot_date: String,
    pub repo_id: String,
    pub dock_id: String,
    pub storage_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StorageStatsCache {
    pub cache_size: i64,
    pub program_data_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub sync_items_size: i64,
    pub dock_path_size: i64,
    pub total_docks: i32,
    pub total_repos: i32,
    pub total_sync_items: i64,
    pub disk_total_bytes: i64,
    pub disk_used_bytes: i64,
    pub disk_available_bytes: i64,
    pub data_dir_path: String,
    pub cache_dir_path: String,
    pub collected_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformStorageBreakdown {
    pub platform: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
    pub repo_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopRepoStorageBreakdown {
    pub repo_id: String,
    pub repo_name: String,
    pub repo_owner: String,
    pub dock_id: String,
    pub dock_name: String,
    pub platform: String,
    pub storage_size: i64,
    pub sync_items_count: i64,
    pub source_count: i64,
    pub release_count: i64,
}
