---
change: disk-space-protection
design-doc: docs/superpowers/specs/2026-09-08-disk-space-protection-design.md
base-ref: 0b13e840bffd928f2f2ad6f731b8e09cfbceb6b7
archived-with: 2026-09-09-disk-space-protection
---

# 磁盘空间保护实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**目标：** 为同步引擎添加磁盘空间保护（克隆前和应用前检查），并提供磁盘使用量查询 API + 前端展示。

**架构：** 逻辑分离方案 — 纯逻辑函数（`check_disk_space`、`calculate_changes_size`）与文件系统访问（`get_disk_usage` 使用 fs2）分离。GitHub API `fetch_repo_size` 放在 releases.rs 中。core 中新增 `disk_space.rs` 模块，server 中新增 `disk_usage.rs` 路由，前端新增 `DiskUsageBar.tsx` 组件。

**技术栈：** Rust（fs2 crate、axum），TypeScript/React（前端），TDD with cargo test

## 全局约束

- 语言：zh-CN（注释和 i18n 使用中文）
- 平台：Windows（主要），跨平台（fs2 用于磁盘空间查询）
- 不新增数据库 schema 变更
- fs2 = "0.4" 用于跨平台磁盘空间查询
- 默认安全阈值：1GB
- 非 GitHub 仓库跳过克隆阶段检查，仅执行应用阶段检查
- GitHub API 速率限制：降级为跳过克隆检查（不阻塞同步）

---

## 文件结构

| 文件 | 操作 | 职责 |
|------|------|------|
| `crates/core/Cargo.toml` | 修改 | 添加 fs2 依赖 |
| `crates/core/src/disk_space.rs` | 创建 | 磁盘空间查询 + 检查逻辑 + 变更大小计算 |
| `crates/core/src/lib.rs` | 修改 | 注册 disk_space 模块 |
| `crates/core/src/error.rs` | 修改 | 添加 SyncError::DiskSpace 变体 |
| `crates/core/src/models.rs` | 修改 | 在 Settings 中添加 disk_space_threshold_gb |
| `crates/core/src/releases.rs` | 修改 | 添加 fetch_repo_size 函数 |
| `crates/core/src/task_manager.rs` | 修改 | 在 execute_sync_phases 中插入磁盘空间检查 |
| `crates/server/src/state.rs` | 修改 | 读取 disk_space_threshold_gb 设置 |
| `crates/server/src/routes/disk_usage.rs` | 创建 | 磁盘使用量查询 API 处理器 |
| `crates/server/src/routes/mod.rs` | 修改 | 注册 disk_usage 路由 |
| `frontend/src/domain.ts` | 修改 | 添加 DiskUsage 接口 |
| `frontend/src/api.ts` | 修改 | 添加 getDiskUsage 函数 |
| `frontend/src/components/DiskUsageBar.tsx` | 创建 | 磁盘使用量进度条组件 |
| `frontend/src/i18n.ts` | 修改 | 添加磁盘使用量 i18n 键 |

---

## 任务 1：添加 fs2 依赖

**文件：**
- 修改：`crates/core/Cargo.toml`

**接口：**
- 产出：fs2 crate 可作为 repoharbor-core 的依赖

- [x] **步骤 1：将 fs2 添加到 workspace 依赖**

在根目录 `Cargo.toml` 的 `[workspace.dependencies]` 中添加：
```toml
fs2 = "0.4"
```

- [x] **步骤 2：将 fs2 添加到 core crate**

在 `crates/core/Cargo.toml` 中添加：
```toml
fs2 = { workspace = true }
```

- [x] **步骤 3：验证构建**

运行：`cargo build`
预期：通过，无错误

- [x] **步骤 4：提交**

```bash
git add Cargo.toml crates/core/Cargo.toml
git commit -m "feat: add fs2 crate dependency for disk space queries"
```

---

## 任务 2：创建 disk_space.rs 模块

**文件：**
- 创建：`crates/core/src/disk_space.rs`
- 修改：`crates/core/src/lib.rs`

**接口：**
- 产出：`DiskUsage` 结构体、`get_disk_usage()`、`check_disk_space()`、`calculate_changes_size()`

- [x] **步骤 1：为 check_disk_space 编写失败测试**

先创建 `crates/core/src/disk_space.rs` 并包含测试模块：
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

- [x] **步骤 2：在 lib.rs 中注册模块**

在 `crates/core/src/lib.rs` 中添加：
```rust
pub mod disk_space;
```

- [x] **步骤 3：运行测试（预期失败 — SyncError::DiskSpace 尚未定义）**

运行：`cargo test -p repoharbor-core disk_space`
预期：失败 — `SyncError::DiskSpace` 变体尚不存在

- [x] **步骤 4：提交（测试将在任务 3 完成后通过）**

```bash
git add crates/core/src/disk_space.rs crates/core/src/lib.rs
git commit -m "feat: add disk_space module with get_disk_usage, check_disk_space, calculate_changes_size"
```

---

## 任务 3：添加 SyncError::DiskSpace 变体

**文件：**
- 修改：`crates/core/src/error.rs`

**接口：**
- 产出：`SyncError::DiskSpace { required_space: u64, available_space: u64 }`，`category() -> "disk_space"`

- [x] **步骤 1：为 DiskSpace category 编写失败测试**

在 `crates/core/src/error.rs` 的测试模块中添加（或创建测试模块）：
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

- [x] **步骤 2：运行测试验证失败**

运行：`cargo test -p repoharbor-core error::tests`
预期：失败 — `DiskSpace` 变体不存在

- [x] **步骤 3：向 SyncError 添加 DiskSpace 变体**

在 `crates/core/src/error.rs` 中，在 `ApiRateLimit` 之后添加变体：
```rust
    #[error("disk space insufficient: required {required_space} bytes, available {available_space} bytes")]
    DiskSpace {
        required_space: u64,
        available_space: u64,
    },
```

并在 `category()` match 中添加：
```rust
            Self::DiskSpace { .. } => "disk_space",
```

- [x] **步骤 4：运行测试验证通过**

运行：`cargo test -p repoharbor-core error`
预期：通过

- [x] **步骤 5：运行 disk_space 测试（此时也应通过）**

运行：`cargo test -p repoharbor-core disk_space`
预期：通过

- [x] **步骤 6：提交**

```bash
git add crates/core/src/error.rs
git commit -m "feat: add SyncError::DiskSpace variant with category and display"
```

---

## 任务 4：在 Settings 中添加 disk_space_threshold_gb

**文件：**
- 修改：`crates/core/src/models.rs`
- 修改：`crates/server/src/state.rs`

**接口：**
- 产出：`Settings.disk_space_threshold_gb: u32`（默认 1）

- [x] **步骤 1：向 Settings 结构体添加字段**

在 `crates/core/src/models.rs` 的 `Settings` 结构体中（在 `api_quota_threshold` 之后）添加：
```rust
    #[serde(default = "default_disk_space_threshold_gb")]
    pub disk_space_threshold_gb: u32,
```

并添加默认函数：
```rust
fn default_disk_space_threshold_gb() -> u32 {
    1
}
```

- [x] **步骤 2：在 state.rs 中添加读取逻辑（REPOHARBOR_DATA_DIR 和 location 两条路径）**

在 `crates/server/src/state.rs` 的两个 Settings 构造块中（在 `api_quota_threshold` 之后）添加：
```rust
                disk_space_threshold_gb: settings_map
                    .get("disk_space_threshold_gb")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(1),
```

- [x] **步骤 3：验证构建**

运行：`cargo build`
预期：通过

- [x] **步骤 4：提交**

```bash
git add crates/core/src/models.rs crates/server/src/state.rs
git commit -m "feat: add disk_space_threshold_gb setting (default 1GB)"
```

---

## 任务 5：在 releases.rs 中添加 fetch_repo_size

**文件：**
- 修改：`crates/core/src/releases.rs`

**接口：**
- 产出：`fetch_repo_size(owner, repo, proxy, quota_tracker) -> Result<u64, SyncError>`

- [x] **步骤 1：添加 GitHubRepoInfo 结构体和 fetch_repo_size 函数**

在 `crates/core/src/releases.rs` 中添加：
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

- [x] **步骤 2：验证构建**

运行：`cargo build -p repoharbor-core`
预期：通过

- [x] **步骤 3：提交**

```bash
git add crates/core/src/releases.rs
git commit -m "feat: add fetch_repo_size for GitHub API repo size estimation"
```

---

## 任务 6：在 execute_sync_phases 中集成磁盘空间检查

**文件：**
- 修改：`crates/core/src/task_manager.rs`

**接口：**
- 消费：`disk_space::get_disk_usage`、`disk_space::check_disk_space`、`disk_space::calculate_changes_size`、`releases::fetch_repo_size`
- 产出：在 Phase 1（克隆）和 Phase 3（应用）之前插入磁盘空间检查

- [x] **步骤 1：添加克隆阶段磁盘空间检查**

在 `crates/core/src/task_manager.rs` 的 `execute_sync_phases` 中，在 `// Phase 1: Clone` 之前（约第 903 行）插入：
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

- [x] **步骤 2：添加应用阶段磁盘空间检查**

在 `// Phase 3: Apply` 之前（约第 965 行）插入：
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

- [x] **步骤 3：验证构建**

运行：`cargo build`
预期：通过

- [x] **步骤 4：运行所有测试**

运行：`cargo test`
预期：所有现有测试通过（无新增测试失败）

- [x] **步骤 5：提交**

```bash
git add crates/core/src/task_manager.rs
git commit -m "feat: integrate disk space checks in execute_sync_phases (clone + apply)"
```

---

## 任务 7：创建 disk_usage API 路由

**文件：**
- 创建：`crates/server/src/routes/disk_usage.rs`
- 修改：`crates/server/src/routes/mod.rs`

**接口：**
- 产出：`GET /api/disk-usage` 和 `GET /api/disk-usage?dock_id=<id>`

- [x] **步骤 1：创建 disk_usage.rs 路由处理器**

创建 `crates/server/src/routes/disk_usage.rs`：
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

- [x] **步骤 2：在 mod.rs 中注册模块和路由**

在 `crates/server/src/routes/mod.rs` 中添加：
```rust
pub mod disk_usage;
```

并在 `create_router` 中添加路由：
```rust
        .route("/api/disk-usage", get(disk_usage::get_disk_usage))
```

- [x] **步骤 3：为 DiskUsageInfo 添加 Default 实现**

在 `disk_usage.rs` 中添加：
```rust
impl Default for DiskUsageInfo {
    fn default() -> Self {
        Self { total_bytes: 0, used_bytes: 0, available_bytes: 0 }
    }
}
```

- [x] **步骤 4：验证构建**

运行：`cargo build`
预期：通过

- [x] **步骤 5：提交**

```bash
git add crates/server/src/routes/disk_usage.rs crates/server/src/routes/mod.rs
git commit -m "feat: add GET /api/disk-usage endpoint for disk usage queries"
```

---

## 任务 8：前端 — domain.ts 和 api.ts

**文件：**
- 修改：`frontend/src/domain.ts`
- 修改：`frontend/src/api.ts`

**接口：**
- 产出：`DiskUsage`、`DockDiskUsage`、`DiskUsageResponse` 接口，`getDiskUsage()` 函数

- [x] **步骤 1：向 domain.ts 添加接口**

在 `frontend/src/domain.ts` 中添加：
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

- [x] **步骤 2：向 api.ts 添加 API 函数**

在 `frontend/src/api.ts` 中添加：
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

同时添加 `DiskUsageResponse` 的导入：
```typescript
import type { DiskUsageResponse } from './domain';
```

- [x] **步骤 3：验证 TypeScript 编译**

运行：`cd frontend && npx tsc --noEmit`
预期：通过（如有 `npm run build` 也可使用）

- [x] **步骤 4：提交**

```bash
git add frontend/src/domain.ts frontend/src/api.ts
git commit -m "feat: add DiskUsage interfaces and getDiskUsage API function"
```

---

## 任务 9：前端 — DiskUsageBar 组件

**文件：**
- 创建：`frontend/src/components/DiskUsageBar.tsx`
- 修改：`frontend/src/i18n.ts`

**接口：**
- 产出：`DiskUsageBar` 组件

- [x] **步骤 1：创建 DiskUsageBar 组件**

创建 `frontend/src/components/DiskUsageBar.tsx`：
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

- [x] **步骤 2：添加 i18n 键**

在 `frontend/src/i18n.ts` 的 `en` 和 `zh` 翻译对象中添加：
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

- [x] **步骤 3：验证构建**

运行：`cd frontend && npx tsc --noEmit`
预期：通过

- [x] **步骤 4：提交**

```bash
git add frontend/src/components/DiskUsageBar.tsx frontend/src/i18n.ts
git commit -m "feat: add DiskUsageBar component with progress bar and low space warning"
```

---

## 任务 10：集成验证

**文件：**
- 无新增文件

- [x] **步骤 1：运行 cargo build**

运行：`cargo build`
预期：通过，无错误

- [x] **步骤 2：运行 cargo test**

运行：`cargo test`
预期：所有测试通过

- [x] **步骤 3：运行前端构建（如可用）**

运行：`cd frontend && npm run build`
预期：通过（如已配置 npm build）

- [x] **步骤 4：提交所有剩余变更**

```bash
git add -A
git commit -m "chore: integration verification for disk-space-protection"
```

---

## 自我审查

**1. 规格覆盖：**
- disk-space-guard：克隆检查（任务 6）、应用检查（任务 6）、错误分类（任务 3）、阈值配置（任务 4）✓
- disk-usage-query：API 端点（任务 7）、缓存信息（任务 7）、前端展示（任务 9）✓
- sync-engine：克隆 + 应用检查（任务 6）、非 GitHub 跳过（任务 6）✓

**2. 占位符扫描：** 未发现 TBD/TODO。所有步骤均有完整代码。

**3. 类型一致性：** core 中的 `DiskUsage` 结构体、server 路由中的 `DiskUsageInfo`、前端的 `DiskUsage` 接口 — 字段名全部一致。`check_disk_space(available, required, threshold)` 与任务 6 中的使用匹配。

**4. 任务数量：** 10 个任务覆盖 tasks.md 中的 17 个条目（按逻辑分组）。
