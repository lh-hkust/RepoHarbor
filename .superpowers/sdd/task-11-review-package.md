# Task 11 Review Package

## Change
- **Task**: Task 11: REST API Routes — Items, Destinations, Sync
- **Commit**: 17635fa
- **Base**: 2cae562
- **Diff**: 219 insertions, 1 deletion, 4 files

## Risk Signals Hit
- **diff > 200 lines**: 219 lines
- **Public API**: New route handlers (expected)

## Files Changed
1. `crates/server/src/routes/items.rs` — 88 lines (new)
2. `crates/server/src/routes/destinations.rs` — 31 lines (new)
3. `crates/server/src/routes/sync.rs` — 91 lines (new)
4. `crates/server/src/routes/mod.rs` — 10 lines (modified, +9 -1)

## Full Diff

```diff
diff --git a/crates/server/src/routes/destinations.rs b/crates/server/src/routes/destinations.rs
index e69de29..de3747e 100644
--- a/crates/server/src/routes/destinations.rs
+++ b/crates/server/src/routes/destinations.rs
@@ -0,0 +1,31 @@
+use axum::{extract::{Path, State}, Json};
+use std::sync::Arc;
+use crate::state::AppState;
+use crate::routes::error::ApiError;
+use repomirror_core::models::*;
+use repomirror_core::repository::DestinationRepository;
+
+pub async fn create_destination(State(state): State<Arc<AppState>>, Path(item_id): Path<String>, Json(dest): Json<NewDestination>) -> Result<Json<Destination>, ApiError> {
+    let db: &dyn DestinationRepository = &*state.db;
+    if dest.mode == "direct" {
+        let count = db.count_direct(&item_id).await?;
+        if count >= 1 { return Err(ApiError::Conflict("Item already has a direct destination".into())); }
+    }
+    Ok(Json(db.create(&item_id, dest).await?))
+}
+
+pub async fn update_destination(State(state): State<Arc<AppState>>, Path((_item_id, dest_id)): Path<(String, String)>, Json(patch): Json<DestinationPatch>) -> Result<Json<Destination>, ApiError> {
+    let db: &dyn DestinationRepository = &*state.db;
+    Ok(Json(db.update(&dest_id, patch).await?))
+}
+
+pub async fn delete_destination(State(state): State<Arc<AppState>>, Path((_item_id, dest_id)): Path<(String, String)>) -> Result<Json<serde_json::Value>, ApiError> {
+    let db: &dyn DestinationRepository = &*state.db;
+    db.delete(&dest_id).await?;
+    Ok(Json(serde_json::json!({"status": "ok"})))
+}
+
+pub async fn list_destinations(State(state): State<Arc<AppState>>, Path(item_id): Path<String>) -> Result<Json<Vec<Destination>>, ApiError> {
+    let db: &dyn DestinationRepository = &*state.db;
+    Ok(Json(db.list_by_item(&item_id).await?))
+}
diff --git a/crates/server/src/routes/items.rs b/crates/server/src/routes/items.rs
index e69de29..79533b0 100644
--- a/crates/server/src/routes/items.rs
+++ b/crates/server/src/routes/items.rs
@@ -0,0 +1,88 @@
+use axum::{extract::{Path, Query, State}, Json};
+use std::sync::Arc;
+use serde::Deserialize;
+use crate::state::AppState;
+use crate::routes::error::ApiError;
+use repomirror_core::models::*;
+use repomirror_core::repository::{SyncItemRepository, DestinationRepository};
+
+#[derive(Deserialize)]
+pub struct CreateItemsRequest { pub urls: Vec<String>, pub root_id: String, pub folder_group: String }
+
+struct ParsedUrl { source_url: String, repo_url: String, branch: String, source_path: String, item_type: String, repo_name: String }
+
+fn parse_github_url(url: &str) -> Result<ParsedUrl, ApiError> {
+    if !url.starts_with("https://github.com/") {
+        return Err(ApiError::BadRequest(format!("Invalid URL: {}", url)));
+    }
+    let parts: Vec<&str> = url.strip_prefix("https://github.com/").unwrap().splitn(4, '/').collect();
+    if parts.len() < 2 { return Err(ApiError::BadRequest("Invalid GitHub URL".into())); }
+    let (owner, repo) = (parts[0], parts[1]);
+    let repo_url = format!("https://github.com/{}/{}", owner, repo);
+    let repo_name = repo.to_string();
+    let mut branch = String::new();
+    let mut source_path = String::new();
+    let mut item_type = "repo".to_string();
+    if parts.len() >= 4 && parts[2] == "tree" {
+        branch = parts[3].to_string();
+        item_type = "directory".to_string();
+        if let Some(idx) = branch.find('/') {
+            source_path = branch[idx + 1..].to_string();
+            branch = branch[..idx].to_string();
+        }
+    }
+    Ok(ParsedUrl { source_url: url.to_string(), repo_url, branch, source_path, item_type, repo_name })
+}
+
+pub async fn create_items(State(state): State<Arc<AppState>>, Json(req): Json<CreateItemsRequest>) -> Result<Json<Vec<SyncItem>>, ApiError> {
+    let mut items = Vec::new();
+    for url in &req.urls {
+        let parsed = parse_github_url(url)?;
+        let item_db: &dyn SyncItemRepository = &*state.db;
+        let item = item_db.create(NewSyncItem {
+            source_url: parsed.source_url, repo_url: parsed.repo_url,
+            branch: parsed.branch, source_path: parsed.source_path,
+            item_type: parsed.item_type, mirror: false, proxy: None, exclude_patterns: vec![],
+        }).await?;
+        let dest_db: &dyn DestinationRepository = &*state.db;
+        dest_db.create(&item.id, NewDestination {
+            root_id: req.root_id.clone(), folder_group: req.folder_group.clone(),
+            destination_name: parsed.repo_name, mode: "direct".into(),
+        }).await?;
+        items.push(item);
+    }
+    Ok(Json(items))
+}
+
+#[derive(Deserialize)]
+pub struct ListQuery { pub root_id: Option<String>, pub folder_group: Option<String>, pub status: Option<String> }
+
+pub async fn list_items(State(state): State<Arc<AppState>>, Query(q): Query<ListQuery>) -> Result<Json<Vec<SyncItem>>, ApiError> {
+    let db: &dyn SyncItemRepository = &*state.db;
+    Ok(Json(db.list(ItemFilter { root_id: q.root_id, folder_group: q.folder_group, status: q.status }).await?))
+}
+
+pub async fn get_item(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<SyncItem>, ApiError> {
+    let db: &dyn SyncItemRepository = &*state.db;
+    Ok(Json(db.get(&id).await?.ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?))
+}
+
+pub async fn update_item(State(state): State<Arc<AppState>>, Path(id): Path<String>, Json(patch): Json<ItemPatch>) -> Result<Json<SyncItem>, ApiError> {
+    let db: &dyn SyncItemRepository = &*state.db;
+    Ok(Json(db.update(&id, patch).await?))
+}
+
+pub async fn delete_item(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<serde_json::Value>, ApiError> {
+    let db: &dyn SyncItemRepository = &*state.db;
+    db.delete(&id).await?;
+    Ok(Json(serde_json::json!({"status": "ok"})))
+}
+
+#[derive(Deserialize)]
+pub struct MoveBody { pub root_id: String, pub folder_group: String, pub move_files: bool }
+
+pub async fn move_item(State(state): State<Arc<AppState>>, Path(id): Path<String>, Json(body): Json<MoveBody>) -> Result<Json<serde_json::Value>, ApiError> {
+    let db: &dyn SyncItemRepository = &*state.db;
+    db.move_item(&id, &body.root_id, &body.folder_group, body.move_files).await?;
+    Ok(Json(serde_json::json!({"status": "ok"})))
+}
diff --git a/crates/server/src/routes/mod.rs b/crates/server/src/routes/mod.rs
index 1059e20..9d5be4a 100644
--- a/crates/server/src/routes/mod.rs
+++ b/crates/server/src/routes/mod.rs
@@ -9,7 +9,7 @@ pub mod settings;
 pub mod error;
 
 use axum::Router;
-use axum::routing::{get, post, delete};
+use axum::routing::{get, post, delete, patch};
 use std::sync::Arc;
 use crate::state::AppState;
 
@@ -24,5 +24,13 @@ pub fn create_router(state: Arc<AppState>) -> Router {
         .route("/api/settings", get(settings::get_settings).put(settings::update_settings))
         .route("/api/fs/browse", get(filesystem::browse))
         .route("/api/fs/validate", post(filesystem::validate))
+        .route("/api/items", post(items::create_items).get(items::list_items))
+        .route("/api/items/:id", get(items::get_item).patch(items::update_item).delete(items::delete_item))
+        .route("/api/items/:id/move", post(items::move_item))
+        .route("/api/items/:id/destinations", get(destinations::list_destinations).post(destinations::create_destination))
+        .route("/api/items/:id/destinations/:dest_id", patch(destinations::update_destination).delete(destinations::delete_destination))
+        .route("/api/sync/preview", post(sync::preview))
+        .route("/api/sync/execute", post(sync::execute))
+        .route("/api/sync/cancel", post(sync::cancel))
         .with_state(state)
 }
diff --git a/crates/server/src/routes/sync.rs b/crates/server/src/routes/sync.rs
index e69de29..c993321 100644
--- a/crates/server/src/routes/sync.rs
+++ b/crates/server/src/routes/sync.rs
@@ -0,0 +1,91 @@
+use axum::{extract::State, Json};
+use std::sync::Arc;
+use serde::{Deserialize, Serialize};
+use crate::state::AppState;
+use crate::routes::error::ApiError;
+use repomirror_core::models::*;
+use repomirror_core::repository::{SyncItemRepository, DestinationRepository, RootDirectoryRepository};
+use repomirror_core::sync::{prepare_source, compare_trees, apply_sync, detect_exceptions};
+use uuid::Uuid;
+use chrono::Utc;
+
+#[derive(Deserialize)]
+pub struct PreviewRequest { pub item_ids: Vec<String> }
+
+#[derive(Serialize)]
+pub struct PreviewResponse {
+    pub preview_id: Uuid, pub commit: String,
+    pub changes: Vec<PreviewChange>,
+    pub exceptions: Vec<repomirror_core::error::SyncException>,
+}
+
+pub async fn preview(State(state): State<Arc<AppState>>, Json(req): Json<PreviewRequest>) -> Result<Json<Vec<PreviewResponse>>, ApiError> {
+    let mut results = Vec::new();
+    for item_id in &req.item_ids {
+        let item_db: &dyn SyncItemRepository = &*state.db;
+        let item = item_db.get(item_id).await?.ok_or_else(|| ApiError::NotFound(format!("Item {} not found", item_id)))?;
+        let default_proxy = state.settings.read().unwrap().default_proxy.clone();
+        let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());
+        let (source_dir, commit) = prepare_source(&item, &state.cache_dir, proxy).map_err(ApiError::from)?;
+        let dest_db: &dyn DestinationRepository = &*state.db;
+        let dest = dest_db.list_by_item(item_id).await?.into_iter().find(|d| d.mode == "direct")
+            .ok_or_else(|| ApiError::NotFound("No direct destination".into()))?;
+        let root_db: &dyn RootDirectoryRepository = &*state.db;
+        let root = root_db.get(&dest.root_id).await?.ok_or_else(|| ApiError::NotFound("Root not found".into()))?;
+        let dest_dir = std::path::PathBuf::from(&root.path).join(&dest.folder_group).join(&dest.destination_name);
+        let changes = compare_trees(&source_dir, &dest_dir, &item.exclude_patterns);
+        let exceptions = detect_exceptions(&changes, &source_dir, &dest_dir);
+        let preview_id = Uuid::new_v4();
+        let now = Utc::now();
+        let expires_at = now + chrono::Duration::minutes(5);
+        let cached = CachedPreview {
+            preview_id, item_id: item_id.clone(), commit: commit.clone(),
+            cache_dir: source_dir.clone(), changes: changes.clone(),
+            exceptions: exceptions.clone(), created_at: now, expires_at,
+        };
+        state.preview_cache.lock().await.insert(preview_id, cached);
+        results.push(PreviewResponse { preview_id, commit, changes, exceptions });
+    }
+    Ok(Json(results))
+}
+
+#[derive(Deserialize)]
+pub struct ExecuteRequest { pub preview_id: Uuid, pub force: Option<bool> }
+
+#[derive(Serialize)]
+pub struct ExecuteResponse { pub result: SyncResult, pub status: String }
+
+pub async fn execute(State(state): State<Arc<AppState>>, Json(req): Json<ExecuteRequest>) -> Result<Json<ExecuteResponse>, ApiError> {
+    let cached = state.preview_cache.lock().await.get(&req.preview_id).cloned();
+    let cached = match cached {
+        Some(c) if c.expires_at > Utc::now() => c,
+        Some(_) => return Err(ApiError::BadRequest("Preview expired".into())),
+        None => return Err(ApiError::NotFound("Preview not found or expired".into())),
+    };
+    if !req.force.unwrap_or(false) && !cached.exceptions.is_empty() {
+        return Ok(Json(ExecuteResponse {
+            result: SyncResult { files_added: 0, files_modified: 0, files_deleted: 0 },
+            status: "paused".into(),
+        }));
+    }
+    let item_db: &dyn SyncItemRepository = &*state.db;
+    let item = item_db.get(&cached.item_id).await?.ok_or_else(|| ApiError::NotFound("Item not found".into()))?;
+    let dest_db: &dyn DestinationRepository = &*state.db;
+    let dest = dest_db.list_by_item(&cached.item_id).await?.into_iter().find(|d| d.mode == "direct")
+        .ok_or_else(|| ApiError::NotFound("No direct destination".into()))?;
+    let root_db: &dyn RootDirectoryRepository = &*state.db;
+    let root = root_db.get(&dest.root_id).await?.ok_or_else(|| ApiError::NotFound("Root not found".into()))?;
+    let dest_dir = std::path::PathBuf::from(&root.path).join(&dest.folder_group).join(&dest.destination_name);
+    let result = apply_sync(&cached.cache_dir, &dest_dir, item.mirror, &item.exclude_patterns).map_err(ApiError::from)?;
+    item_db.update_status(&cached.item_id, "success", Some(&cached.commit)).await?;
+    state.preview_cache.lock().await.remove(&req.preview_id);
+    Ok(Json(ExecuteResponse { result, status: "success".into() }))
+}
+
+#[derive(Deserialize)]
+pub struct CancelRequest { pub preview_id: Uuid }
+
+pub async fn cancel(State(state): State<Arc<AppState>>, Json(req): Json<CancelRequest>) -> Result<Json<serde_json::Value>, ApiError> {
+    state.preview_cache.lock().await.remove(&req.preview_id);
+    Ok(Json(serde_json::json!({"status": "cancelled"})))
+}
```

## Context

### Core crate sync functions used:
- `prepare_source(item: &SyncItem, cache_dir: &Path, proxy: Option<&str>) -> Result<(PathBuf, String), SyncError>` — clones repo to cache_dir/item.id
- `compare_trees(source: &Path, dest: &Path, excludes: &[String]) -> Vec<PreviewChange>` — compares files
- `apply_sync(source: &Path, dest: &Path, mirror: bool, excludes: &[String]) -> Result<SyncResult, SyncError>` — writes/deletes files
- `detect_exceptions(changes: &[PreviewChange], source: &Path, dest: &Path) -> Vec<SyncException>` — mass deletion + license change

### Repository trait methods used:
- `SyncItemRepository`: create, get, list, update, delete, move_item, update_status
- `DestinationRepository`: create, update, delete, list_by_item, count_direct
- `RootDirectoryRepository`: get

### AppState fields:
- `db: Arc<dyn DatabaseRepository>` — trait object
- `preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>` — in-memory preview cache
- `settings: Arc<RwLock<Settings>>` — settings with default_proxy
- `cache_dir: PathBuf` — clone cache directory

## Review Focus Areas

1. **Partial failure in `create_items`**: If destination creation fails after item creation, the item is orphaned
2. **Preview cache TTL**: Hardcoded 5 minutes instead of using `settings.cache_ttl_days`
3. **Error handling in `execute`**: If `apply_sync` fails, `update_status` is not called (item status not updated to "failed")
4. **`preview` partial failure**: If one item fails in a multi-item preview, already-processed items' cache entries are not cleaned up
5. **Path traversal in `parse_github_url`**: The URL parsing seems safe (only processes github.com URLs)
6. **Concurrency**: `preview_cache` Mutex is held during `prepare_source` (long git operation) — potential bottleneck
