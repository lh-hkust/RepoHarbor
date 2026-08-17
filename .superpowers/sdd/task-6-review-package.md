diff --git a/crates/core/migrations/001_initial.sql b/crates/core/migrations/001_initial.sql
index 1796f0f..8a85cb8 100644
--- a/crates/core/migrations/001_initial.sql
+++ b/crates/core/migrations/001_initial.sql
@@ -1,73 +1,74 @@
 -- crates/core/migrations/001_initial.sql
 
 CREATE TABLE IF NOT EXISTS root_directories (
     id TEXT PRIMARY KEY,
-    path TEXT NOT NULL UNIQUE,
-    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+    path TEXT NOT NULL,
+    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
+    UNIQUE(path)
 );
 
 CREATE TABLE IF NOT EXISTS folder_groups (
     id TEXT PRIMARY KEY,
     root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
     path TEXT NOT NULL,
-    UNIQUE(root_id, path),
-    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
+    UNIQUE(root_id, path)
 );
 
 CREATE TABLE IF NOT EXISTS sync_items (
     id TEXT PRIMARY KEY,
     source_url TEXT NOT NULL,
     repo_url TEXT NOT NULL,
     branch TEXT NOT NULL DEFAULT '',
     source_path TEXT NOT NULL DEFAULT '',
     item_type TEXT NOT NULL DEFAULT 'repo',
     mirror INTEGER NOT NULL DEFAULT 0,
     proxy TEXT,
     exclude_patterns TEXT NOT NULL DEFAULT '[]',
     last_status TEXT,
     last_synced_at TEXT,
     last_commit TEXT,
-    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 );
 
 CREATE TABLE IF NOT EXISTS destinations (
     id TEXT PRIMARY KEY,
     item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
     root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
     folder_group TEXT NOT NULL DEFAULT '',
     destination_name TEXT NOT NULL,
     mode TEXT NOT NULL DEFAULT 'direct',
-    UNIQUE(item_id, root_id, folder_group, destination_name),
-    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
+    UNIQUE(item_id, root_id, folder_group, destination_name)
 );
 
 CREATE TABLE IF NOT EXISTS schedules (
     item_id TEXT PRIMARY KEY REFERENCES sync_items(id) ON DELETE CASCADE,
     cron TEXT NOT NULL,
     enabled INTEGER NOT NULL DEFAULT 1,
-    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 );
 
 CREATE TABLE IF NOT EXISTS run_logs (
     id TEXT PRIMARY KEY,
     item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
     status TEXT NOT NULL,
-    commit TEXT,
+    "commit" TEXT,
     files_added INTEGER NOT NULL DEFAULT 0,
     files_modified INTEGER NOT NULL DEFAULT 0,
     files_deleted INTEGER NOT NULL DEFAULT 0,
     error_message TEXT,
     started_at TEXT NOT NULL,
     finished_at TEXT,
-    created_at TEXT NOT NULL DEFAULT (datetime('now'))
+    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 );
 
 CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL,
-    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
+    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 );
 
 INSERT OR IGNORE INTO settings (key, value) VALUES ('cache_ttl_days', '7');
 INSERT OR IGNORE INTO settings (key, value) VALUES ('pause_timeout_hours', '24');
 INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'light');
diff --git a/crates/core/src/db.rs b/crates/core/src/db.rs
index e69de29..efbce9b 100644
--- a/crates/core/src/db.rs
+++ b/crates/core/src/db.rs
@@ -0,0 +1,264 @@
+use async_trait::async_trait;
+use sqlx::{sqlite::SqlitePool, Row};
+use std::collections::HashMap;
+use crate::error::DbError;
+use crate::models::*;
+use crate::config::Config;
+use crate::repository::*;
+
+pub struct SqliteRepository { pool: SqlitePool }
+
+impl SqliteRepository {
+    pub async fn new(db_path: &str) -> Result<Self, DbError> {
+        let url = format!("sqlite://{}?mode=rwc", db_path);
+        let pool = SqlitePool::connect(&url).await?;
+        sqlx::migrate!("./migrations").run(&pool).await?;
+        Ok(Self { pool })
+    }
+    pub fn pool(&self) -> &SqlitePool { &self.pool }
+}
+
+#[async_trait]
+impl RootDirectoryRepository for SqliteRepository {
+    async fn create(&self, path: &str) -> Result<RootDirectory, DbError> {
+        let id = uuid::Uuid::new_v4().to_string();
+        sqlx::query("INSERT INTO root_directories (id, path) VALUES (?, ?)")
+            .bind(&id).bind(path).execute(&self.pool).await?;
+        Ok(RootDirectory { id, path: path.to_string() })
+    }
+    async fn delete(&self, id: &str) -> Result<(), DbError> {
+        sqlx::query("DELETE FROM root_directories WHERE id = ?").bind(id).execute(&self.pool).await?;
+        Ok(())
+    }
+    async fn list(&self) -> Result<Vec<RootDirectory>, DbError> {
+        let rows = sqlx::query("SELECT id, path FROM root_directories ORDER BY path").fetch_all(&self.pool).await?;
+        Ok(rows.into_iter().map(|r| RootDirectory { id: r.get("id"), path: r.get("path") }).collect())
+    }
+    async fn get(&self, id: &str) -> Result<Option<RootDirectory>, DbError> {
+        let row = sqlx::query("SELECT id, path FROM root_directories WHERE id = ?")
+            .bind(id).fetch_optional(&self.pool).await?;
+        Ok(row.map(|r| RootDirectory { id: r.get("id"), path: r.get("path") }))
+    }
+}
+
+#[async_trait]
+impl FolderGroupRepository for SqliteRepository {
+    async fn create(&self, root_id: &str, path: &str) -> Result<(), DbError> {
+        let id = uuid::Uuid::new_v4().to_string();
+        sqlx::query("INSERT INTO folder_groups (id, root_id, path) VALUES (?, ?, ?)")
+            .bind(&id).bind(root_id).bind(path).execute(&self.pool).await?;
+        Ok(())
+    }
+    async fn delete(&self, root_id: &str, path: &str) -> Result<(), DbError> {
+        sqlx::query("DELETE FROM folder_groups WHERE root_id = ? AND path = ?")
+            .bind(root_id).bind(path).execute(&self.pool).await?;
+        Ok(())
+    }
+    async fn list_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError> {
+        let rows = sqlx::query("SELECT root_id, path FROM folder_groups WHERE root_id = ? ORDER BY path")
+            .bind(root_id).fetch_all(&self.pool).await?;
+        Ok(rows.into_iter().map(|r| FolderGroup { root_id: r.get("root_id"), path: r.get("path") }).collect())
+    }
+}
+
+#[async_trait]
+impl SyncItemRepository for SqliteRepository {
+    async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError> {
+        let id = uuid::Uuid::new_v4().to_string();
+        let excludes = serde_json::to_string(&item.exclude_patterns).unwrap_or_default();
+        sqlx::query(r#"INSERT INTO sync_items (id, source_url, repo_url, branch, source_path, item_type, mirror, proxy, exclude_patterns)
+               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"#)
+            .bind(&id).bind(&item.source_url).bind(&item.repo_url).bind(&item.branch)
+            .bind(&item.source_path).bind(&item.item_type).bind(item.mirror)
+            .bind(&item.proxy).bind(&excludes).execute(&self.pool).await?;
+        SyncItemRepository::get(self, &id).await?.ok_or_else(|| DbError::NotFound(id))
+    }
+    async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError> {
+        let row = sqlx::query("SELECT * FROM sync_items WHERE id = ?").bind(id).fetch_optional(&self.pool).await?;
+        Ok(row.map(|r| row_to_sync_item(&r)))
+    }
+    async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError> {
+        let rows = sqlx::query("SELECT * FROM sync_items ORDER BY created_at DESC").fetch_all(&self.pool).await?;
+        let mut items: Vec<SyncItem> = rows.into_iter().map(|r| row_to_sync_item(&r)).collect();
+        if let Some(status) = filter.status {
+            items.retain(|i| i.last_status.as_deref() == Some(status.as_str()));
+        }
+        Ok(items)
+    }
+    async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError> {
+        let item = SyncItemRepository::get(self, id).await?.ok_or_else(|| DbError::NotFound(id.to_string()))?;
+        let mirror = patch.mirror.unwrap_or(item.mirror);
+        let proxy = patch.proxy.or(item.proxy);
+        let branch = patch.branch.unwrap_or(item.branch);
+        let excludes = patch.exclude_patterns
+            .map(|p| serde_json::to_string(&p).unwrap_or_default())
+            .unwrap_or_else(|| serde_json::to_string(&item.exclude_patterns).unwrap_or_default());
+        sqlx::query("UPDATE sync_items SET mirror = ?, proxy = ?, branch = ?, exclude_patterns = ? WHERE id = ?")
+            .bind(mirror).bind(&proxy).bind(&branch).bind(&excludes).bind(id).execute(&self.pool).await?;
+        SyncItemRepository::get(self, id).await?.ok_or_else(|| DbError::NotFound(id.to_string()))
+    }
+    async fn delete(&self, id: &str) -> Result<(), DbError> {
+        sqlx::query("DELETE FROM sync_items WHERE id = ?").bind(id).execute(&self.pool).await?;
+        Ok(())
+    }
+    async fn move_item(&self, id: &str, root_id: &str, folder_group: &str, _move_files: bool) -> Result<(), DbError> {
+        sqlx::query("UPDATE destinations SET root_id = ?, folder_group = ? WHERE item_id = ?")
+            .bind(root_id).bind(folder_group).bind(id).execute(&self.pool).await?;
+        Ok(())
+    }
+    async fn update_status(&self, id: &str, status: &str, commit: Option<&str>) -> Result<(), DbError> {
+        sqlx::query("UPDATE sync_items SET last_status = ?, last_synced_at = datetime('now'), last_commit = ? WHERE id = ?")
+            .bind(status).bind(commit).bind(id).execute(&self.pool).await?;
+        Ok(())
+    }
+}
+
+#[async_trait]
+impl DestinationRepository for SqliteRepository {
+    async fn create(&self, item_id: &str, dest: NewDestination) -> Result<Destination, DbError> {
+        let id = uuid::Uuid::new_v4().to_string();
+        sqlx::query("INSERT INTO destinations (id, item_id, root_id, folder_group, destination_name, mode) VALUES (?, ?, ?, ?, ?, ?)")
+            .bind(&id).bind(item_id).bind(&dest.root_id).bind(&dest.folder_group)
+            .bind(&dest.destination_name).bind(&dest.mode).execute(&self.pool).await?;
+        Ok(Destination { id, item_id: item_id.to_string(), root_id: dest.root_id,
+            folder_group: dest.folder_group, destination_name: dest.destination_name, mode: dest.mode })
+    }
+    async fn update(&self, dest_id: &str, patch: DestinationPatch) -> Result<Destination, DbError> {
+        let row = sqlx::query("SELECT * FROM destinations WHERE id = ?").bind(dest_id).fetch_optional(&self.pool).await?
+            .ok_or_else(|| DbError::NotFound(dest_id.to_string()))?;
+        let name = patch.destination_name.unwrap_or_else(|| row.get("destination_name"));
+        let mode = patch.mode.unwrap_or_else(|| row.get("mode"));
+        sqlx::query("UPDATE destinations SET destination_name = ?, mode = ? WHERE id = ?")
+            .bind(&name).bind(&mode).bind(dest_id).execute(&self.pool).await?;
+        Ok(Destination { id: row.get("id"), item_id: row.get("item_id"), root_id: row.get("root_id"),
+            folder_group: row.get("folder_group"), destination_name: name, mode })
+    }
+    async fn delete(&self, dest_id: &str) -> Result<(), DbError> {
+        sqlx::query("DELETE FROM destinations WHERE id = ?").bind(dest_id).execute(&self.pool).await?;
+        Ok(())
+    }
+    async fn list_by_item(&self, item_id: &str) -> Result<Vec<Destination>, DbError> {
+        let rows = sqlx::query("SELECT * FROM destinations WHERE item_id = ?").bind(item_id).fetch_all(&self.pool).await?;
+        Ok(rows.into_iter().map(|r| Destination { id: r.get("id"), item_id: r.get("item_id"),
+            root_id: r.get("root_id"), folder_group: r.get("folder_group"),
+            destination_name: r.get("destination_name"), mode: r.get("mode") }).collect())
+    }
+    async fn count_direct(&self, item_id: &str) -> Result<i64, DbError> {
+        let row = sqlx::query("SELECT COUNT(*) as cnt FROM destinations WHERE item_id = ? AND mode = 'direct'")
+            .bind(item_id).fetch_one(&self.pool).await?;
+        Ok(row.get("cnt"))
+    }
+}
+
+#[async_trait]
+impl SettingsRepository for SqliteRepository {
+    async fn get(&self, key: &str) -> Result<Option<String>, DbError> {
+        let row = sqlx::query("SELECT value FROM settings WHERE key = ?").bind(key).fetch_optional(&self.pool).await?;
+        Ok(row.map(|r| r.get("value")))
+    }
+    async fn set(&self, key: &str, value: &str) -> Result<(), DbError> {
+        sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
+            .bind(key).bind(value).execute(&self.pool).await?;
+        Ok(())
+    }
+    async fn get_all(&self) -> Result<HashMap<String, String>, DbError> {
+        let rows = sqlx::query("SELECT key, value FROM settings").fetch_all(&self.pool).await?;
+        Ok(rows.into_iter().map(|r| (r.get("key"), r.get("value"))).collect())
+    }
+}
+
+#[async_trait]
+impl ConfigRepository for SqliteRepository {
+    async fn export_config(&self) -> Result<Config, DbError> {
+        let roots = RootDirectoryRepository::list(self).await?;
+        let all_settings = self.get_all().await?;
+        let cache_ttl: u32 = all_settings.get("cache_ttl_days").and_then(|v| v.parse().ok()).unwrap_or(7);
+        let pause_timeout: u32 = all_settings.get("pause_timeout_hours").and_then(|v| v.parse().ok()).unwrap_or(24);
+        let root_dirs: Vec<_> = roots.iter().map(|r| crate::config::ConfigRootDirectory {
+            id: r.id.clone(), path: r.path.clone() }).collect();
+        let mut folder_groups = Vec::new();
+        for root in &roots {
+            for fg in self.list_by_root(&root.id).await? {
+                folder_groups.push(crate::config::ConfigFolderGroup { root_id: fg.root_id, path: fg.path });
+            }
+        }
+        let db_items = SyncItemRepository::list(self, ItemFilter::default()).await?;
+        let mut config_items = Vec::new();
+        for item in db_items {
+            let dests = self.list_by_item(&item.id).await?;
+            let config_dests: Vec<_> = dests.iter().map(|d| crate::config::ConfigDestination {
+                root_id: d.root_id.clone(), folder_group: d.folder_group.clone(),
+                destination_name: d.destination_name.clone(), mode: d.mode.clone() }).collect();
+            config_items.push(crate::config::ConfigItem {
+                source_url: item.source_url, repo_url: item.repo_url, branch: item.branch,
+                source_path: item.source_path, item_type: item.item_type, mirror: item.mirror,
+                proxy: item.proxy, exclude_patterns: item.exclude_patterns,
+                destinations: config_dests, schedule: None,
+            });
+        }
+        Ok(Config {
+            schema_version: 4,
+            settings: crate::config::ConfigSettings {
+                default_proxy: all_settings.get("default_proxy").cloned(), cache_ttl_days: cache_ttl,
+                db_path: all_settings.get("db_path").cloned(), pause_timeout_hours: pause_timeout,
+                git_path: all_settings.get("git_path").cloned(), theme: all_settings.get("theme").cloned(),
+            },
+            root_directories: root_dirs, folder_groups, items: config_items,
+            llm: crate::config::ConfigLlm {
+                api_key: all_settings.get("llm_api_key").cloned(),
+                model: all_settings.get("llm_model").cloned(),
+            },
+        })
+    }
+    async fn import_config(&self, config: &Config) -> Result<(), DbError> {
+        sqlx::query("DELETE FROM sync_items").execute(&self.pool).await?;
+        sqlx::query("DELETE FROM folder_groups").execute(&self.pool).await?;
+        sqlx::query("DELETE FROM root_directories").execute(&self.pool).await?;
+        for root in &config.root_directories {
+            sqlx::query("INSERT INTO root_directories (id, path) VALUES (?, ?)")
+                .bind(&root.id).bind(&root.path).execute(&self.pool).await?;
+        }
+        for fg in &config.folder_groups {
+            let id = uuid::Uuid::new_v4().to_string();
+            sqlx::query("INSERT INTO folder_groups (id, root_id, path) VALUES (?, ?, ?)")
+                .bind(&id).bind(&fg.root_id).bind(&fg.path).execute(&self.pool).await?;
+        }
+        for item in &config.items {
+            let id = uuid::Uuid::new_v4().to_string();
+            let excludes = serde_json::to_string(&item.exclude_patterns).unwrap_or_default();
+            sqlx::query(r#"INSERT INTO sync_items (id, source_url, repo_url, branch, source_path, item_type, mirror, proxy, exclude_patterns)
+                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"#)
+                .bind(&id).bind(&item.source_url).bind(&item.repo_url).bind(&item.branch)
+                .bind(&item.source_path).bind(&item.item_type).bind(item.mirror)
+                .bind(&item.proxy).bind(&excludes).execute(&self.pool).await?;
+            for dest in &item.destinations {
+                let dest_id = uuid::Uuid::new_v4().to_string();
+                sqlx::query("INSERT INTO destinations (id, item_id, root_id, folder_group, destination_name, mode) VALUES (?, ?, ?, ?, ?, ?)")
+                    .bind(&dest_id).bind(&id).bind(&dest.root_id).bind(&dest.folder_group)
+                    .bind(&dest.destination_name).bind(&dest.mode).execute(&self.pool).await?;
+            }
+        }
+        self.set("cache_ttl_days", &config.settings.cache_ttl_days.to_string()).await?;
+        self.set("pause_timeout_hours", &config.settings.pause_timeout_hours.to_string()).await?;
+        if let Some(ref theme) = config.settings.theme { self.set("theme", theme).await?; }
+        if let Some(ref proxy) = config.settings.default_proxy { self.set("default_proxy", proxy).await?; }
+        Ok(())
+    }
+}
+
+#[async_trait]
+impl DatabaseRepository for SqliteRepository {}
+
+fn row_to_sync_item(r: &sqlx::sqlite::SqliteRow) -> SyncItem {
+    let excludes_str: String = r.get("exclude_patterns");
+    let exclude_patterns: Vec<String> = serde_json::from_str(&excludes_str).unwrap_or_default();
+    let last_synced: Option<String> = r.get("last_synced_at");
+    SyncItem {
+        id: r.get("id"), source_url: r.get("source_url"), repo_url: r.get("repo_url"),
+        branch: r.get("branch"), source_path: r.get("source_path"), item_type: r.get("item_type"),
+        mirror: r.get("mirror"), proxy: r.get("proxy"), exclude_patterns,
+        last_status: r.get("last_status"),
+        last_synced_at: last_synced.and_then(|s| chrono::DateTime::parse_from_str(&s, "%+").ok().map(|d| d.with_timezone(&chrono::Utc))),
+        last_commit: r.get("last_commit"), created_at: chrono::Utc::now(),
+    }
+}
diff --git a/crates/core/tests/common.rs b/crates/core/tests/common.rs
new file mode 100644
index 0000000..46dc153
--- /dev/null
+++ b/crates/core/tests/common.rs
@@ -0,0 +1,24 @@
+use repomirror_core::db::SqliteRepository;
+use std::process::Command;
+use tempfile::TempDir;
+
+pub async fn setup_test_db() -> SqliteRepository {
+    let tmp = tempfile::NamedTempFile::new().unwrap();
+    let path = tmp.path().to_str().unwrap().to_string();
+    std::mem::forget(tmp);
+    SqliteRepository::new(&path).await.unwrap()
+}
+
+pub fn create_test_git_repo() -> TempDir {
+    let dir = tempfile::tempdir().unwrap();
+    Command::new("git").arg("init").current_dir(dir.path()).output().unwrap();
+    Command::new("git").args(["config", "user.email", "test@test.com"]).current_dir(dir.path()).output().unwrap();
+    Command::new("git").args(["config", "user.name", "Test"]).current_dir(dir.path()).output().unwrap();
+    dir
+}
+
+pub fn commit_file(dir: &std::path::Path, name: &str, content: &str) {
+    std::fs::write(dir.join(name), content).unwrap();
+    Command::new("git").args(["add", "."]).current_dir(dir).output().unwrap();
+    Command::new("git").args(["commit", "-m", &format!("add {}", name)]).current_dir(dir).output().unwrap();
+}
diff --git a/crates/core/tests/db_test.rs b/crates/core/tests/db_test.rs
new file mode 100644
index 0000000..9f067ae
--- /dev/null
+++ b/crates/core/tests/db_test.rs
@@ -0,0 +1,71 @@
+mod common;
+use common::setup_test_db;
+use repomirror_core::models::*;
+use repomirror_core::repository::*;
+
+#[tokio::test]
+async fn test_root_crud() {
+    let db = setup_test_db().await;
+    let root = RootDirectoryRepository::create(&db, "D:/test").await.unwrap();
+    assert_eq!(root.path, "D:/test");
+    assert_eq!(RootDirectoryRepository::list(&db).await.unwrap().len(), 1);
+    RootDirectoryRepository::delete(&db, &root.id).await.unwrap();
+    assert!(RootDirectoryRepository::list(&db).await.unwrap().is_empty());
+}
+
+#[tokio::test]
+async fn test_sync_item_crud() {
+    let db = setup_test_db().await;
+    let _root = RootDirectoryRepository::create(&db, "D:/test").await.unwrap();
+    let item = SyncItemRepository::create(&db, NewSyncItem {
+        source_url: "https://github.com/user/repo".into(), repo_url: "https://github.com/user/repo".into(),
+        branch: "main".into(), source_path: "".into(), item_type: "repo".into(),
+        mirror: false, proxy: None, exclude_patterns: vec![],
+    }).await.unwrap();
+    assert_eq!(SyncItemRepository::get(&db, &item.id).await.unwrap().unwrap().source_url, "https://github.com/user/repo");
+    let updated = SyncItemRepository::update(&db, &item.id, ItemPatch { mirror: Some(true), ..Default::default() }).await.unwrap();
+    assert!(updated.mirror);
+    SyncItemRepository::delete(&db, &item.id).await.unwrap();
+    assert!(SyncItemRepository::get(&db, &item.id).await.unwrap().is_none());
+}
+
+#[tokio::test]
+async fn test_destination_direct_count() {
+    let db = setup_test_db().await;
+    let root = RootDirectoryRepository::create(&db, "D:/test").await.unwrap();
+    let item = SyncItemRepository::create(&db, NewSyncItem {
+        source_url: "https://github.com/user/repo".into(), repo_url: "https://github.com/user/repo".into(),
+        branch: "".into(), source_path: "".into(), item_type: "repo".into(),
+        mirror: false, proxy: None, exclude_patterns: vec![],
+    }).await.unwrap();
+    DestinationRepository::create(&db, &item.id, NewDestination {
+        root_id: root.id, folder_group: "".into(), destination_name: "repo".into(), mode: "direct".into(),
+    }).await.unwrap();
+    assert_eq!(DestinationRepository::count_direct(&db, &item.id).await.unwrap(), 1);
+}
+
+#[tokio::test]
+async fn test_settings_upsert() {
+    let db = setup_test_db().await;
+    SettingsRepository::set(&db, "theme", "dark").await.unwrap();
+    assert_eq!(SettingsRepository::get(&db, "theme").await.unwrap(), Some("dark".into()));
+    SettingsRepository::set(&db, "theme", "light").await.unwrap();
+    assert_eq!(SettingsRepository::get(&db, "theme").await.unwrap(), Some("light".into()));
+}
+
+#[tokio::test]
+async fn test_cascade_delete() {
+    let db = setup_test_db().await;
+    let root = RootDirectoryRepository::create(&db, "D:/test").await.unwrap();
+    FolderGroupRepository::create(&db, &root.id, "group1").await.unwrap();
+    let item = SyncItemRepository::create(&db, NewSyncItem {
+        source_url: "https://github.com/user/repo".into(), repo_url: "https://github.com/user/repo".into(),
+        branch: "".into(), source_path: "".into(), item_type: "repo".into(),
+        mirror: false, proxy: None, exclude_patterns: vec![],
+    }).await.unwrap();
+    DestinationRepository::create(&db, &item.id, NewDestination {
+        root_id: root.id.clone(), folder_group: "group1".into(), destination_name: "repo".into(), mode: "direct".into(),
+    }).await.unwrap();
+    RootDirectoryRepository::delete(&db, &root.id).await.unwrap();
+    assert!(FolderGroupRepository::list_by_root(&db, &root.id).await.unwrap().is_empty());
+}
