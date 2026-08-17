df7f014 feat: add error types and domain models for core crate
 crates/core/src/error.rs        |  71 ++++++++++++++++++++++++++
 crates/core/src/models.rs       |  85 +++++++++++++++++++++++++++++++
 crates/core/tests/error_test.rs | 108 ++++++++++++++++++++++++++++++++++++++++
 3 files changed, 264 insertions(+)
diff --git a/crates/core/src/error.rs b/crates/core/src/error.rs
index e69de29..4caf7ca 100644
--- a/crates/core/src/error.rs
+++ b/crates/core/src/error.rs
@@ -0,0 +1,71 @@
+use serde::{Serialize, Deserialize};
+
+#[derive(Debug, thiserror::Error)]
+pub enum SyncError {
+    #[error("network error: {0}")]
+    Network(String),
+    #[error("authentication failed: {0}")]
+    Auth(String),
+    #[error("repository not found: {0}")]
+    NotFound(String),
+    #[error("git error: {0}")]
+    GitError(String),
+    #[error("API rate limit exceeded")]
+    ApiRateLimit,
+    #[error(transparent)]
+    Other(#[from] anyhow::Error),
+}
+
+impl SyncError {
+    pub fn category(&self) -> &'static str {
+        match self {
+            Self::Network(_) => "network",
+            Self::Auth(_) => "auth",
+            Self::NotFound(_) => "not_found",
+            Self::GitError(_) => "git_error",
+            Self::ApiRateLimit => "api_rate_limit",
+            Self::Other(_) => "unknown",
+        }
+    }
+
+    pub fn from_git_stderr(stderr: &str, exit_code: i32) -> Self {
+        let lower = stderr.to_lowercase();
+        if lower.contains("could not resolve host")
+            || lower.contains("connection refused")
+            || lower.contains("timeout")
+        { Self::Network(stderr.to_string()) }
+        else if lower.contains("401") || lower.contains("403")
+            || lower.contains("authentication failed") || lower.contains("not authorized")
+        { Self::Auth(stderr.to_string()) }
+        else if lower.contains("404") || lower.contains("not found")
+            || lower.contains("repository unavailable")
+        { Self::NotFound(stderr.to_string()) }
+        else if lower.contains("rate limit") { Self::ApiRateLimit }
+        else if exit_code != 0 { Self::GitError(stderr.to_string()) }
+        else { Self::Other(anyhow::anyhow!("unknown git error: {}", stderr)) }
+    }
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+#[serde(tag = "kind")]
+pub enum SyncException {
+    MassDeletion { deleted_count: usize, total_count: usize, ratio: f64, files: Vec<String> },
+    LicenseTypeChange { old_type: String, new_type: String, file: String, severity: ExceptionSeverity },
+    SourceUnavailable { category: String, message: String },
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub enum ExceptionSeverity { Warning, Critical }
+
+#[derive(Debug, thiserror::Error)]
+pub enum DbError {
+    #[error("database error: {0}")] Sqlx(#[from] sqlx::Error),
+    #[error("migration error: {0}")] Migrate(#[from] sqlx::migrate::MigrateError),
+    #[error("not found: {0}")] NotFound(String),
+    #[error("conflict: {0}")] Conflict(String),
+    #[error("validation error: {0}")] Validation(String),
+}
+
+impl From<DbError> for SyncError {
+    fn from(e: DbError) -> Self { Self::Other(anyhow::anyhow!("database error: {}", e)) }
+}
diff --git a/crates/core/src/models.rs b/crates/core/src/models.rs
index e69de29..8bd2712 100644
--- a/crates/core/src/models.rs
+++ b/crates/core/src/models.rs
@@ -0,0 +1,85 @@
+use std::path::PathBuf;
+use serde::{Deserialize, Serialize};
+use uuid::Uuid;
+use chrono::{DateTime, Utc};
+use crate::error::SyncException;
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct RootDirectory { pub id: String, pub path: String }
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct FolderGroup { pub root_id: String, pub path: String }
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct SyncItem {
+    pub id: String, pub source_url: String, pub repo_url: String,
+    pub branch: String, pub source_path: String, pub item_type: String,
+    pub mirror: bool, pub proxy: Option<String>, pub exclude_patterns: Vec<String>,
+    pub last_status: Option<String>, pub last_synced_at: Option<DateTime<Utc>>,
+    pub last_commit: Option<String>, pub created_at: DateTime<Utc>,
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct Destination {
+    pub id: String, pub item_id: String, pub root_id: String,
+    pub folder_group: String, pub destination_name: String, pub mode: String,
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct Schedule { pub item_id: String, pub cron: String, pub enabled: bool }
+
+#[derive(Debug, Clone, Serialize, Deserialize, Default)]
+pub struct Settings {
+    pub default_proxy: Option<String>, pub cache_ttl_days: u32,
+    pub db_path: Option<String>, pub pause_timeout_hours: u32,
+    pub git_path: Option<String>, pub theme: Option<String>,
+    pub llm_api_key: Option<String>, pub llm_model: Option<String>,
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct NewSyncItem {
+    pub source_url: String, pub repo_url: String, pub branch: String,
+    pub source_path: String, pub item_type: String, pub mirror: bool,
+    pub proxy: Option<String>, pub exclude_patterns: Vec<String>,
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize, Default)]
+pub struct ItemFilter {
+    pub root_id: Option<String>, pub folder_group: Option<String>, pub status: Option<String>,
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize, Default)]
+pub struct ItemPatch {
+    pub mirror: Option<bool>, pub proxy: Option<String>,
+    pub exclude_patterns: Option<Vec<String>>, pub branch: Option<String>,
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct NewDestination {
+    pub root_id: String, pub folder_group: String,
+    pub destination_name: String, pub mode: String,
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize, Default)]
+pub struct DestinationPatch {
+    pub destination_name: Option<String>, pub mode: Option<String>,
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct PreviewChange { pub path: PathBuf, pub kind: ChangeKind }
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub enum ChangeKind { Add, Modify, Delete }
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct SyncResult {
+    pub files_added: usize, pub files_modified: usize, pub files_deleted: usize,
+}
+
+#[derive(Debug, Clone, Serialize, Deserialize)]
+pub struct CachedPreview {
+    pub preview_id: Uuid, pub item_id: String, pub commit: String,
+    pub cache_dir: PathBuf, pub changes: Vec<PreviewChange>,
+    pub exceptions: Vec<SyncException>,
+    pub created_at: DateTime<Utc>, pub expires_at: DateTime<Utc>,
+}
diff --git a/crates/core/tests/error_test.rs b/crates/core/tests/error_test.rs
new file mode 100644
index 0000000..597f915
--- /dev/null
+++ b/crates/core/tests/error_test.rs
@@ -0,0 +1,108 @@
+use repomirror_core::error::{SyncError, SyncException, ExceptionSeverity};
+
+#[test]
+fn network_error_category_is_network() {
+    let err = SyncError::Network("test".into());
+    assert_eq!(err.category(), "network");
+}
+
+#[test]
+fn auth_error_category_is_auth() {
+    let err = SyncError::Auth("bad token".into());
+    assert_eq!(err.category(), "auth");
+}
+
+#[test]
+fn notfound_error_category_is_not_found() {
+    let err = SyncError::NotFound("repo missing".into());
+    assert_eq!(err.category(), "not_found");
+}
+
+#[test]
+fn giterror_category_is_git_error() {
+    let err = SyncError::GitError("fetch failed".into());
+    assert_eq!(err.category(), "git_error");
+}
+
+#[test]
+fn api_rate_limit_category() {
+    let err = SyncError::ApiRateLimit;
+    assert_eq!(err.category(), "api_rate_limit");
+}
+
+#[test]
+fn from_git_stderr_network_patterns() {
+    let err = SyncError::from_git_stderr("fatal: could not resolve host github.com", 128);
+    assert_eq!(err.category(), "network");
+
+    let err2 = SyncError::from_git_stderr("connection refused", 1);
+    assert_eq!(err2.category(), "network");
+
+    let err3 = SyncError::from_git_stderr("operation timeout", 1);
+    assert_eq!(err3.category(), "network");
+}
+
+#[test]
+fn from_git_stderr_auth_patterns() {
+    let err = SyncError::from_git_stderr("HTTP 401 Unauthorized", 1);
+    assert_eq!(err.category(), "auth");
+
+    let err2 = SyncError::from_git_stderr("403 Forbidden", 1);
+    assert_eq!(err2.category(), "auth");
+
+    let err3 = SyncError::from_git_stderr("authentication failed", 1);
+    assert_eq!(err3.category(), "auth");
+
+    let err4 = SyncError::from_git_stderr("not authorized", 1);
+    assert_eq!(err4.category(), "auth");
+}
+
+#[test]
+fn from_git_stderr_notfound_patterns() {
+    let err = SyncError::from_git_stderr("404 Not Found", 1);
+    assert_eq!(err.category(), "not_found");
+
+    let err2 = SyncError::from_git_stderr("repository not found", 1);
+    assert_eq!(err2.category(), "not_found");
+
+    let err3 = SyncError::from_git_stderr("repository unavailable", 1);
+    assert_eq!(err3.category(), "not_found");
+}
+
+#[test]
+fn from_git_stderr_rate_limit_pattern() {
+    let err = SyncError::from_git_stderr("rate limit exceeded", 1);
+    assert_eq!(err.category(), "api_rate_limit");
+}
+
+#[test]
+fn from_git_stderr_generic_git_error_on_nonzero_exit() {
+    let err = SyncError::from_git_stderr("some unknown git failure", 1);
+    assert_eq!(err.category(), "git_error");
+}
+
+#[test]
+fn from_git_stderr_unknown_when_exit_zero() {
+    let err = SyncError::from_git_stderr("some unknown message", 0);
+    assert_eq!(err.category(), "unknown");
+}
+
+#[test]
+fn sync_exception_mass_deletion_serializes() {
+    let exc = SyncException::MassDeletion {
+        deleted_count: 50,
+        total_count: 100,
+        ratio: 0.5,
+        files: vec!["a.txt".into()],
+    };
+    let json = serde_json::to_string(&exc).unwrap();
+    assert!(json.contains("MassDeletion"));
+    assert!(json.contains("\"kind\""));
+    assert!(json.contains("\"deleted_count\":50"));
+}
+
+#[test]
+fn exception_severity_variants_exist() {
+    let _w = ExceptionSeverity::Warning;
+    let _c = ExceptionSeverity::Critical;
+}
