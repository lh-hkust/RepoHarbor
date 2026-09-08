---
change: disk-space-protection
design-doc: docs/superpowers/specs/2026-09-08-disk-space-protection-design.md
base-ref: 0b13e840bffd928f2f2ad6f731b8e09cfbceb6b7
---

# Disk Space Protection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add disk space protection to the sync engine (pre-clone and pre-apply checks) and provide disk usage query API + frontend display.

**Architecture:** Logic separation approach — pure logic functions (`check_disk_space`, `calculate_changes_size`) separated from filesystem access (`get_disk_usage` using fs2). GitHub API `fetch_repo_size` in releases.rs. New `disk_space.rs` module in core, new `disk_usage.rs` route in server, new `DiskUsageBar.tsx` component in frontend.

**Tech Stack:** Rust (fs2 crate, axum), TypeScript/React (frontend), TDD with cargo test

## Global Constraints

- Language: zh-CN (comments and i18n in Chinese where applicable)
- Platform: Windows (primary), cross-platform (fs2 for disk space)
- No new database schema changes
- fs2 = "0.4" for cross-platform disk space queries
- Default safety threshold: 1GB
- Non-GitHub repos skip clone-phase check, only do apply-phase check
- GitHub API rate limit: degrade to skip clone check (don't block sync)

---

## File Structure

| File | Action | Responsibility |
|------|--------|---------------|
| `crates/core/Cargo.toml` | Modify | Add fs2 dependency |
| `crates/core/src/disk_space.rs` | Create | Disk space query + check logic + changes size calculation |
| `crates/core/src/lib.rs` | Modify | Register disk_space module |
| `crates/core/src/error.rs` | Modify | Add SyncError::DiskSpace variant |
| `crates/core/src/models.rs` | Modify | Add disk_space_threshold_gb to Settings |
| `crates/core/src/releases.rs` | Modify | Add fetch_repo_size function |
| `crates/core/src/task_manager.rs` | Modify | Insert disk space checks in execute_sync_phases |
| `crates/server/src/state.rs` | Modify | Read disk_space_threshold_gb setting |
| `crates/server/src/routes/disk_usage.rs` | Create | Disk usage query API handlers |
| `crates/server/src/routes/mod.rs` | Modify | Register disk_usage route |
| `frontend/src/domain.ts` | Modify | Add DiskUsage interfaces |
| `frontend/src/api.ts` | Modify | Add getDiskUsage function |
| `frontend/src/components/DiskUsageBar.tsx` | Create | Disk usage progress bar component |
| `frontend/src/i18n.ts` | Modify | Add disk usage i18n keys |

---

## Task 1: Add fs2 dependency

**Files:**
- Modify: `crates/core/Cargo.toml`

**Interfaces:**
- Produces: fs2 crate available as dependency in repoharbor-core

- [x] **Step 1: Add fs2 to workspace dependencies**

In root `Cargo.toml`, add to `[workspace.dependencies]`:
```toml
fs2 = "0.4"
```

- [x] **Step 2: Add fs2 to core crate**

In `crates/core/Cargo.toml`, add:
```toml
fs2 = { workspace = true }
```

- [x] **Step 3: Verify build**

Run: `cargo build`
Expected: PASS, no errors

- [x] **Step 4: Commit**

```bash
git add Cargo.toml crates/core/Cargo.toml
git commit -m "feat: add fs2 crate dependency for disk space queries"
```

---

## Task 2: Create disk_space.rs module

**Files:**
- Create: `crates/core/src/disk_space.rs`
- Modify: `crates/core/src/lib.rs`

**Interfaces:**
- Produces: `DiskUsage` struct, `get_disk_usage()`, `check_disk_space()`, `calculate_changes_size()`

- [x] **Step 1: Write failing tests for check_disk_space**

Create `crates/core/src/disk_space.rs` with test module first:
```rust
use crate::error::SyncError;
use crate::models::{ChangeKind, PreviewChange};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
pub struct DiskUsage {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
}

impl Default for DiskUsage {
    fn default() -> Self {
        Self { total_bytes: 0, used_bytes: 0, available_bytes: 0 }
    }
}

pub fn get_disk_usage(path: &Path) -> DiskUsage {
    use fs2::FileExt;
    match std::fs::File::open(path) {
        Ok(file) => {
            let total = file.total_space().unwrap_or(0);
            let available = file.available_space().unwrap_or(0);
            let used = total.saturating_sub(available);
            DiskUsage { total_bytes: total, used_bytes: used, available_bytes: available }
        }
        Err(_) => DiskUsage::default(),
    }
}

pub fn check_disk_space(
    available: u64,
    required: u64,
    threshold: u64,
) -> Result<(), SyncError> {
    let needed = required.saturating_add(threshold);
    if available >= needed {
        Ok(())
    } else {
        Err(SyncError::DiskSpace {
            required_space: needed,
            available_space: available,
        })
    }
}

pub fn calculate_changes_size(
    source: &Path,
    changes: &[PreviewChange],
) -> u64 {
    changes.iter()
        .filter(|c| matches!(c.kind, ChangeKind::Add | ChangeKind::Modify))
        .filter_map(|c| std::fs::metadata(source.join(&c.path)).ok())
        .map(|m| m.len())
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ChangeKind;
    use std::path::PathBuf;

    #[test]
    fn test_check_disk_space_sufficient() {
        assert!(check_disk_space(10_000, 5_000, 1_000).is_ok());
    }

    #[test]
    fn test_check_disk_space_insufficient() {
        let result = check_disk_space(3_000, 5_000, 1_000);
        assert!(result.is_err());
        if let Err(SyncError::DiskSpace { required_space, available_space }) = result {
            assert_eq!(required_space, 6_000);
            assert_eq!(available_space, 3_000);
        } else {
            panic!("expected DiskSpace error");
        }
    }

    #[test]
    fn test_check_disk_space_boundary() {
        assert!(check_disk_space(6_000, 5_000, 1_000).is_ok());
    }

    #[test]
    fn test_check_disk_space_zero_required() {
        assert!(check_disk_space(0, 0, 0).is_ok());
    }

    #[test]
    fn test_calculate_changes_size_empty() {
        let result = calculate_changes_size(Path::new("/tmp"), &[]);
        assert_eq!(result, 0);
    }

    #[test]
    fn test_calculate_changes_size_with_files() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("test.txt");
        std::fs::write(&file_path, "hello world").unwrap();
        let changes = vec![
            PreviewChange { path: PathBuf::from("test.txt"), kind: ChangeKind::Add },
        ];
        let size = calculate_changes_size(dir.path(), &changes);
        assert_eq!(size, 11); // "hello world" = 11 bytes
    }

    #[test]
    fn test_calculate_changes_size_skips_delete() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("test.txt");
        std::fs::write(&file_path, "hello").unwrap();
        let changes = vec![
            PreviewChange { path: PathBuf::from("test.txt"), kind: ChangeKind::Delete },
        ];
        let size = calculate_changes_size(dir.path(), &changes);
        assert_eq!(size, 0);
    }

    #[test]
    fn test_get_disk_usage_tempdir() {
        let dir = tempfile::tempdir().unwrap();
        let usage = get_disk_usage(dir.path());
        assert!(usage.total_bytes > 0);
        assert!(usage.available_bytes > 0);
    }
}
```

- [x] **Step 2: Register module in lib.rs**

In `crates/core/src/lib.rs`, add:
```rust
pub mod disk_space;
```

- [x] **Step 3: Run tests (expect failures — SyncError::DiskSpace not yet defined)**

Run: `cargo test -p repoharbor-core disk_space`
Expected: FAIL — `SyncError::DiskSpace` variant doesn't exist yet

- [x] **Step 4: Commit (tests will pass after Task 3)**

```bash
git add crates/core/src/disk_space.rs crates/core/src/lib.rs
git commit -m "feat: add disk_space module with get_disk_usage, check_disk_space, calculate_changes_size"
```

---

## Task 3: Add SyncError::DiskSpace variant

**Files:**
- Modify: `crates/core/src/error.rs`

**Interfaces:**
- Produces: `SyncError::DiskSpace { required_space: u64, available_space: u64 }`, `category() -> "disk_space"`

- [x] **Step 1: Write failing test for DiskSpace category**

In `crates/core/src/error.rs`, add to the test module (or create one):
```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_disk_space_category() {
        let err = SyncError::DiskSpace {
            required_space: 1000,
            available_space: 500,
        };
        assert_eq!(err.category(), "disk_space");
    }

    #[test]
    fn test_disk_space_display() {
        let err = SyncError::DiskSpace {
            required_space: 1000,
            available_space: 500,
        };
        let msg = err.to_string();
        assert!(msg.contains("1000"));
        assert!(msg.contains("500"));
    }
}
```

- [x] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-core error::tests`
Expected: FAIL — `DiskSpace` variant doesn't exist

- [x] **Step 3: Add DiskSpace variant to SyncError**

In `crates/core/src/error.rs`, add variant after `ApiRateLimit`:
```rust
    #[error("disk space insufficient: required {required_space} bytes, available {available_space} bytes")]
    DiskSpace {
        required_space: u64,
        available_space: u64,
    },
```

And add to `category()` match:
```rust
            Self::DiskSpace { .. } => "disk_space",
```

- [x] **Step 4: Run tests to verify they pass**

Run: `cargo test -p repoharbor-core error`
Expected: PASS

- [x] **Step 5: Run disk_space tests (should now pass too)**

Run: `cargo test -p repoharbor-core disk_space`
Expected: PASS

- [x] **Step 6: Commit**

```bash
git add crates/core/src/error.rs
git commit -m "feat: add SyncError::DiskSpace variant with category and display"
```

---

## Task 4: Add disk_space_threshold_gb to Settings

**Files:**
- Modify: `crates/core/src/models.rs`
- Modify: `crates/server/src/state.rs`

**Interfaces:**
- Produces: `Settings.disk_space_threshold_gb: u32` (default 1)

- [x] **Step 1: Add field to Settings struct**

In `crates/core/src/models.rs`, add to `Settings` struct (after `api_quota_threshold`):
```rust
    #[serde(default = "default_disk_space_threshold_gb")]
    pub disk_space_threshold_gb: u32,
```

And add the default function:
```rust
fn default_disk_space_threshold_gb() -> u32 {
    1
}
```

- [x] **Step 2: Add reading in state.rs (both REPOHARBOR_DATA_DIR and location paths)**

In `crates/server/src/state.rs`, add to both Settings construction blocks (after `api_quota_threshold`):
```rust
                disk_space_threshold_gb: settings_map
                    .get("disk_space_threshold_gb")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(1),
```

- [x] **Step 3: Verify build**

Run: `cargo build`
Expected: PASS

- [x] **Step 4: Commit**

```bash
git add crates/core/src/models.rs crates/server/src/state.rs
git commit -m "feat: add disk_space_threshold_gb setting (default 1GB)"
```

---

## Task 5: Add fetch_repo_size to releases.rs

**Files:**
- Modify: `crates/core/src/releases.rs`

**Interfaces:**
- Produces: `fetch_repo_size(owner, repo, proxy, quota_tracker) -> Result<u64, SyncError>`

- [x] **Step 1: Add GitHubRepoInfo struct and fetch_repo_size function**

In `crates/core/src/releases.rs`, add:
```rust
#[derive(Deserialize)]
struct GitHubRepoInfo {
    size: u64,  // KB
}

pub async fn fetch_repo_size(
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    quota_tracker: QuotaTracker,
) -> Result<u64, SyncError> {
    let client = build_client(proxy)?;
    let url = format!("https://api.github.com/repos/{}/{}", owner, repo);
    let resp = client
        .get(&url)
        .header("User-Agent", "RepoHarbor")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| SyncError::Network(format!("GitHub API request failed: {}", e)))?;

    let status = resp.status();
    if status.as_u16() == 404 {
        return Err(SyncError::NotFound(format!(
            "Repository {}/{} not found",
            owner, repo
        )));
    }
    if status.as_u16() == 429 {
        quota_tracker.update_from_headers(resp.headers());
        let reset_at = parse_reset_at_from_headers(resp.headers());
        return Err(SyncError::ApiRateLimit { reset_at });
    }
    if status.as_u16() == 403 {
        quota_tracker.update_from_headers(resp.headers());
        let remaining = resp
            .headers()
            .get("x-ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("0");
        if remaining == "0" {
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
        return Err(SyncError::Auth(format!("GitHub API 403: {}", owner)));
    }
    if status.is_server_error() {
        return Err(SyncError::Network(format!(
            "GitHub API server error: {}",
            status
        )));
    }
    if !status.is_success() {
        return Err(SyncError::Other(anyhow::anyhow!(
            "GitHub API error: {}",
            status
        )));
    }
    quota_tracker.update_from_headers(resp.headers());
    let info: GitHubRepoInfo = resp
        .json()
        .await
        .map_err(|e| SyncError::Other(anyhow::anyhow!("Failed to parse repo info: {}", e)))?;
    Ok(info.size * 1024)  // KB → bytes
}
```

- [x] **Step 2: Verify build**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/core/src/releases.rs
git commit -m "feat: add fetch_repo_size for GitHub API repo size estimation"
```

---

## Task 6: Integrate disk space checks in execute_sync_phases

**Files:**
- Modify: `crates/core/src/task_manager.rs`

**Interfaces:**
- Consumes: `disk_space::get_disk_usage`, `disk_space::check_disk_space`, `disk_space::calculate_changes_size`, `releases::fetch_repo_size`
- Produces: Disk space checks before Phase 1 (clone) and Phase 3 (apply)

- [x] **Step 1: Add clone-phase disk space check**

In `crates/core/src/task_manager.rs`, in `execute_sync_phases`, before `// Phase 1: Clone` (around line 903), insert:
```rust
        // Disk space check — clone phase
        let threshold = self.settings.read().unwrap_or_else(|e| e.into_inner())
            .disk_space_threshold_gb as u64 * 1_073_741_824;
        let cache_dir_clone = self.cache_dir.clone();
        let cache_usage = tokio::task::spawn_blocking(move || {
            crate::disk_space::get_disk_usage(&cache_dir_clone)
        })
        .await
        .unwrap_or_default();

        if repo.platform == "github" {
            match crate::releases::fetch_repo_size(
                &repo.owner, &repo.repo, proxy, self.quota_tracker.clone(),
            ).await {
                Ok(estimated_size) => {
                    if let Err(e) = crate::disk_space::check_disk_space(
                        cache_usage.available_bytes, estimated_size, threshold
                    ) {
                        return Err(e);
                    }
                }
                Err(crate::error::SyncError::ApiRateLimit { .. }) => {
                    tracing::warn!(item_id = %item.id, "GitHub API rate limited, skipping clone disk space check");
                }
                Err(e) => {
                    tracing::warn!(item_id = %item.id, error = %e, "Failed to fetch repo size, skipping clone disk space check");
                }
            }
        }
```

- [x] **Step 2: Add apply-phase disk space check**

Before `// Phase 3: Apply` (around line 965), insert:
```rust
        // Disk space check — apply phase
        let dest_dir_clone = dest_dir.clone();
        let dest_usage = tokio::task::spawn_blocking(move || {
            crate::disk_space::get_disk_usage(&dest_dir_clone)
        })
        .await
        .unwrap_or_default();

        let source_dir_clone = source_dir.clone();
        let changes_clone = changes.clone();
        let changes_size = tokio::task::spawn_blocking(move || {
            crate::disk_space::calculate_changes_size(&source_dir_clone, &changes_clone)
        })
        .await
        .unwrap_or(0);

        if let Err(e) = crate::disk_space::check_disk_space(
            dest_usage.available_bytes, changes_size, threshold
        ) {
            return Err(e);
        }
```

- [x] **Step 3: Verify build**

Run: `cargo build`
Expected: PASS

- [x] **Step 4: Run all tests**

Run: `cargo test`
Expected: All existing tests pass (no new test failures)

- [x] **Step 5: Commit**

```bash
git add crates/core/src/task_manager.rs
git commit -m "feat: integrate disk space checks in execute_sync_phases (clone + apply)"
```

---

## Task 7: Create disk_usage API route

**Files:**
- Create: `crates/server/src/routes/disk_usage.rs`
- Modify: `crates/server/src/routes/mod.rs`

**Interfaces:**
- Produces: `GET /api/disk-usage` and `GET /api/disk-usage?dock_id=<id>`

- [x] **Step 1: Create disk_usage.rs route handler**

Create `crates/server/src/routes/disk_usage.rs`:
```rust
use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    Json,
};
use repoharbor_core::disk_space;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Serialize)]
pub struct DiskUsageInfo {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
}

impl From<disk_space::DiskUsage> for DiskUsageInfo {
    fn from(d: disk_space::DiskUsage) -> Self {
        Self {
            total_bytes: d.total_bytes,
            used_bytes: d.used_bytes,
            available_bytes: d.available_bytes,
        }
    }
}

#[derive(Serialize)]
pub struct DockDiskUsage {
    pub dock_id: String,
    pub dock_name: String,
    pub root_path: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
}

#[derive(Serialize)]
pub struct DiskUsageResponse {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub docks: Vec<DockDiskUsage>,
    pub cache: DiskUsageInfo,
}

#[derive(Deserialize)]
pub struct DiskUsageQuery {
    pub dock_id: Option<String>,
}

pub async fn get_disk_usage(
    State(state): State<Arc<AppState>>,
    Query(query): Query<DiskUsageQuery>,
) -> Result<Json<DiskUsageResponse>, ApiError> {
    let docks = state.dock_repo.list().await?;

    if let Some(dock_id) = query.dock_id {
        let dock = state.dock_repo.get(&dock_id).await?
            .ok_or_else(|| ApiError::NotFound(format!("dock {} 不存在", dock_id)))?;

        let dock_path = PathBuf::from(&dock.root_path);
        let usage = tokio::task::spawn_blocking(move || {
            disk_space::get_disk_usage(&dock_path)
        })
        .await
        .unwrap_or_default();

        let dock_usage = DockDiskUsage {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            root_path: dock.root_path.clone(),
            total_bytes: usage.total_bytes,
            used_bytes: usage.used_bytes,
            available_bytes: usage.available_bytes,
        };

        return Ok(Json(DiskUsageResponse {
            total_bytes: usage.total_bytes,
            used_bytes: usage.used_bytes,
            available_bytes: usage.available_bytes,
            docks: vec![dock_usage],
            cache: DiskUsageInfo::default(),
        }));
    }

    let mut dock_usages = Vec::new();
    for dock in &docks {
        let dock_path = PathBuf::from(&dock.root_path);
        let usage = tokio::task::spawn_blocking(move || {
            disk_space::get_disk_usage(&dock_path)
        })
        .await
        .unwrap_or_default();

        dock_usages.push(DockDiskUsage {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            root_path: dock.root_path.clone(),
            total_bytes: usage.total_bytes,
            used_bytes: usage.used_bytes,
            available_bytes: usage.available_bytes,
        });
    }

    let cache_dir = state.cache_dir.clone();
    let cache_usage = tokio::task::spawn_blocking(move || {
        disk_space::get_disk_usage(&cache_dir)
    })
    .await
    .unwrap_or_default();

    Ok(Json(DiskUsageResponse {
        total_bytes: cache_usage.total_bytes,
        used_bytes: cache_usage.used_bytes,
        available_bytes: cache_usage.available_bytes,
        docks: dock_usages,
        cache: cache_usage.into(),
    }))
}
```

- [x] **Step 2: Register module and route in mod.rs**

In `crates/server/src/routes/mod.rs`, add:
```rust
pub mod disk_usage;
```

And add route in `create_router`:
```rust
        .route("/api/disk-usage", get(disk_usage::get_disk_usage))
```

- [x] **Step 3: Add Default impl for DiskUsageInfo**

Add to `disk_usage.rs`:
```rust
impl Default for DiskUsageInfo {
    fn default() -> Self {
        Self { total_bytes: 0, used_bytes: 0, available_bytes: 0 }
    }
}
```

- [x] **Step 4: Verify build**

Run: `cargo build`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add crates/server/src/routes/disk_usage.rs crates/server/src/routes/mod.rs
git commit -m "feat: add GET /api/disk-usage endpoint for disk usage queries"
```

---

## Task 8: Frontend — domain.ts and api.ts

**Files:**
- Modify: `frontend/src/domain.ts`
- Modify: `frontend/src/api.ts`

**Interfaces:**
- Produces: `DiskUsage`, `DockDiskUsage`, `DiskUsageResponse` interfaces, `getDiskUsage()` function

- [ ] **Step 1: Add interfaces to domain.ts**

In `frontend/src/domain.ts`, add:
```typescript
export interface DiskUsage {
  total_bytes: number;
  used_bytes: number;
  available_bytes: number;
}

export interface DockDiskUsage extends DiskUsage {
  dock_id: string;
  dock_name: string;
  root_path: string;
}

export interface DiskUsageResponse extends DiskUsage {
  docks: DockDiskUsage[];
  cache: DiskUsage;
}
```

- [ ] **Step 2: Add API function to api.ts**

In `frontend/src/api.ts`, add:
```typescript
export async function getDiskUsage(dockId?: string): Promise<DiskUsageResponse> {
  const params = dockId ? `?dock_id=${encodeURIComponent(dockId)}` : '';
  const resp = await fetch(`/api/disk-usage${params}`);
  if (!resp.ok) {
    throw new Error(`Failed to fetch disk usage: ${resp.statusText}`);
  }
  return resp.json();
}
```

Also add the import for `DiskUsageResponse`:
```typescript
import type { DiskUsageResponse } from './domain';
```

- [ ] **Step 3: Verify TypeScript compilation**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (or use `npm run build` if available)

- [ ] **Step 4: Commit**

```bash
git add frontend/src/domain.ts frontend/src/api.ts
git commit -m "feat: add DiskUsage interfaces and getDiskUsage API function"
```

---

## Task 9: Frontend — DiskUsageBar component

**Files:**
- Create: `frontend/src/components/DiskUsageBar.tsx`
- Modify: `frontend/src/i18n.ts`

**Interfaces:**
- Produces: `DiskUsageBar` component

- [ ] **Step 1: Create DiskUsageBar component**

Create `frontend/src/components/DiskUsageBar.tsx`:
```tsx
import React from 'react';
import type { DiskUsage } from '../domain';

interface DiskUsageBarProps {
  usage: DiskUsage;
  label?: string;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

export const DiskUsageBar: React.FC<DiskUsageBarProps> = ({ usage, label }) => {
  const total = usage.total_bytes;
  const used = usage.used_bytes;
  const available = usage.available_bytes;
  const usedPercent = total > 0 ? (used / total) * 100 : 0;
  const availablePercent = 100 - usedPercent;
  const isLow = availablePercent < 20;

  const barColor = isLow ? '#ef4444' : '#3b82f6';
  const textColor = isLow ? 'text-red-600' : 'text-gray-600';

  return (
    <div className="disk-usage-bar">
      {label && <div className="text-sm font-medium mb-1">{label}</div>}
      <div className="flex items-center gap-2">
        <div className="flex-1 h-4 bg-gray-200 rounded overflow-hidden">
          <div
            className="h-full rounded transition-all"
            style={{ width: `${usedPercent}%`, backgroundColor: barColor }}
          />
        </div>
        <span className={`text-xs whitespace-nowrap ${textColor}`}>
          {formatBytes(available)} free / {formatBytes(total)}
        </span>
      </div>
      {isLow && (
        <div className="text-xs text-red-600 mt-1">
          磁盘空间不足
        </div>
      )}
    </div>
  );
};
```

- [ ] **Step 2: Add i18n keys**

In `frontend/src/i18n.ts`, add to both `en` and `zh` translation objects:
```typescript
// en:
diskUsage: {
  title: 'Disk Usage',
  available: 'Available',
  used: 'Used',
  total: 'Total',
  lowSpaceWarning: 'Low disk space',
},
// zh:
diskUsage: {
  title: '磁盘使用',
  available: '可用',
  used: '已用',
  total: '总量',
  lowSpaceWarning: '磁盘空间不足',
},
```

- [ ] **Step 3: Verify build**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/DiskUsageBar.tsx frontend/src/i18n.ts
git commit -m "feat: add DiskUsageBar component with progress bar and low space warning"
```

---

## Task 10: Integration verification

**Files:**
- No new files

- [ ] **Step 1: Run cargo build**

Run: `cargo build`
Expected: PASS, no errors

- [ ] **Step 2: Run cargo test**

Run: `cargo test`
Expected: All tests pass

- [ ] **Step 3: Run frontend build (if available)**

Run: `cd frontend && npm run build`
Expected: PASS (if npm build is configured)

- [ ] **Step 4: Commit any remaining changes**

```bash
git add -A
git commit -m "chore: integration verification for disk-space-protection"
```

---

## Self-Review

**1. Spec coverage:**
- disk-space-guard: clone check (Task 6), apply check (Task 6), error classification (Task 3), threshold config (Task 4) ✓
- disk-usage-query: API endpoint (Task 7), cache info (Task 7), frontend display (Task 9) ✓
- sync-engine: clone + apply checks (Task 6), non-GitHub skip (Task 6) ✓

**2. Placeholder scan:** No TBD/TODO found. All steps have complete code.

**3. Type consistency:** `DiskUsage` struct in core, `DiskUsageInfo` in server route, `DiskUsage` interface in frontend — all consistent field names. `check_disk_space(available, required, threshold)` matches usage in Task 6.

**4. Task count:** 10 tasks covering 17 items from tasks.md (grouped logically).
