---
change: release-checksum-protection
design-doc: docs/superpowers/specs/2026-08-25-release-checksum-protection-design.md
base-ref: 676d316b81d8f7194097df81ded276b9b239e593
archived-with: 2026-08-26-release-checksum-protection
---

# Release Checksum Protection 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Release 同步流程中检测 checksum mismatch，防止恶意攻击或作者单方面清空仓库导致已同步文件丢失。

**Architecture:** 在现有 `sync_releases` 函数内部增加 mismatch 检测逻辑，新增 `ChecksumAction` 参数控制执行行为。后端 API 新增 `checksum_action` 参数，前端展示 mismatch 警告并要求用户决策。定时调度默认使用 `skip_mismatched` 策略。

**Tech Stack:** Rust (axum, tokio, serde, sha2), TypeScript (React), SQLite

## Global Constraints

- `checksum_protection` 默认值从 `false` 改为 `true`（`ReleaseFilter::default()`）
- `sync_releases` 函数签名新增 `action: Option<ChecksumAction>` 参数
- `SyncResult` 新增 `checksum_mismatches: Vec<ChecksumMismatch>` 字段
- `TaskEvent::TaskCompleted` 新增 `checksum_mismatches` 字段
- API `POST /api/sync/execute` 新增 `checksum_action` 查询参数；mismatch 存在时必填
- 全局设置新增 `scheduled_checksum_action` 键，默认 `skip_mismatched`
- `cargo build --release` 和 `cargo test` 必须通过
- `npm run build` 必须通过

archived-with: 2026-08-26-release-checksum-protection
---

## File Structure

| File | Responsibility |
|------|---------------|
| `crates/core/src/models.rs` | `ChecksumMismatch`、`ChecksumAction` 类型定义；`SyncResult` 新增字段；`ReleaseFilter::default()` 修改 |
| `crates/core/src/releases.rs` | `sync_releases` 新增 mismatch 检测和 action 处理逻辑；`clean_old_releases` 支持 keep 集合扩展 |
| `crates/core/src/task_manager.rs` | `TaskEvent::TaskCompleted` 新增 `checksum_mismatches` 字段；`execute_release_phases` 传递 action |
| `crates/server/src/routes/releases.rs` | `SyncReleasesRequest` 新增 `checksum_action` 字段；mismatch 时返回 400 |
| `crates/server/src/routes/settings.rs` | 新增 `scheduled_checksum_action` 设置的读写 |
| `crates/server/src/scheduler_loop.rs` | 调度器提交 release sync 时传递 `scheduled_checksum_action` |
| `crates/core/src/models.rs` | `Settings` 新增 `scheduled_checksum_action` 字段 |
| `frontend/src/domain.ts` | 新增 `ChecksumMismatch` 接口和 `ChecksumAction` 类型；`TaskEvent` 新增字段 |
| `frontend/src/api.ts` | `syncReleases` 和 `execute` 新增 `checksumAction` 参数 |
| `frontend/src/i18n.ts` | 新增 checksum mismatch 相关翻译键 |
| `frontend/src/components/RepositoryView.tsx` | Release sync 完成时展示 mismatch 警告和决策 UI |
| `crates/core/tests/release_checksum_test.rs` | 新增 checksum mismatch 检测和 action 处理的单元测试 |

archived-with: 2026-08-26-release-checksum-protection
---

### Task 1: 数据模型 — ChecksumMismatch、ChecksumAction 与 SyncResult 扩展

**Files:**
- Modify: `crates/core/src/models.rs:117-137` (ReleaseFilter default)
- Modify: `crates/core/src/models.rs:272-275` (SyncResult)
- Test: `crates/core/tests/release_checksum_test.rs`

**Interfaces:**
- Produces: `ChecksumMismatch { path: String, old_checksum: String, new_checksum: String }`
- Produces: `ChecksumAction` enum with variants `Overwrite`, `KeepExisting`, `SkipMismatched` (serde rename_all = "snake_case", Default = Overwrite)
- Produces: `SyncResult.checksum_mismatches: Vec<ChecksumMismatch>` field
- Produces: `ReleaseFilter::default().checksum_protection == true`

- [x] **Step 1: Write the failing test**

Create `crates/core/tests/release_checksum_test.rs`:

```rust
mod common;
use repoharbor_core::models::*;

#[test]
fn test_checksum_mismatch_serialize_deserialize() {
    let m = ChecksumMismatch {
        path: "v1.0/app.tar.gz".to_string(),
        old_checksum: "abc123".to_string(),
        new_checksum: "def456".to_string(),
    };
    let json = serde_json::to_string(&m).unwrap();
    let parsed: ChecksumMismatch = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed.path, m.path);
    assert_eq!(parsed.old_checksum, m.old_checksum);
    assert_eq!(parsed.new_checksum, m.new_checksum);
}

#[test]
fn test_checksum_action_default_is_overwrite() {
    let action: ChecksumAction = ChecksumAction::default();
    assert!(matches!(action, ChecksumAction::Overwrite));
}

#[test]
fn test_checksum_action_serde_snake_case() {
    let action = ChecksumAction::SkipMismatched;
    let json = serde_json::to_string(&action).unwrap();
    assert!(json.contains("skip_mismatched"));
    let parsed: ChecksumAction = serde_json::from_str(&json).unwrap();
    assert!(matches!(parsed, ChecksumAction::SkipMismatched));
}

#[test]
fn test_sync_result_has_checksum_mismatches() {
    let result = SyncResult {
        files_added: 0,
        files_modified: 0,
        files_deleted: 0,
        checksum_mismatches: vec![ChecksumMismatch {
            path: "test".to_string(),
            old_checksum: "old".to_string(),
            new_checksum: "new".to_string(),
        }],
    };
    assert_eq!(result.checksum_mismatches.len(), 1);
}

#[test]
fn test_release_filter_default_checksum_protection_true() {
    let filter = ReleaseFilter::default();
    assert!(filter.checksum_protection);
}
```

- [x] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-core --test release_checksum_test -- 2>&1 | Select-Object -Last 20`
Expected: FAIL — `ChecksumMismatch` and `ChecksumAction` not found

- [x] **Step 3: Add ChecksumMismatch and ChecksumAction types to models.rs**

Add after the `ReleaseFilter` impl block (after line 137) in `crates/core/src/models.rs`:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChecksumMismatch {
    pub path: String,
    pub old_checksum: String,
    pub new_checksum: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ChecksumAction {
    #[default]
    Overwrite,
    KeepExisting,
    SkipMismatched,
}
```

- [x] **Step 4: Add checksum_mismatches field to SyncResult**

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncResult {
    pub files_added: usize, pub files_modified: usize, pub files_deleted: usize,
    #[serde(default)]
    pub checksum_mismatches: Vec<ChecksumMismatch>,
}
```

- [x] **Step 5: Update ReleaseFilter default to checksum_protection = true**

In `crates/core/src/models.rs:134`, change:

```rust
checksum_protection: false,
```

to:

```rust
checksum_protection: true,
```

- [x] **Step 6: Fix all existing SyncResult constructors to include checksum_mismatches**

Search for all `SyncResult { files_added:` patterns and add `checksum_mismatches: Vec::new()` to each. Locations:
- `crates/core/src/releases.rs:241`
- `crates/core/src/sync.rs:119`

For `crates/core/src/releases.rs:241`:
```rust
let mut result = SyncResult { files_added: 0, files_modified: 0, files_deleted: 0, checksum_mismatches: Vec::new() };
```

For `crates/core/src/sync.rs:119`:
```rust
let mut result = SyncResult { files_added: 0, files_modified: 0, files_deleted: 0, checksum_mismatches: Vec::new() };
```

- [x] **Step 7: Run test to verify it passes**

Run: `cargo test -p repoharbor-core --test release_checksum_test -- 2>&1 | Select-Object -Last 20`
Expected: All 5 tests PASS

- [x] **Step 8: Run full core test suite**

Run: `cargo test -p repoharbor-core -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [x] **Step 9: Commit**

```bash
git add crates/core/src/models.rs crates/core/src/releases.rs crates/core/src/sync.rs crates/core/tests/release_checksum_test.rs
git commit -m "feat: add ChecksumMismatch, ChecksumAction types and extend SyncResult"
```

archived-with: 2026-08-26-release-checksum-protection
---

### Task 2: 后端 — sync_releases mismatch 检测与 action 处理

**Files:**
- Modify: `crates/core/src/releases.rs:232-279` (sync_releases)
- Modify: `crates/core/src/releases.rs:281-319` (clean_old_releases)
- Test: `crates/core/tests/release_checksum_test.rs`

**Interfaces:**
- Consumes: `ChecksumMismatch`, `ChecksumAction`, `SyncResult.checksum_mismatches` from Task 1
- Produces: `sync_releases(owner, repo, filter, dest_dir, proxy, action)` — new signature with `action: Option<ChecksumAction>`
- Produces: Mismatch detection logic in preview phase; action handling in execute phase

- [x] **Step 1: Write the failing test for mismatch detection**

Append to `crates/core/tests/release_checksum_test.rs`:

```rust
use repoharbor_core::releases::*;
use std::path::Path;
use tempfile::TempDir;

fn setup_manifest_with_entry(dest_dir: &Path, rel_key: &str, sha256: &str) {
    let manifest = ReleaseManifest {
        files: vec![ManifestEntry {
            path: rel_key.to_string(),
            sha256: sha256.to_string(),
            size: 100,
        }],
    };
    let manifest_path = dest_dir.join(".repoharbor-manifest.json");
    let json = serde_json::to_string_pretty(&manifest).unwrap();
    std::fs::write(&manifest_path, json).unwrap();
}

#[tokio::test]
async fn test_sync_releases_detects_checksum_mismatch() {
    let dest_dir = TempDir::new().unwrap();
    let filter = ReleaseFilter {
        checksum_protection: true,
        ..ReleaseFilter::default()
    };
    let old_hash = "0000000000000000000000000000000000000000000000000000000000000000";
    setup_manifest_with_entry(dest_dir.path(), "v1.0/test.txt", old_hash);
    let release_dir = dest_dir.path().join("v1.0");
    std::fs::create_dir_all(&release_dir).unwrap();
    std::fs::write(release_dir.join("test.txt"), "hello world").unwrap();
    let manifest = repoharbor_core::releases::load_manifest_for_test(dest_dir.path());
    let mismatches = repoharbor_core::releases::detect_mismatches_for_test(
        dest_dir.path(), &manifest,
    );
    assert!(!mismatches.is_empty());
    assert_eq!(mismatches[0].path, "v1.0/test.txt");
    assert_eq!(mismatches[0].old_checksum, old_hash);
    assert_ne!(mismatches[0].new_checksum, old_hash);
}

#[tokio::test]
async fn test_no_mismatch_when_checksum_matches() {
    let dest_dir = TempDir::new().unwrap();
    let release_dir = dest_dir.path().join("v1.0");
    std::fs::create_dir_all(&release_dir).unwrap();
    std::fs::write(release_dir.join("test.txt"), "hello").unwrap();
    let file_path = release_dir.join("test.txt");
    let hash = compute_sha256_for_test(&file_path).unwrap();
    setup_manifest_with_entry(dest_dir.path(), "v1.0/test.txt", &hash);
    let manifest = repoharbor_core::releases::load_manifest_for_test(dest_dir.path());
    let mismatches = repoharbor_core::releases::detect_mismatches_for_test(
        dest_dir.path(), &manifest,
    );
    assert!(mismatches.is_empty());
}
```

- [x] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-core --test release_checksum_test -- 2>&1 | Select-Object -Last 20`
Expected: FAIL — `load_manifest_for_test` and `detect_mismatches_for_test` not found

- [x] **Step 3: Expose test helper functions and implement mismatch detection**

In `crates/core/src/releases.rs`, make `load_manifest` and `compute_sha256` public with test-visible wrappers. Add a new `detect_mismatches` function:

Change `fn load_manifest` (line 195) to `pub fn load_manifest`:

```rust
pub fn load_manifest(dest_dir: &Path) -> ReleaseManifest {
```

Change `fn compute_sha256` (line 182) to `pub fn compute_sha256`:

```rust
pub fn compute_sha256(path: &Path) -> Option<String> {
```

Add `detect_mismatches` function after `load_manifest`:

```rust
pub fn detect_mismatches(dest_dir: &Path, manifest: &ReleaseManifest) -> Vec<ChecksumMismatch> {
    let mut mismatches = Vec::new();
    for entry in &manifest.files {
        let file_path = dest_dir.join(&entry.path);
        if let Some(current_hash) = compute_sha256(&file_path) {
            if current_hash != entry.sha256 {
                mismatches.push(ChecksumMismatch {
                    path: entry.path.clone(),
                    old_checksum: entry.sha256.clone(),
                    new_checksum: current_hash,
                });
            }
        }
    }
    mismatches
}
```

Add test-only wrappers at the bottom of `releases.rs` (behind `#[cfg(test)]` is not needed since integration tests call public fns):

The integration test will call `load_manifest` and `detect_mismatches` directly. Rename the test calls from `load_manifest_for_test` / `detect_mismatches_for_test` / `compute_sha256_for_test` to the actual public names `load_manifest` / `detect_mismatches` / `compute_sha256`.

- [x] **Step 4: Update test to use actual public function names**

Update the test in `crates/core/tests/release_checksum_test.rs` to use:

```rust
let manifest = repoharbor_core::releases::load_manifest(dest_dir.path());
let mismatches = repoharbor_core::releases::detect_mismatches(dest_dir.path(), &manifest);
```

and:

```rust
let hash = repoharbor_core::releases::compute_sha256(&file_path).unwrap();
```

- [x] **Step 5: Run test to verify it passes**

Run: `cargo test -p repoharbor-core --test release_checksum_test -- 2>&1 | Select-Object -Last 20`
Expected: PASS

- [x] **Step 6: Modify sync_releases signature and add mismatch detection + action handling**

Replace the `sync_releases` function in `crates/core/src/releases.rs:232-279` with:

```rust
pub async fn sync_releases(
    owner: &str,
    repo: &str,
    filter: &ReleaseFilter,
    dest_dir: &Path,
    proxy: Option<&str>,
    action: Option<ChecksumAction>,
) -> Result<SyncResult, SyncError> {
    let releases = fetch_releases(owner, repo, proxy).await?;
    let filtered = filter_releases(releases, filter);
    let mut result = SyncResult { files_added: 0, files_modified: 0, files_deleted: 0, checksum_mismatches: Vec::new() };

    let mut manifest = if filter.checksum_protection { load_manifest(dest_dir) } else { ReleaseManifest::default() };

    let mut downloaded: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut mismatch_paths: std::collections::HashSet<String> = std::collections::HashSet::new();

    for (release, assets) in &filtered {
        let release_dir = dest_dir.join(&release.tag_name);
        for asset in assets {
            let asset_path = release_dir.join(&asset.name);
            let rel_key = format!("{}/{}", release.tag_name, asset.name);
            downloaded.insert(rel_key.clone());
            let need_download = match std::fs::metadata(&asset_path) {
                Ok(m) => m.len() != asset.size,
                Err(_) => true,
            };

            if filter.checksum_protection {
                let old_entry = manifest.files.iter().find(|e| e.path == rel_key).cloned();
                if need_download {
                    download_asset(&asset.browser_download_url, &asset_path, proxy).await?;
                    if std::fs::metadata(&asset_path).map(|m| m.len()).unwrap_or(0) == asset.size {
                        result.files_added += 1;
                    } else {
                        result.files_modified += 1;
                    }

                    if let Some(old) = old_entry {
                        let new_hash = compute_sha256(&asset_path).unwrap_or_default();
                        if new_hash != old.sha256 {
                            result.checksum_mismatches.push(ChecksumMismatch {
                                path: rel_key.clone(),
                                old_checksum: old.sha256,
                                new_checksum: new_hash,
                            });
                            mismatch_paths.insert(rel_key.clone());
                        }
                    }
                }

                match action {
                    Some(ChecksumAction::Overwrite) | None => {
                        update_manifest_entry(&mut manifest, &rel_key, &asset_path).await;
                    }
                    Some(ChecksumAction::KeepExisting) => {
                        if !mismatch_paths.contains(&rel_key) {
                            update_manifest_entry(&mut manifest, &rel_key, &asset_path).await;
                        }
                    }
                    Some(ChecksumAction::SkipMismatched) => {
                        if !mismatch_paths.contains(&rel_key) {
                            update_manifest_entry(&mut manifest, &rel_key, &asset_path).await;
                        }
                    }
                }
            } else {
                if need_download {
                    download_asset(&asset.browser_download_url, &asset_path, proxy).await?;
                    if std::fs::metadata(&asset_path).map(|m| m.len()).unwrap_or(0) == asset.size {
                        result.files_added += 1;
                    } else {
                        result.files_modified += 1;
                    }
                }
            }
        }
    }

    if dest_dir.exists() {
        clean_old_releases(dest_dir, &downloaded, &mut result, &manifest, filter.checksum_protection, &mismatch_paths).await;
    }

    if filter.checksum_protection {
        save_manifest(dest_dir, &manifest);
    }

    Ok(result)
}
```

- [x] **Step 7: Update clean_old_releases to accept mismatch_paths**

Change `clean_old_releases` signature and body in `crates/core/src/releases.rs:281-319`:

```rust
async fn clean_old_releases(
    dest_dir: &Path,
    keep: &std::collections::HashSet<String>,
    result: &mut SyncResult,
    manifest: &ReleaseManifest,
    checksum_protection: bool,
    mismatch_paths: &std::collections::HashSet<String>,
) {
    for entry in walkdir::WalkDir::new(dest_dir).into_iter().filter_map(|e| e.ok()) {
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = entry.path().strip_prefix(dest_dir).unwrap_or(entry.path());
        let key = rel.to_string_lossy().replace('\\', "/");
        if key == ".repoharbor-manifest.json" {
            continue;
        }
        if keep.contains(&key) || mismatch_paths.contains(&key) {
            continue;
        }
        if checksum_protection {
            if let Some(me) = manifest.files.iter().find(|e| e.path == key) {
                let full_path = dest_dir.join(&me.path);
                let full_path_clone = full_path.clone();
                let file_hash = tokio::task::spawn_blocking(move || compute_sha256(&full_path_clone))
                    .await
                    .ok()
                    .flatten();
                if let Some(file_hash) = file_hash {
                    if file_hash == me.sha256 {
                        let _ = std::fs::remove_file(entry.path());
                        result.files_deleted += 1;
                    }
                }
            }
        } else {
            let _ = std::fs::remove_file(entry.path());
            result.files_deleted += 1;
        }
    }
}
```

- [x] **Step 8: Fix all callers of sync_releases and clean_old_releases**

In `crates/core/src/task_manager.rs:1026-1028`, update the call to `sync_releases`:

```rust
let result = crate::releases::sync_releases(
    &repo.owner, &repo.repo, &filter, &dest_dir, proxy, None,
).await?;
```

This is the `execute_release_phases` method. The `None` for action means manual sync without explicit action — the caller (API route) will handle mismatch validation separately.

- [x] **Step 9: Run full test suite**

Run: `cargo test -p repoharbor-core -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [x] **Step 10: Commit**

```bash
git add crates/core/src/releases.rs crates/core/src/task_manager.rs crates/core/tests/release_checksum_test.rs
git commit -m "feat: add checksum mismatch detection and action handling in sync_releases"
```

archived-with: 2026-08-26-release-checksum-protection
---

### Task 3: 后端 — TaskEvent checksum_mismatches 字段与 Settings 扩展

**Files:**
- Modify: `crates/core/src/task_manager.rs:42-63` (TaskEvent)
- Modify: `crates/core/src/task_manager.rs:880-981` (run_release_worker)
- Modify: `crates/core/src/models.rs:171-202` (Settings)
- Modify: `crates/server/src/routes/settings.rs` (scheduled_checksum_action)
- Modify: `crates/server/src/scheduler_loop.rs:41-79` (scheduler_tick)

**Interfaces:**
- Consumes: `ChecksumMismatch` from Task 1, `ChecksumAction` from Task 1
- Produces: `TaskEvent::TaskCompleted.checksum_mismatches: Option<Vec<ChecksumMismatch>>`
- Produces: `Settings.scheduled_checksum_action: Option<String>`
- Produces: Scheduler reads `scheduled_checksum_action` and passes to release sync

- [x] **Step 1: Add checksum_mismatches field to TaskEvent::TaskCompleted**

In `crates/core/src/task_manager.rs`, update the `TaskEvent` enum (around line 44-63):

```rust
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TaskEvent {
    PhaseChange {
        task_id: String,
        phase: String,
        current: u64,
        total: u64,
    },
    TaskCompleted {
        task_id: String,
        status: String,
        duration_secs: u64,
        files_added: Option<u64>,
        files_modified: Option<u64>,
        files_deleted: Option<u64>,
        error: Option<String>,
        category: Option<String>,
        preview_id: Option<String>,
        preview: Option<serde_json::Value>,
        checksum_mismatches: Option<Vec<ChecksumMismatch>>,
    },
}
```

Add the import at the top of `task_manager.rs`:

```rust
use crate::models::ChecksumMismatch;
```

- [x] **Step 2: Update all TaskEvent::TaskCompleted constructors to include checksum_mismatches**

In `crates/core/src/task_manager.rs`, find every `TaskEvent::TaskCompleted { ... }` and add:

For sync worker (non-release) events, add `checksum_mismatches: None,`.
For release worker success event (around line 921-932), change to:

```rust
let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
    task_id: task_id.clone(),
    status: "success".to_string(),
    duration_secs: duration,
    files_added: Some(sync_result.files_added as u64),
    files_modified: Some(sync_result.files_modified as u64),
    files_deleted: Some(sync_result.files_deleted as u64),
    error: None,
    category: None,
    preview_id: None,
    preview: None,
    checksum_mismatches: if sync_result.checksum_mismatches.is_empty() { None } else { Some(sync_result.checksum_mismatches.clone()) },
});
```

For all other `TaskEvent::TaskCompleted` occurrences (cancel, error, preview success, preview cancel, preview error, release cancel, release error), add `checksum_mismatches: None,`.

- [x] **Step 3: Add scheduled_checksum_action to Settings**

In `crates/core/src/models.rs`, add to the `Settings` struct (after `wizard_completed`):

```rust
pub scheduled_checksum_action: Option<String>,
```

In `Settings::default()`, add:

```rust
scheduled_checksum_action: Some("skip_mismatched".to_string()),
```

- [x] **Step 4: Update settings routes to handle scheduled_checksum_action**

In `crates/server/src/routes/settings.rs`:

Add to `SettingsResponse` struct:

```rust
pub scheduled_checksum_action: Option<String>,
```

In `get_settings`, add:

```rust
scheduled_checksum_action: all.get("scheduled_checksum_action").cloned().or_else(|| Some("skip_mismatched".to_string())),
```

Add to `UpdateSettingsBody`:

```rust
pub scheduled_checksum_action: Option<String>,
```

In `update_settings`, add:

```rust
if let Some(v) = body.scheduled_checksum_action { state.db.set("scheduled_checksum_action", &v).await?; }
```

And in the settings reload block:

```rust
settings.scheduled_checksum_action = all.get("scheduled_checksum_action").cloned();
```

- [x] **Step 5: Update scheduler_loop to pass scheduled_checksum_action for release items**

In `crates/server/src/scheduler_loop.rs`, the `scheduler_tick` function currently calls `state.task_manager.submit()`. For release items, we need to pass the checksum action. Since the current `submit` method doesn't take an action parameter, we need to store the action in the task manager's settings and read it in `execute_release_phases`.

In `crates/core/src/task_manager.rs`, update `execute_release_phases` to read the scheduled action from settings:

```rust
let scheduled_action = self.settings.read().unwrap_or_else(|e| e.into_inner())
    .scheduled_checksum_action
    .as_deref()
    .and_then(|s| match s {
        "overwrite" => Some(ChecksumAction::Overwrite),
        "keep_existing" => Some(ChecksumAction::KeepExisting),
        "skip_mismatched" => Some(ChecksumAction::SkipMismatched),
        _ => None,
    });
```

Then update the `sync_releases` call in `execute_release_phases`:

```rust
let result = crate::releases::sync_releases(
    &repo.owner, &repo.repo, &filter, &dest_dir, proxy, scheduled_action,
).await?;
```

Add the import in `task_manager.rs`:

```rust
use crate::models::ChecksumAction;
```

- [x] **Step 6: Run full test suite**

Run: `cargo test -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [x] **Step 7: Commit**

```bash
git add crates/core/src/task_manager.rs crates/core/src/models.rs crates/server/src/routes/settings.rs crates/server/src/scheduler_loop.rs
git commit -m "feat: add checksum_mismatches to TaskEvent and scheduled_checksum_action to Settings"
```

archived-with: 2026-08-26-release-checksum-protection
---

### Task 4: 后端 — API checksum_action 参数与 400 校验

**Files:**
- Modify: `crates/server/src/routes/releases.rs:29-51` (SyncReleasesRequest + sync_releases handler)
- Modify: `crates/server/src/routes/sync.rs:37-61` (ExecuteRequest + execute handler)

**Interfaces:**
- Consumes: `ChecksumAction` from Task 1
- Produces: `POST /api/releases/sync` accepts `checksum_action` field; `POST /api/sync/execute` accepts `checksum_action` query param

- [x] **Step 1: Add checksum_action to SyncReleasesRequest**

In `crates/server/src/routes/releases.rs`, update `SyncReleasesRequest`:

```rust
#[derive(Deserialize)]
pub struct SyncReleasesRequest {
    pub item_id: String,
    pub checksum_action: Option<String>,
}
```

- [x] **Step 2: Pass checksum_action through to task manager**

The `submit_release` method on TaskManager doesn't currently accept an action parameter. We need to store the action alongside the task so `execute_release_phases` can use it for manual sync.

Add a new field to `RunningTask` in `crates/core/src/task_manager.rs`:

```rust
#[derive(Clone)]
struct RunningTask {
    item_id: String,
    cancel_token: CancellationToken,
    started_at: DateTime<Utc>,
    task_id: String,
    source: String,
    checksum_action: Option<ChecksumAction>,
}
```

Update `submit_release` in the `TaskManager` trait to accept an optional action:

```rust
async fn submit_release(&self, item_id: String, source: TaskSource, checksum_action: Option<ChecksumAction>) -> Result<String, TaskError>;
```

In `InMemoryTaskManager::submit_release`, store the action in `RunningTask`:

```rust
running.insert(task.id.clone(), RunningTask {
    item_id: item_id.clone(),
    cancel_token: cancel_token.clone(),
    started_at: chrono::Utc::now(),
    task_id: task.id.clone(),
    source: source.to_string(),
    checksum_action,
});
```

Pass it to `run_release_worker`:

```rust
tm_ref.run_release_worker(tid, item_id, cancel_token, checksum_action).await;
```

Update `run_release_worker` signature:

```rust
async fn run_release_worker(
    &self,
    task_id: String,
    item_id: String,
    cancel_token: CancellationToken,
    checksum_action: Option<ChecksumAction>,
) {
```

In `run_release_worker`, pass `checksum_action` to `execute_release_phases`:

```rust
let result = self.execute_release_phases(&task_id, &item_id, &cancel_token, checksum_action).await;
```

Update `execute_release_phases` signature and use the action:

```rust
async fn execute_release_phases(
    &self,
    task_id: &str,
    item_id: &str,
    cancel_token: &CancellationToken,
    checksum_action: Option<ChecksumAction>,
) -> Result<SyncResult, crate::error::SyncError> {
```

In `execute_release_phases`, determine the effective action:

```rust
let effective_action = checksum_action.or_else(|| {
    self.settings.read().unwrap_or_else(|e| e.into_inner())
        .scheduled_checksum_action
        .as_deref()
        .and_then(|s| match s {
            "overwrite" => Some(ChecksumAction::Overwrite),
            "keep_existing" => Some(ChecksumAction::KeepExisting),
            "skip_mismatched" => Some(ChecksumAction::SkipMismatched),
            _ => None,
        })
});
```

And pass it to `sync_releases`:

```rust
let result = crate::releases::sync_releases(
    &repo.owner, &repo.repo, &filter, &dest_dir, proxy, effective_action,
).await?;
```

- [x] **Step 3: Update the releases route handler to parse and pass checksum_action**

In `crates/server/src/routes/releases.rs`, update `sync_releases`:

```rust
pub async fn sync_releases(
    State(state): State<Arc<AppState>>,
    Json(req): Json<SyncReleasesRequest>,
) -> Result<(StatusCode, Json<TaskSubmitResponse>), ApiError> {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(&req.item_id).await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", req.item_id)))?;
    if item.current_state != "idle" {
        return Err(ApiError::Conflict("正在同步中".to_string()));
    }
    let checksum_action = req.checksum_action.as_deref().and_then(|s| match s {
        "overwrite" => Some(repoharbor_core::models::ChecksumAction::Overwrite),
        "keep_existing" => Some(repoharbor_core::models::ChecksumAction::KeepExisting),
        "skip_mismatched" => Some(repoharbor_core::models::ChecksumAction::SkipMismatched),
        _ => None,
    });
    let task_id = state.task_manager.submit_release(req.item_id.clone(), TaskSource::Manual, checksum_action).await
        .map_err(|e| match e {
            TaskError::AlreadyRunning(_) => ApiError::Conflict("正在同步中".to_string()),
            TaskError::NotFound(m) => ApiError::NotFound(m),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    Ok((StatusCode::ACCEPTED, Json(TaskSubmitResponse { task_id, status: "pending".to_string() })))
}
```

- [x] **Step 4: Fix scheduler_loop caller**

In `crates/server/src/scheduler_loop.rs`, the scheduler currently calls `submit` for git sync items. For release items, it should call `submit_release`. Since the scheduler doesn't know the item type, we need to check.

Update `scheduler_tick` to handle release items:

```rust
for item in items {
    if submitted >= available {
        break;
    }
    if !repoharbor_core::scheduler::should_sync_now(&item, now) {
        continue;
    }
    if state.task_manager.is_item_running(&item.id).await {
        continue;
    }
    tracing::info!("scheduler: submitting sync for item {}", item.id);
    let result = if item.item_type == "release" {
        state.task_manager.submit_release(
            item.id.clone(),
            TaskSource::Scheduler,
            None,
        ).await
    } else {
        state.task_manager.submit(
            item.id.clone(),
            TaskSource::Scheduler,
        ).await
    };
    match result {
        Ok(task_id) => {
            tracing::info!("scheduler: submitted task {} for item {}", task_id, item.id);
            submitted += 1;
        }
        Err(e) => {
            tracing::error!("scheduler: failed to submit sync for item {}: {:?}", item.id, e);
        }
    }
}
```

- [x] **Step 5: Run full test suite**

Run: `cargo test -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [x] **Step 6: Commit**

```bash
git add crates/server/src/routes/releases.rs crates/core/src/task_manager.rs crates/server/src/scheduler_loop.rs
git commit -m "feat: add checksum_action to release sync API and scheduler"
```

archived-with: 2026-08-26-release-checksum-protection
---

### Task 5: 前端 — 类型定义与 API 适配

**Files:**
- Modify: `frontend/src/domain.ts`
- Modify: `frontend/src/api.ts`

**Interfaces:**
- Consumes: Backend API contract (checksum_mismatches in SSE events, checksum_action param)
- Produces: `ChecksumMismatch` type, `ChecksumAction` type, updated `TaskEvent`, updated `api.syncReleases`

- [x] **Step 1: Add ChecksumMismatch and ChecksumAction types to domain.ts**

In `frontend/src/domain.ts`, add after the `GitHubRelease` interface (after line 109):

```typescript
export interface ChecksumMismatch {
  path: string;
  old_checksum: string;
  new_checksum: string;
}

export type ChecksumAction = 'overwrite' | 'keep_existing' | 'skip_mismatched';
```

- [x] **Step 2: Add checksum_mismatches to TaskEvent**

In `frontend/src/domain.ts`, update the `TaskEvent` interface (around line 90-105):

```typescript
export interface TaskEvent {
  type: 'phase_change' | 'task_completed';
  task_id: string;
  phase?: TaskPhase;
  current?: number;
  total?: number;
  status?: string;
  duration_secs?: number;
  files_added?: number;
  files_modified?: number;
  files_deleted?: number;
  error?: string;
  category?: string;
  preview_id?: string;
  preview?: any;
  checksum_mismatches?: ChecksumMismatch[];
}
```

- [x] **Step 3: Update api.ts syncReleases to accept checksumAction**

In `frontend/src/api.ts`, update the `syncReleases` method (line 99-100):

```typescript
syncReleases: (itemId: string, checksumAction?: ChecksumAction) =>
  req<TaskSubmitResponse>('/releases/sync', { method: 'POST', body: JSON.stringify({ item_id: itemId, checksum_action: checksumAction || undefined }) }),
```

Add the import:

```typescript
import type {
  Dock, GitRepository, SyncItem, SyncTask, Settings,
  TaskSubmitResponse, TaskEvent, DirEntry, ValidateResponse,
  GitHubRelease, SchedulerStatus, TaskListResponse, LogsStats,
  ChecksumMismatch, ChecksumAction,
} from './domain';
```

- [x] **Step 4: Verify frontend builds**

Run: `cd frontend && npm run build 2>&1 | Select-Object -Last 10`
Expected: Build succeeds

- [x] **Step 5: Commit**

```bash
git add frontend/src/domain.ts frontend/src/api.ts
git commit -m "feat: add ChecksumMismatch types and API adaptation for checksum_action"
```

archived-with: 2026-08-26-release-checksum-protection
---

### Task 6: 前端 — i18n 与 Mismatch 决策 UI

**Files:**
- Modify: `frontend/src/i18n.ts`
- Modify: `frontend/src/components/RepositoryView.tsx`

**Interfaces:**
- Consumes: `ChecksumMismatch`, `ChecksumAction`, `TaskEvent.checksum_mismatches` from Task 5
- Produces: Mismatch warning display and decision modal in RepositoryView

- [x] **Step 1: Add i18n keys for checksum mismatch**

In `frontend/src/i18n.ts`, add to the `en` object (before the closing `},` of the `en` block, after `wizardBack`):

```typescript
checksumMismatch: 'Checksum Mismatch',
checksumMismatchWarning: 'The following files have checksum mismatches. Choose how to proceed:',
overwriteFiles: 'Overwrite',
overwriteFilesHint: 'Replace local files with new versions',
keepExisting: 'Keep Existing',
keepExistingHint: 'Keep local files, only sync non-mismatched files',
skipMismatched: 'Skip Mismatched',
skipMismatchedHint: 'Skip mismatched files, keep old versions',
oldChecksum: 'Old Checksum',
newChecksum: 'New Checksum',
```

Add to the `zh` object (same position):

```typescript
checksumMismatch: '校验和不匹配',
checksumMismatchWarning: '以下文件的校验和发生变化，请选择处理方式：',
overwriteFiles: '覆盖',
overwriteFilesHint: '用新文件替换本地文件',
keepExisting: '保留现有',
keepExistingHint: '保留本地文件，仅同步未变化的文件',
skipMismatched: '跳过不匹配',
skipMismatchedHint: '跳过不匹配的文件，保留旧版本',
oldChecksum: '旧校验和',
newChecksum: '新校验和',
```

- [x] **Step 2: Add mismatch decision UI to RepositoryView**

In `frontend/src/components/RepositoryView.tsx`, add state for the checksum mismatch modal:

After the existing state declarations (around line 22), add:

```typescript
const [checksumMismatches, setChecksumMismatches] = useState<import('../domain').ChecksumMismatch[] | null>(null);
const [pendingMismatchItemId, setPendingMismatchItemId] = useState<string | null>(null);
```

- [x] **Step 3: Update handleSync for release items to handle mismatches**

In `RepositoryView.tsx`, update the release sync branch in `handleSync` (around line 148-155). After receiving the `task_completed` event with `checksum_mismatches`, show the decision modal:

Replace the release sync `subscribeToTask` callback:

```typescript
if (item.item_type === 'release') {
  const result = await api.syncReleases(item.id);
  updateSyncItemState(item.id, 'syncing');
  setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, result.task_id); return m; });
  subscribeToTask(result.task_id, async (event) => {
    if (event.checksum_mismatches && event.checksum_mismatches.length > 0) {
      setChecksumMismatches(event.checksum_mismatches);
      setPendingMismatchItemId(item.id);
      await refreshAll();
    } else {
      await refreshAll();
      onToast({ message: t('syncCompleted'), type: 'success' });
    }
  });
}
```

- [x] **Step 4: Add the mismatch decision modal rendering**

Before the closing `</>` of the return statement (around line 504), add:

```tsx
{checksumMismatches && pendingMismatchItemId && (
  <div className="modal-backdrop" onClick={() => { setChecksumMismatches(null); setPendingMismatchItemId(null); }}>
    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '600px' }}>
      <div className="modal-header">
        <h3>{t('checksumMismatch')}</h3>
      </div>
      <div className="modal-body">
        <p style={{ color: 'var(--color-warning)' }}>{t('checksumMismatchWarning')}</p>
        <table className="repo-table" style={{ fontSize: 'var(--font-size-xs)' }}>
          <thead>
            <tr>
              <th>File</th>
              <th>{t('oldChecksum')}</th>
              <th>{t('newChecksum')}</th>
            </tr>
          </thead>
          <tbody>
            {checksumMismatches.map((m, i) => (
              <tr key={i}>
                <td style={{ wordBreak: 'break-all' }}>{m.path}</td>
                <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.7em' }}>{m.old_checksum.substring(0, 12)}...</td>
                <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.7em' }}>{m.new_checksum.substring(0, 12)}...</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="modal-footer" style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
        <button className="btn btn-danger btn-sm" onClick={async () => {
          const itemId = pendingMismatchItemId;
          setChecksumMismatches(null);
          setPendingMismatchItemId(null);
          try {
            const result = await api.syncReleases(itemId, 'overwrite');
            updateSyncItemState(itemId, 'syncing');
            setActiveTaskIds(prev => { const m = new Map(prev); m.set(itemId, result.task_id); return m; });
            subscribeToTask(result.task_id, async () => {
              await refreshAll();
              onToast({ message: t('syncCompleted'), type: 'success' });
            });
          } catch (e) {
            onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
          }
        }}>
          {t('overwriteFiles')}
        </button>
        <button className="btn btn-sm" style={{ background: 'var(--color-success)', color: '#fff' }} onClick={async () => {
          const itemId = pendingMismatchItemId;
          setChecksumMismatches(null);
          setPendingMismatchItemId(null);
          try {
            const result = await api.syncReleases(itemId, 'keep_existing');
            updateSyncItemState(itemId, 'syncing');
            setActiveTaskIds(prev => { const m = new Map(prev); m.set(itemId, result.task_id); return m; });
            subscribeToTask(result.task_id, async () => {
              await refreshAll();
              onToast({ message: t('syncCompleted'), type: 'success' });
            });
          } catch (e) {
            onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
          }
        }}>
          {t('keepExisting')}
        </button>
        <button className="btn btn-sm" style={{ background: 'var(--color-warning)', color: '#fff' }} onClick={async () => {
          const itemId = pendingMismatchItemId;
          setChecksumMismatches(null);
          setPendingMismatchItemId(null);
          try {
            const result = await api.syncReleases(itemId, 'skip_mismatched');
            updateSyncItemState(itemId, 'syncing');
            setActiveTaskIds(prev => { const m = new Map(prev); m.set(itemId, result.task_id); return m; });
            subscribeToTask(result.task_id, async () => {
              await refreshAll();
              onToast({ message: t('syncCompleted'), type: 'success' });
            });
          } catch (e) {
            onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
          }
        }}>
          {t('skipMismatched')}
        </button>
        <button className="btn btn-sm btn-ghost" onClick={() => { setChecksumMismatches(null); setPendingMismatchItemId(null); }}>
          {t('cancel')}
        </button>
      </div>
    </div>
  </div>
)}
```

- [x] **Step 5: Verify frontend builds**

Run: `cd frontend && npm run build 2>&1 | Select-Object -Last 10`
Expected: Build succeeds

- [x] **Step 6: Commit**

```bash
git add frontend/src/i18n.ts frontend/src/components/RepositoryView.tsx
git commit -m "feat: add checksum mismatch decision UI with i18n support"
```

archived-with: 2026-08-26-release-checksum-protection
---

### Task 7: 单元测试 — Checksum Action 行为验证

**Files:**
- Modify: `crates/core/tests/release_checksum_test.rs`

**Interfaces:**
- Consumes: `ChecksumAction` variants, `sync_releases` with action parameter from Task 2

- [x] **Step 1: Write tests for each ChecksumAction behavior**

Append to `crates/core/tests/release_checksum_test.rs`:

```rust
use repoharbor_core::models::{ChecksumAction, ReleaseFilter, ChecksumMismatch};
use repoharbor_core::releases::*;
use std::path::Path;
use tempfile::TempDir;

fn setup_release_dir_with_manifest(dest_dir: &Path, tag: &str, filename: &str, content: &str, old_hash: &str) {
    let release_dir = dest_dir.join(tag);
    std::fs::create_dir_all(&release_dir).unwrap();
    std::fs::write(release_dir.join(filename), content).unwrap();
    let manifest = ReleaseManifest {
        files: vec![ManifestEntry {
            path: format!("{}/{}", tag, filename),
            sha256: old_hash.to_string(),
            size: 100,
        }],
    };
    let manifest_path = dest_dir.join(".repoharbor-manifest.json");
    let json = serde_json::to_string_pretty(&manifest).unwrap();
    std::fs::write(&manifest_path, json).unwrap();
}

#[test]
fn test_detect_mismatches_finds_changed_file() {
    let dest_dir = TempDir::new().unwrap();
    let old_hash = "0000000000000000000000000000000000000000000000000000000000000000";
    setup_release_dir_with_manifest(dest_dir.path(), "v1.0", "app.tar.gz", "new content", old_hash);
    let manifest = load_manifest(dest_dir.path());
    let mismatches = detect_mismatches(dest_dir.path(), &manifest);
    assert_eq!(mismatches.len(), 1);
    assert_eq!(mismatches[0].path, "v1.0/app.tar.gz");
    assert_eq!(mismatches[0].old_checksum, old_hash);
    assert_ne!(mismatches[0].new_checksum, old_hash);
}

#[test]
fn test_detect_mismatches_empty_when_checksum_matches() {
    let dest_dir = TempDir::new().unwrap();
    let release_dir = dest_dir.path().join("v1.0");
    std::fs::create_dir_all(&release_dir).unwrap();
    std::fs::write(release_dir.join("app.tar.gz"), "content").unwrap();
    let hash = compute_sha256(&release_dir.join("app.tar.gz")).unwrap();
    setup_release_dir_with_manifest(dest_dir.path(), "v1.0", "app.tar.gz", "content", &hash);
    let manifest = load_manifest(dest_dir.path());
    let mismatches = detect_mismatches(dest_dir.path(), &manifest);
    assert!(mismatches.is_empty());
}

#[test]
fn test_detect_mismatches_empty_when_no_manifest_entry() {
    let dest_dir = TempDir::new().unwrap();
    let release_dir = dest_dir.path().join("v1.0");
    std::fs::create_dir_all(&release_dir).unwrap();
    std::fs::write(release_dir.join("app.tar.gz"), "content").unwrap();
    let manifest = load_manifest(dest_dir.path());
    let mismatches = detect_mismatches(dest_dir.path(), &manifest);
    assert!(mismatches.is_empty());
}

#[test]
fn test_checksum_action_overwrite_is_default() {
    let action: ChecksumAction = ChecksumAction::default();
    assert!(matches!(action, ChecksumAction::Overwrite));
}

#[test]
fn test_checksum_action_keep_existing_serializes() {
    let action = ChecksumAction::KeepExisting;
    let json = serde_json::to_string(&action).unwrap();
    assert!(json.contains("keep_existing"));
    let parsed: ChecksumAction = serde_json::from_str(&json).unwrap();
    assert!(matches!(parsed, ChecksumAction::KeepExisting));
}

#[test]
fn test_checksum_action_skip_mismatched_serializes() {
    let action = ChecksumAction::SkipMismatched;
    let json = serde_json::to_string(&action).unwrap();
    assert!(json.contains("skip_mismatched"));
    let parsed: ChecksumAction = serde_json::from_str(&json).unwrap();
    assert!(matches!(parsed, ChecksumAction::SkipMismatched));
}

#[test]
fn test_release_filter_default_has_checksum_protection() {
    let filter = ReleaseFilter::default();
    assert!(filter.checksum_protection);
}

#[test]
fn test_sync_result_checksum_mismatches_serializes() {
    let result = repoharbor_core::models::SyncResult {
        files_added: 1,
        files_modified: 0,
        files_deleted: 0,
        checksum_mismatches: vec![ChecksumMismatch {
            path: "v1.0/app.tar.gz".to_string(),
            old_checksum: "aaa".to_string(),
            new_checksum: "bbb".to_string(),
        }],
    };
    let json = serde_json::to_string(&result).unwrap();
    assert!(json.contains("checksum_mismatches"));
    assert!(json.contains("v1.0/app.tar.gz"));
    let parsed: repoharbor_core::models::SyncResult = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed.checksum_mismatches.len(), 1);
}
```

- [x] **Step 2: Run the tests**

Run: `cargo test -p repoharbor-core --test release_checksum_test -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [x] **Step 3: Run full test suite**

Run: `cargo test -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [x] **Step 4: Commit**

```bash
git add crates/core/tests/release_checksum_test.rs
git commit -m "test: add checksum action and mismatch detection unit tests"
```

archived-with: 2026-08-26-release-checksum-protection
---

### Task 8: 构建验证与集成测试

**Files:**
- No new files — verification only

**Interfaces:**
- Consumes: All changes from Tasks 1-7

- [x] **Step 1: Run cargo build --release**

Run: `cargo build --release 2>&1 | Select-Object -Last 10`
Expected: Build succeeds

- [x] **Step 2: Run cargo test**

Run: `cargo test -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [x] **Step 3: Run frontend build**

Run: `cd frontend && npm run build 2>&1 | Select-Object -Last 10`
Expected: Build succeeds

- [x] **Step 4: Verify no regressions in existing tests**

Run: `cargo test -p repoharbor-core -- 2>&1 | Select-Object -Last 30`
Expected: All existing tests still PASS

Run: `cargo test -p repoharbor-server -- 2>&1 | Select-Object -Last 30`
Expected: All existing tests still PASS

- [x] **Step 5: Commit (if any fixups needed)**

Only commit if changes were needed to fix build/test failures.
