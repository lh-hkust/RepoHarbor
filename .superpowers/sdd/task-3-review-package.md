diff --git a/crates/server/src/main.rs b/crates/server/src/main.rs
index 43868f6..76d4c6e 100644
--- a/crates/server/src/main.rs
+++ b/crates/server/src/main.rs
@@ -1,32 +1,40 @@
 use std::sync::atomic::{AtomicBool, Ordering};
 use std::sync::Arc;
 use std::time::Duration;
 use repoharbor_server::tray::{self, TrayAction, TrayCommand};
 use repoharbor_server::{state::AppState, routes};
 use tower_http::cors::CorsLayer;
 use tower_http::trace::TraceLayer;
 
+fn resolve_port(cli_port: Option<u16>, settings_port: Option<u16>) -> u16 {
+    cli_port
+        .or(settings_port)
+        .filter(|&p| p > 0)
+        .unwrap_or(8080)
+}
+
 #[tokio::main]
 async fn main() -> Result<(), Box<dyn std::error::Error>> {
     tracing_subscriber::fmt()
         .with_env_filter(tracing_subscriber::EnvFilter::from_default_env()
             .add_directive("repoharbor_server=debug".parse()?)
             .add_directive("tower_http=debug".parse()?))
         .init();
 
-    let port: u16 = std::env::args().position(|a| a == "--port")
+    let cli_port: Option<u16> = std::env::args().position(|a| a == "--port")
         .and_then(|i| std::env::args().nth(i + 1))
-        .and_then(|s| s.parse().ok()).unwrap_or(8080);
+        .and_then(|s| s.parse().ok());
 
-    let state = Arc::new(AppState::new().await?);
     let shutdown_flag = Arc::new(AtomicBool::new(false));
+    let state = Arc::new(AppState::new(shutdown_flag.clone()).await?);
+    let port = resolve_port(cli_port, state.settings.read().unwrap().listen_port);
 
     repoharbor_server::scheduler_loop::cleanup_orphaned_tasks(&state).await;
 
     let icon_dir = std::env::current_exe()?
         .parent()
         .ok_or("Cannot determine exe directory")?
         .to_path_buf();
 
     let (tray_cmd_tx, mut tray_action_rx) = match tray::spawn_tray_thread(&icon_dir) {
         Ok(result) => result,
@@ -119,10 +127,41 @@ async fn main() -> Result<(), Box<dyn std::error::Error>> {
                 tokio::time::sleep(Duration::from_millis(500)).await;
             }
         },
     ).await;
 
     let _ = tray_cmd_tx.send(TrayCommand::Shutdown).await;
     tokio::time::sleep(Duration::from_millis(500)).await;
 
     Ok(())
 }
+
+#[cfg(test)]
+mod tests {
+    use super::*;
+
+    #[test]
+    fn test_resolve_port_none_none() {
+        assert_eq!(resolve_port(None, None), 8080);
+    }
+
+    #[test]
+    fn test_resolve_port_zero() {
+        assert_eq!(resolve_port(Some(0), None), 8080);
+        assert_eq!(resolve_port(None, Some(0)), 8080);
+    }
+
+    #[test]
+    fn test_resolve_port_cli_overrides_settings() {
+        assert_eq!(resolve_port(Some(9090), Some(8080)), 9090);
+    }
+
+    #[test]
+    fn test_resolve_port_settings_only() {
+        assert_eq!(resolve_port(None, Some(9090)), 9090);
+    }
+
+    #[test]
+    fn test_resolve_port_max_port() {
+        assert_eq!(resolve_port(None, Some(65535)), 65535);
+    }
+}
diff --git a/crates/server/src/state.rs b/crates/server/src/state.rs
index b67a11e..104bcce 100644
--- a/crates/server/src/state.rs
+++ b/crates/server/src/state.rs
@@ -1,32 +1,34 @@
 use std::collections::{HashMap, HashSet};
+use std::sync::atomic::AtomicBool;
 use std::sync::{Arc, RwLock};
 use tokio::sync::Mutex;
 use uuid::Uuid;
 use repoharbor_core::db::SqliteRepository;
 use repoharbor_core::models::{CachedPreview, Settings};
 use repoharbor_core::repository::DatabaseRepository;
 use repoharbor_core::task_manager::{InMemoryTaskManager, TaskManager};
 use repoharbor_core::paths;
 
 pub struct AppState {
     pub db: Arc<dyn DatabaseRepository>,
     pub preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>,
     pub settings: Arc<RwLock<Settings>>,
     pub cache_dir: std::path::PathBuf,
     pub scheduler_enabled: Arc<RwLock<bool>>,
     pub task_manager: Arc<dyn TaskManager>,
     pub dock_migration_locks: Arc<std::sync::Mutex<HashSet<String>>>,
+    pub shutdown_flag: Arc<AtomicBool>,
 }
 
 impl AppState {
-    pub async fn new() -> Result<Self, Box<dyn std::error::Error>> {
+    pub async fn new(shutdown_flag: Arc<AtomicBool>) -> Result<Self, Box<dyn std::error::Error>> {
         let tmp_settings = Settings::default();
         let db_path = paths::resolve_db_path(&tmp_settings);
         if let Some(parent) = db_path.parent() { std::fs::create_dir_all(parent)?; }
         let db = SqliteRepository::new(db_path.to_str().unwrap()).await?;
         let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
         let settings_map = db_arc.get_all().await?;
         let settings = Settings {
             default_proxy: settings_map.get("default_proxy").cloned(),
             cache_ttl_days: settings_map.get("cache_ttl_days").and_then(|v| v.parse().ok()).unwrap_or(7),
             db_path: settings_map.get("db_path").cloned(),
@@ -36,20 +38,22 @@ impl AppState {
             llm_api_key: settings_map.get("llm_api_key").cloned(),
             llm_model: settings_map.get("llm_model").cloned(),
             llm_endpoint: settings_map.get("llm_endpoint").cloned(),
             llm_api_format: settings_map.get("llm_api_format").cloned(),
             language: settings_map.get("language").cloned(),
             font_size: settings_map.get("font_size").cloned(),
             log_retention_days: settings_map.get("log_retention_days").and_then(|v| v.parse().ok()).unwrap_or(30),
             log_retention_count: settings_map.get("log_retention_count").and_then(|v| v.parse().ok()).unwrap_or(1000),
             wizard_completed: settings_map.get("wizard_completed").cloned(),
             scheduled_checksum_action: settings_map.get("scheduled_checksum_action").cloned().or_else(|| Some("skip_mismatched".to_string())),
+            listen_port: settings_map.get("listen_port").and_then(|v| v.parse().ok()),
+            auto_start: settings_map.get("auto_start").map(|v| v == "true"),
         };
         let cache_dir = paths::resolve_cache_dir(&settings);
         std::fs::create_dir_all(&cache_dir)?;
         let preview_cache = Arc::new(Mutex::new(HashMap::new()));
         let settings_arc = Arc::new(RwLock::new(settings));
         let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
         let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
             db_arc.clone(),
             cache_dir.clone(),
             settings_arc.clone(),
@@ -58,13 +62,14 @@ impl AppState {
             dock_migration_locks.clone(),
         ));
         Ok(Self {
             db: db_arc,
             preview_cache,
             settings: settings_arc,
             cache_dir,
             scheduler_enabled: Arc::new(RwLock::new(settings_map.get("scheduler_enabled").map(|v| v == "true").unwrap_or(true))),
             task_manager,
             dock_migration_locks,
+            shutdown_flag,
         })
     }
 }
diff --git a/crates/server/tests/async_api_test.rs b/crates/server/tests/async_api_test.rs
index ca24ca5..10605b1 100644
--- a/crates/server/tests/async_api_test.rs
+++ b/crates/server/tests/async_api_test.rs
@@ -54,20 +54,21 @@ async fn setup_test_state() -> Arc<AppState> {
         ));
 
     Arc::new(AppState {
         db: db_arc,
         preview_cache,
         settings,
         cache_dir,
         scheduler_enabled: Arc::new(RwLock::new(true)),
         task_manager,
         dock_migration_locks,
+        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
     })
 }
 
 async fn get_item_id(state: &Arc<AppState>) -> String {
     let item_db: &dyn SyncItemRepository = &*state.db;
     let items = item_db
         .list(ItemFilter::default())
         .await
         .unwrap();
     items[0].id.clone()
diff --git a/crates/server/tests/async_task_manager_tests.rs b/crates/server/tests/async_task_manager_tests.rs
index a83cd86..68acea6 100644
--- a/crates/server/tests/async_task_manager_tests.rs
+++ b/crates/server/tests/async_task_manager_tests.rs
@@ -62,20 +62,21 @@ async fn setup_test_state(max_concurrent: usize) -> Arc<AppState> {
     ));
 
     Arc::new(AppState {
         db: db_arc,
         preview_cache,
         settings,
         cache_dir,
         scheduler_enabled: Arc::new(RwLock::new(true)),
         task_manager,
         dock_migration_locks,
+        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
     })
 }
 
 async fn get_item_id(state: &Arc<AppState>) -> String {
     let item_db: &dyn SyncItemRepository = &*state.db;
     let items = item_db.list(ItemFilter::default()).await.unwrap();
     items[0].id.clone()
 }
 
 async fn get_dock_id(state: &Arc<AppState>) -> String {
diff --git a/crates/server/tests/classify_api_test.rs b/crates/server/tests/classify_api_test.rs
index e7c59c6..7daa503 100644
--- a/crates/server/tests/classify_api_test.rs
+++ b/crates/server/tests/classify_api_test.rs
@@ -51,20 +51,21 @@ async fn setup_test_state() -> Arc<AppState> {
         ));
 
     Arc::new(AppState {
         db: db_arc,
         preview_cache,
         settings,
         cache_dir,
         scheduler_enabled: Arc::new(RwLock::new(true)),
         task_manager,
         dock_migration_locks,
+        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
     })
 }
 
 #[tokio::test]
 #[ignore]
 async fn test_classify_normal() {
     let state = setup_test_state().await;
     let app = routes::create_router(state);
 
     let req = Request::builder()
diff --git a/crates/server/tests/orphan_cleanup_test.rs b/crates/server/tests/orphan_cleanup_test.rs
index 995b533..429f364 100644
--- a/crates/server/tests/orphan_cleanup_test.rs
+++ b/crates/server/tests/orphan_cleanup_test.rs
@@ -60,20 +60,21 @@ async fn setup_test_state() -> Arc<AppState> {
         ));
 
     Arc::new(AppState {
         db: db_arc,
         preview_cache,
         settings,
         cache_dir,
         scheduler_enabled: Arc::new(RwLock::new(true)),
         task_manager,
         dock_migration_locks,
+        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
     })
 }
 
 async fn get_item_id(state: &Arc<AppState>) -> String {
     let item_db: &dyn SyncItemRepository = &*state.db;
     let items = item_db.list(ItemFilter::default()).await.unwrap();
     items[0].id.clone()
 }
 
 async fn get_dock_id(state: &Arc<AppState>) -> String {
diff --git a/crates/server/tests/scheduler_test.rs b/crates/server/tests/scheduler_test.rs
index 998ebc6..3b91b6b 100644
--- a/crates/server/tests/scheduler_test.rs
+++ b/crates/server/tests/scheduler_test.rs
@@ -50,20 +50,21 @@ async fn setup_test_state(max_concurrent: usize, scheduler_enabled: bool) -> Arc
         ));
 
     Arc::new(AppState {
         db: db_arc,
         preview_cache,
         settings,
         cache_dir,
         scheduler_enabled: Arc::new(RwLock::new(scheduler_enabled)),
         task_manager,
         dock_migration_locks,
+        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
     })
 }
 
 #[tokio::test]
 async fn test_available_permits_through_trait() {
     let state = setup_test_state(4, true).await;
     let tm: &dyn TaskManager = &*state.task_manager;
     assert_eq!(tm.available_permits(), 4);
 }
 
diff --git a/crates/server/tests/settings_test.rs b/crates/server/tests/settings_test.rs
index aa2ce92..0de36d2 100644
--- a/crates/server/tests/settings_test.rs
+++ b/crates/server/tests/settings_test.rs
@@ -52,20 +52,21 @@ async fn setup_test_state() -> Arc<AppState> {
         ));
 
     Arc::new(AppState {
         db: db_arc,
         preview_cache,
         settings,
         cache_dir,
         scheduler_enabled: Arc::new(RwLock::new(true)),
         task_manager,
         dock_migration_locks,
+        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
     })
 }
 
 #[tokio::test]
 async fn test_get_settings_returns_scheduled_checksum_action_default() {
     let state = setup_test_state().await;
     let app = routes::create_router(state);
 
     let req = Request::builder()
         .method("GET")
diff --git a/crates/server/tests/sse_test.rs b/crates/server/tests/sse_test.rs
index 732bd65..5f89c6a 100644
--- a/crates/server/tests/sse_test.rs
+++ b/crates/server/tests/sse_test.rs
@@ -52,20 +52,21 @@ async fn setup_test_state() -> Arc<AppState> {
         ));
 
     Arc::new(AppState {
         db: db_arc,
         preview_cache,
         settings,
         cache_dir,
         scheduler_enabled: Arc::new(RwLock::new(true)),
         task_manager,
         dock_migration_locks,
+        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
     })
 }
 
 async fn get_item_id(state: &Arc<AppState>) -> String {
     let item_db: &dyn SyncItemRepository = &*state.db;
     let items = item_db
         .list(ItemFilter::default())
         .await
         .unwrap();
     items[0].id.clone()
