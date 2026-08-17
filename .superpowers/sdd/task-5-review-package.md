diff --git a/crates/core/migrations/001_initial.sql b/crates/core/migrations/001_initial.sql
new file mode 100644
index 0000000..1796f0f
--- /dev/null
+++ b/crates/core/migrations/001_initial.sql
@@ -0,0 +1,73 @@
+-- crates/core/migrations/001_initial.sql
+
+CREATE TABLE IF NOT EXISTS root_directories (
+    id TEXT PRIMARY KEY,
+    path TEXT NOT NULL UNIQUE,
+    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+);
+
+CREATE TABLE IF NOT EXISTS folder_groups (
+    id TEXT PRIMARY KEY,
+    root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
+    path TEXT NOT NULL,
+    UNIQUE(root_id, path),
+    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+);
+
+CREATE TABLE IF NOT EXISTS sync_items (
+    id TEXT PRIMARY KEY,
+    source_url TEXT NOT NULL,
+    repo_url TEXT NOT NULL,
+    branch TEXT NOT NULL DEFAULT '',
+    source_path TEXT NOT NULL DEFAULT '',
+    item_type TEXT NOT NULL DEFAULT 'repo',
+    mirror INTEGER NOT NULL DEFAULT 0,
+    proxy TEXT,
+    exclude_patterns TEXT NOT NULL DEFAULT '[]',
+    last_status TEXT,
+    last_synced_at TEXT,
+    last_commit TEXT,
+    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+);
+
+CREATE TABLE IF NOT EXISTS destinations (
+    id TEXT PRIMARY KEY,
+    item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
+    root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
+    folder_group TEXT NOT NULL DEFAULT '',
+    destination_name TEXT NOT NULL,
+    mode TEXT NOT NULL DEFAULT 'direct',
+    UNIQUE(item_id, root_id, folder_group, destination_name),
+    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+);
+
+CREATE TABLE IF NOT EXISTS schedules (
+    item_id TEXT PRIMARY KEY REFERENCES sync_items(id) ON DELETE CASCADE,
+    cron TEXT NOT NULL,
+    enabled INTEGER NOT NULL DEFAULT 1,
+    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+);
+
+CREATE TABLE IF NOT EXISTS run_logs (
+    id TEXT PRIMARY KEY,
+    item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
+    status TEXT NOT NULL,
+    commit TEXT,
+    files_added INTEGER NOT NULL DEFAULT 0,
+    files_modified INTEGER NOT NULL DEFAULT 0,
+    files_deleted INTEGER NOT NULL DEFAULT 0,
+    error_message TEXT,
+    started_at TEXT NOT NULL,
+    finished_at TEXT,
+    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+);
+
+CREATE TABLE IF NOT EXISTS settings (
+    key TEXT PRIMARY KEY,
+    value TEXT NOT NULL,
+    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
+);
+
+INSERT OR IGNORE INTO settings (key, value) VALUES ('cache_ttl_days', '7');
+INSERT OR IGNORE INTO settings (key, value) VALUES ('pause_timeout_hours', '24');
+INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'light');
diff --git a/crates/core/src/repository.rs b/crates/core/src/repository.rs
index e69de29..fa1706f 100644
--- a/crates/core/src/repository.rs
+++ b/crates/core/src/repository.rs
@@ -0,0 +1,59 @@
+use async_trait::async_trait;
+use std::collections::HashMap;
+use crate::error::DbError;
+use crate::models::*;
+use crate::config::Config;
+
+#[async_trait]
+pub trait RootDirectoryRepository: Send + Sync {
+    async fn create(&self, path: &str) -> Result<RootDirectory, DbError>;
+    async fn delete(&self, id: &str) -> Result<(), DbError>;
+    async fn list(&self) -> Result<Vec<RootDirectory>, DbError>;
+    async fn get(&self, id: &str) -> Result<Option<RootDirectory>, DbError>;
+}
+
+#[async_trait]
+pub trait FolderGroupRepository: Send + Sync {
+    async fn create(&self, root_id: &str, path: &str) -> Result<(), DbError>;
+    async fn delete(&self, root_id: &str, path: &str) -> Result<(), DbError>;
+    async fn list_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError>;
+}
+
+#[async_trait]
+pub trait SyncItemRepository: Send + Sync {
+    async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError>;
+    async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError>;
+    async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError>;
+    async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError>;
+    async fn delete(&self, id: &str) -> Result<(), DbError>;
+    async fn move_item(&self, id: &str, root_id: &str, folder_group: &str, move_files: bool) -> Result<(), DbError>;
+    async fn update_status(&self, id: &str, status: &str, commit: Option<&str>) -> Result<(), DbError>;
+}
+
+#[async_trait]
+pub trait DestinationRepository: Send + Sync {
+    async fn create(&self, item_id: &str, dest: NewDestination) -> Result<Destination, DbError>;
+    async fn update(&self, dest_id: &str, patch: DestinationPatch) -> Result<Destination, DbError>;
+    async fn delete(&self, dest_id: &str) -> Result<(), DbError>;
+    async fn list_by_item(&self, item_id: &str) -> Result<Vec<Destination>, DbError>;
+    async fn count_direct(&self, item_id: &str) -> Result<i64, DbError>;
+}
+
+#[async_trait]
+pub trait SettingsRepository: Send + Sync {
+    async fn get(&self, key: &str) -> Result<Option<String>, DbError>;
+    async fn set(&self, key: &str, value: &str) -> Result<(), DbError>;
+    async fn get_all(&self) -> Result<HashMap<String, String>, DbError>;
+}
+
+#[async_trait]
+pub trait ConfigRepository: Send + Sync {
+    async fn export_config(&self) -> Result<Config, DbError>;
+    async fn import_config(&self, config: &Config) -> Result<(), DbError>;
+}
+
+#[async_trait]
+pub trait DatabaseRepository:
+    RootDirectoryRepository + FolderGroupRepository + SyncItemRepository
+    + DestinationRepository + SettingsRepository + ConfigRepository + Send + Sync
+{}
