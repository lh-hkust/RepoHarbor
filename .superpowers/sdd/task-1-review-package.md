# Review Package: Task 1

## Commit Range
- BASE: 8fb76b2
- HEAD: c578a88

## Commits
c578a88 feat: add listen_port and auto_start fields to Settings struct

## Diff Stats
 crates/core/src/config.rs    |  4 ++++
 crates/core/src/db/sqlite.rs |  2 ++
 crates/core/src/models.rs    | 27 +++++++++++++++++++++++++++
 3 files changed, 33 insertions(+)

## Full Diff

```diff
diff --git a/crates/core/src/config.rs b/crates/core/src/config.rs
index a4201f6..6bf0266 100644
--- a/crates/core/src/config.rs
+++ b/crates/core/src/config.rs
@@ -18,20 +18,22 @@ pub struct ConfigSettings {
     #[serde(rename = "cacheTtlDays", default = "default_cache_ttl")] pub cache_ttl_days: u32,
     #[serde(rename = "dbPath")] pub db_path: Option<String>,
     #[serde(rename = "pauseTimeoutHours", default = "default_pause_timeout")] pub pause_timeout_hours: u32,
     #[serde(rename = "gitPath")] pub git_path: Option<String>,
     pub theme: Option<String>,
     pub language: Option<String>,
     #[serde(rename = "fontSize")] pub font_size: Option<String>,
     #[serde(rename = "logRetentionDays", default = "default_log_retention_days")] pub log_retention_days: u32,
     #[serde(rename = "logRetentionCount", default = "default_log_retention_count")] pub log_retention_count: u32,
     #[serde(rename = "wizardCompleted")] pub wizard_completed: Option<String>,
+    #[serde(rename = "listenPort")] pub listen_port: Option<u16>,
+    #[serde(rename = "autoStart")] pub auto_start: Option<bool>,
 }
 fn default_cache_ttl() -> u32 { 7 }
 fn default_pause_timeout() -> u32 { 24 }
 fn default_log_retention_days() -> u32 { 30 }
 fn default_log_retention_count() -> u32 { 1000 }
 
 #[derive(Debug, Clone, Serialize, Deserialize)]
 pub struct ConfigRootDirectory { pub id: String, pub path: String }
 
 #[derive(Debug, Clone, Serialize, Deserialize)]
@@ -178,12 +180,14 @@ pub fn config_to_settings(config: &Config) -> Settings {
         default_proxy: config.settings.default_proxy.clone(),
         cache_ttl_days: config.settings.cache_ttl_days,
         db_path: config.settings.db_path.clone(),
         pause_timeout_hours: config.settings.pause_timeout_hours,
         git_path: config.settings.git_path.clone(), theme: config.settings.theme.clone(),
         llm_api_key: config.llm.api_key.clone(), llm_model: config.llm.model.clone(),
         llm_endpoint: config.llm.endpoint.clone(), llm_api_format: config.llm.api_format.clone(),
         language: config.settings.language.clone(), font_size: config.settings.font_size.clone(),
         log_retention_days: config.settings.log_retention_days, log_retention_count: config.settings.log_retention_count, wizard_completed: config.settings.wizard_completed.clone(),
         scheduled_checksum_action: Some("skip_mismatched".to_string()),
+        listen_port: config.settings.listen_port,
+        auto_start: config.settings.auto_start,
     }
 }
diff --git a/crates/core/src/db/sqlite.rs b/crates/core/src/db/sqlite.rs
index c7bcf43..574eccf 100644
--- a/crates/core/src/db/sqlite.rs
+++ b/crates/core/src/db/sqlite.rs
@@ -509,20 +509,22 @@ impl ConfigRepository for SqliteRepository {
         Ok(Config {
             schema_version: 4,
             settings: crate::config::ConfigSettings {
                 default_proxy: all_settings.get("default_proxy").cloned(), cache_ttl_days: cache_ttl,
                 db_path: all_settings.get("db_path").cloned(), pause_timeout_hours: pause_timeout,
                 git_path: all_settings.get("git_path").cloned(), theme: all_settings.get("theme").cloned(),
                 language: all_settings.get("language").cloned(), font_size: all_settings.get("font_size").cloned(),
                 log_retention_days: all_settings.get("log_retention_days").and_then(|v| v.parse().ok()).unwrap_or(30),
                 log_retention_count: all_settings.get("log_retention_count").and_then(|v| v.parse().ok()).unwrap_or(1000),
                 wizard_completed: all_settings.get("wizard_completed").cloned(),
+                listen_port: all_settings.get("listen_port").and_then(|v| v.parse().ok()),
+                auto_start: all_settings.get("auto_start").map(|v| v == "true"),
             },
             root_directories: root_dirs, folder_groups, items: config_items,
             llm: crate::config::ConfigLlm {
                 api_key: all_settings.get("llm_api_key").cloned(),
                 model: all_settings.get("llm_model").cloned(),
                 endpoint: all_settings.get("llm_endpoint").cloned(),
                 api_format: all_settings.get("llm_api_format").cloned(),
             },
         })
     }
diff --git a/crates/core/src/models.rs b/crates/core/src/models.rs
index 98dc5fa..589a126 100644
--- a/crates/core/src/models.rs
+++ b/crates/core/src/models.rs
@@ -180,42 +180,69 @@ pub struct Settings {
     pub git_path: Option<String>, pub theme: Option<String>,
     pub llm_api_key: Option<String>, pub llm_model: Option<String>,
     pub llm_endpoint: Option<String>, pub llm_api_format: Option<String>,
     pub language: Option<String>, pub font_size: Option<String>,
     #[serde(default = "default_log_retention_days")]
     pub log_retention_days: u32,
     #[serde(default = "default_log_retention_count")]
     pub log_retention_count: u32,
     pub wizard_completed: Option<String>,
     pub scheduled_checksum_action: Option<String>,
+    pub listen_port: Option<u16>,
+    pub auto_start: Option<bool>,
 }
 
 fn default_log_retention_days() -> u32 { 30 }
 fn default_log_retention_count() -> u32 { 1000 }
 
 impl Default for Settings {
     fn default() -> Self {
         Self {
             default_proxy: None, cache_ttl_days: 7,
             db_path: None, pause_timeout_hours: 24,
             git_path: None, theme: None,
             llm_api_key: None, llm_model: None,
             llm_endpoint: None, llm_api_format: None,
             language: None, font_size: None,
             log_retention_days: 30,
             log_retention_count: 1000,
             wizard_completed: None,
             scheduled_checksum_action: Some("skip_mismatched".to_string()),
+            listen_port: None,
+            auto_start: None,
         }
     }
 }
 
+#[cfg(test)]
+mod settings_tests {
+    use super::*;
+
+    #[test]
+    fn test_settings_default_has_new_fields() {
+        let s = Settings::default();
+        assert_eq!(s.listen_port, None);
+        assert_eq!(s.auto_start, None);
+    }
+
+    #[test]
+    fn test_settings_with_new_fields() {
+        let s = Settings {
+            listen_port: Some(9090),
+            auto_start: Some(true),
+            ..Settings::default()
+        };
+        assert_eq!(s.listen_port, Some(9090));
+        assert_eq!(s.auto_start, Some(true));
+    }
+}
+
 #[derive(Debug, Clone, Serialize, Deserialize)]
 pub struct NewSyncItem {
```

## Implementer Report
See: `.superpowers/sdd/task-1-report.md`

## TDD Evidence
- RED: `cargo test -p repoharbor-core settings_tests -- --nocapture` → compile error (no field `listen_port`/`auto_start` on `Settings`)
- GREEN: `cargo test -p repoharbor-core settings_tests -- --nocapture` → 2 tests pass

## Risk Signals Hit
- Cross-module coordinated change (server crate state.rs breakage — expected, fixed in Task 3)
- Public API contract change (backward-compatible: Option<T> with None defaults)
