### Task 2: 后端 — sync_releases mismatch 检测与 action 处理

**Files:**
- Modify: `crates/core/src/releases.rs:232-279` (sync_releases)
- Modify: `crates/core/src/releases.rs:281-319` (clean_old_releases)
- Test: `crates/core/tests/release_checksum_test.rs`

**Interfaces:**
- Consumes: `ChecksumMismatch`, `ChecksumAction`, `SyncResult.checksum_mismatches` from Task 1
- Produces: `sync_releases(owner, repo, filter, dest_dir, proxy, action)` — new signature with `action: Option<ChecksumAction>`
- Produces: Mismatch detection logic in preview phase; action handling in execute phase

- [ ] **Step 1: Write the failing test for mismatch detection**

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
    let manifest = repoharbor_core::releases::load_manifest(dest_dir.path());
    let mismatches = repoharbor_core::releases::detect_mismatches(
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
    let hash = compute_sha256(&file_path).unwrap();
    setup_manifest_with_entry(dest_dir.path(), "v1.0/test.txt", &hash);
    let manifest = repoharbor_core::releases::load_manifest(dest_dir.path());
    let mismatches = repoharbor_core::releases::detect_mismatches(
        dest_dir.path(), &manifest,
    );
    assert!(mismatches.is_empty());
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-core --test release_checksum_test -- 2>&1 | Select-Object -Last 20`
Expected: FAIL — `load_manifest` and `detect_mismatches` not found

- [ ] **Step 3: Expose test helper functions and implement mismatch detection**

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

The integration test will call `load_manifest` and `detect_mismatches` directly.

- [ ] **Step 4: Update test to use actual public function names**

Update the test in `crates/core/tests/release_checksum_test.rs` to use:
```rust
let manifest = repoharbor_core::releases::load_manifest(dest_dir.path());
let mismatches = repoharbor_core::releases::detect_mismatches(dest_dir.path(), &manifest);
```
and:
```rust
let hash = repoharbor_core::releases::compute_sha256(&file_path).unwrap();
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cargo test -p repoharbor-core --test release_checksum_test -- 2>&1 | Select-Object -Last 20`
Expected: PASS

- [ ] **Step 6: Modify sync_releases signature and add mismatch detection + action handling**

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

- [ ] **Step 7: Update clean_old_releases to accept mismatch_paths**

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

- [ ] **Step 8: Fix all callers of sync_releases and clean_old_releases**

In `crates/core/src/task_manager.rs:1026-1028`, update the call to `sync_releases`:

```rust
let result = crate::releases::sync_releases(
    &repo.owner, &repo.repo, &filter, &dest_dir, proxy, None,
).await?;
```

This is the `execute_release_phases` method. The `None` for action means manual sync without explicit action — the caller (API route) will handle mismatch validation separately.

- [ ] **Step 9: Run full test suite**

Run: `cargo test -p repoharbor-core -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [ ] **Step 10: Commit**

```bash
git add crates/core/src/releases.rs crates/core/src/task_manager.rs crates/core/tests/release_checksum_test.rs
git commit -m "feat: add checksum mismatch detection and action handling in sync_releases"
```
