---
comet_change: disk-space-protection
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-09-disk-space-protection
status: final
---

# Disk Space Protection — Technical Design

## 1. 概述

本文档是对 `disk-space-protection` OpenSpec change 的深度技术设计，涵盖实现方案、技术风险、测试策略和边界条件。OpenSpec delta spec（`disk-space-guard`、`disk-usage-query`、`sync-engine`）是能力规格的事实源，本设计文档是对它的技术细化。

### 上游产物

- Proposal: `openspec/changes/disk-space-protection/proposal.md`
- Open Design: `openspec/changes/disk-space-protection/design.md`（D1-D6 高层决策）
- Tasks: `openspec/changes/disk-space-protection/tasks.md`（6 组 17 个任务）
- Delta Specs: `disk-space-guard`、`disk-usage-query`、`sync-engine`

## 2. 实现方式：逻辑分离

选择**逻辑分离**方案，不引入 trait 抽象：

| 函数 | 职责 | 可测试性 |
|------|------|---------|
| `get_disk_usage(path)` | 使用 fs2 查询真实磁盘 | tempdir + 真实文件系统 |
| `check_disk_space(available, required, threshold)` | 纯逻辑：比较 + 错误构造 | 单元测试，覆盖所有分支 |
| `fetch_repo_size(owner, repo, proxy, quota_tracker)` | GitHub API 获取仓库大小 | 集成测试（需网络） |
| `calculate_changes_size(source, changes)` | 从 changes 计算待写入大小 | 单元测试，使用 tempdir |

理由：与现有代码库模式一致（如 `paths.rs` 中 `count_files_and_size_unbounded` 也是直接函数，无 trait 抽象）。逻辑分离使核心检查逻辑可单元测试，无需 mock 文件系统。

## 3. 模块结构

### 3.1 新增模块 `crates/core/src/disk_space.rs`

```rust
use crate::error::SyncError;
use std::path::Path;

#[derive(Debug, Clone, serde::Serialize)]
pub struct DiskUsage {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
}

/// 使用 fs2 查询路径所在磁盘的使用情况。
/// 路径不存在时返回全零。
pub fn get_disk_usage(path: &Path) -> DiskUsage {
    // 使用 fs2::FileExt::available_space() 和 total_space()
    // 需要先打开路径上的文件或创建临时文件获取 file handle
    // 如果路径是目录，直接 open 即可
}

/// 纯逻辑：检查磁盘空间是否充足。
/// available: 当前剩余空间（字节）
/// required: 预估所需空间（字节）
/// threshold: 安全阈值（字节）
/// 返回 Ok(()) 或 SyncError::DiskSpace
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

/// 从 compare 结果计算待写入文件总大小（Add + Modify）。
pub fn calculate_changes_size(
    source: &Path,
    changes: &[crate::models::PreviewChange],
) -> u64 {
    use crate::models::ChangeKind;
    changes.iter()
        .filter(|c| matches!(c.kind, ChangeKind::Add | ChangeKind::Modify))
        .filter_map(|c| std::fs::metadata(source.join(&c.path)).ok())
        .map(|m| m.len())
        .sum()
}
```

### 3.2 `crates/core/src/lib.rs` 注册

```rust
pub mod disk_space;  // 新增
```

### 3.3 SyncError 扩展 `crates/core/src/error.rs`

```rust
pub enum SyncError {
    // ... 现有变体 ...
    #[error("disk space insufficient: required {required_space} bytes, available {available_space} bytes")]
    DiskSpace {
        required_space: u64,
        available_space: u64,
    },
}

impl SyncError {
    pub fn category(&self) -> &'static str {
        match self {
            // ... 现有分支 ...
            Self::DiskSpace { .. } => "disk_space",
        }
    }
}
```

### 3.4 Settings 扩展 `crates/core/src/models.rs`

```rust
pub struct Settings {
    // ... 现有字段 ...
    #[serde(default = "default_disk_space_threshold_gb")]
    pub disk_space_threshold_gb: u32,
}

fn default_disk_space_threshold_gb() -> u32 {
    1  // 默认 1GB
}
```

`state.rs` 中读取设置时添加：
```rust
disk_space_threshold_gb: settings_map
    .get("disk_space_threshold_gb")
    .and_then(|v| v.parse().ok())
    .unwrap_or(1),
```

### 3.5 GitHub 仓库大小获取 `crates/core/src/releases.rs`

```rust
#[derive(Deserialize)]
struct GitHubRepoInfo {
    size: u64,  // KB
}

/// 从 GitHub API 获取仓库大小（字节）。
/// 复用已有的 build_client、parse_reset_at_from_headers 和 quota 限速处理。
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
    // 处理 404/429/403/5xx，与 fetch_releases 一致
    // ...
    let info: GitHubRepoInfo = resp.json().await?;
    Ok(info.size * 1024)  // KB → bytes
}
```

### 3.6 API 路由 `crates/server/src/routes/disk_usage.rs`

```rust
#[derive(Serialize)]
pub struct DiskUsageInfo {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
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
    // 单 dock 查询：返回该 dock 所在磁盘的使用情况
    // 全局查询：遍历所有 dock + cache 目录
    // 使用 tokio::task::spawn_blocking 调用 repoharbor_core::disk_space::get_disk_usage
}
```

路由注册（`routes/mod.rs`）：
```rust
pub mod disk_usage;  // 新增
// .route("/api/disk-usage", get(disk_usage::get_disk_usage))
```

### 3.7 `execute_sync_phases` 集成

在 `task_manager.rs` 的 `execute_sync_phases` 中插入检查：

**Phase 1 (clone) 前**（在 line 903 `// Phase 1: Clone` 之前）：

```rust
// 磁盘空间检查 — clone 阶段
let threshold = self.settings.read().unwrap()
    .disk_space_threshold_gb as u64 * 1_073_741_824;
let cache_usage = tokio::task::spawn_blocking({
    let cache_dir = self.cache_dir.clone();
    move || repoharbor_core::disk_space::get_disk_usage(&cache_dir)
}).await.unwrap_or_default();

if repo.platform == "github" {
    if let Ok(estimated_size) = crate::releases::fetch_repo_size(
        &repo.owner, &repo.repo, proxy, self.quota_tracker.clone(),
    ).await {
        if let Err(e) = repoharbor_core::disk_space::check_disk_space(
            cache_usage.available_bytes, estimated_size, threshold
        ) {
            return Err(e);
        }
    }
    // fetch_repo_size 失败（如 API 限速）时降级为跳过 clone 检查
}
// 非 GitHub 仓库跳过 clone 前检查
```

**Phase 3 (apply) 前**（在 line 965 `// Phase 3: Apply` 之前）：

```rust
// 磁盘空间检查 — apply 阶段
let dest_usage = tokio::task::spawn_blocking({
    let dest_dir = dest_dir.clone();
    move || repoharbor_core::disk_space::get_disk_usage(&dest_dir)
}).await.unwrap_or_default();

let changes_size = repoharbor_core::disk_space::calculate_changes_size(
    &source_dir, &changes
);

if let Err(e) = repoharbor_core::disk_space::check_disk_space(
    dest_usage.available_bytes, changes_size, threshold
) {
    return Err(e);
}
```

### 3.8 前端

**`frontend/src/domain.ts`**：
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

**`frontend/src/api.ts`**：
```typescript
export async function getDiskUsage(dockId?: string): Promise<DiskUsageResponse> {
  const params = dockId ? `?dock_id=${dockId}` : '';
  const resp = await fetch(`/api/disk-usage${params}`);
  if (!resp.ok) throw new Error('Failed to fetch disk usage');
  return resp.json();
}
```

**`frontend/src/components/DiskUsageBar.tsx`**：
- 进度条组件，展示已用/总量比例
- 可用空间 <20% 时变红警告
- 接收 `DiskUsage` props
- 使用百分比条 + 文字显示（如 "12.3 GB / 100 GB free"）

## 4. 依赖变更

### `crates/core/Cargo.toml`
```toml
fs2 = "0.4"
```

### 工作区 `Cargo.toml`
```toml
[workspace.dependencies]
fs2 = "0.4"
```

## 5. fs2 使用细节

fs2 提供 `FileExt` trait，需要在 `File` 上调用：

```rust
use fs2::FileExt;

let file = std::fs::File::open(path)?;
let available = file.available_space()?;  // u64
let total = file.total_space()?;          // u64
let used = total - available;
```

对于目录路径：`std::fs::File::open(path)` 可以打开目录（在 Unix 和 Windows 上均可），然后调用 `available_space()` 和 `total_space()`。

路径不存在时：`File::open` 返回 `Err`，`get_disk_usage` 返回全零 `DiskUsage { 0, 0, 0 }`。

## 6. 边界条件

| 场景 | 处理 |
|------|------|
| cache_dir 不存在 | get_disk_usage 返回全零，check_disk_space 通过（0 >= 0） |
| dock root_path 不存在 | 同上 |
| GitHub API 限速 (429/403) | fetch_repo_size 返回 Err，降级为跳过 clone 检查 |
| 非 GitHub 仓库 | 跳过 clone 检查，仅做 apply 检查 |
| changes 为空 | calculate_changes_size 返回 0，check 通过 |
| required + threshold 溢出 | 使用 saturating_add |
| 多 dock 在同一磁盘 | 各自独立展示磁盘使用（不做磁盘级去重） |
| cache 和 dock 在不同磁盘 | 全局响应中 cache 单独展示 |

## 7. 测试策略

### 7.1 单元测试

**`disk_space.rs` 测试**：
- `test_check_disk_space_sufficient`：available > required + threshold → Ok
- `test_check_disk_space_insufficient`：available < required + threshold → Err(DiskSpace)
- `test_check_disk_space_boundary`：available == required + threshold → Ok
- `test_check_disk_space_zero_required`：required = 0 → Ok
- `test_calculate_changes_size`：tempdir 创建文件，验证计算
- `test_calculate_changes_size_empty`：空 changes → 0
- `test_get_disk_usage_real`：tempdir 测试真实磁盘查询

**`error.rs` 测试**：
- `test_disk_space_category`：SyncError::DiskSpace.category() == "disk_space"
- `test_disk_space_display`：Display 包含 required 和 available

### 7.2 API 集成测试

- `test_get_disk_usage_global`：GET /api/disk-usage 返回 DiskUsageResponse
- `test_get_disk_usage_single_dock`：GET /api/disk-usage?dock_id=<id>
- `test_get_disk_usage_dock_not_found`：返回 404

### 7.3 同步引擎集成测试

- `test_execute_sync_phases_disk_space_sufficient`：正常同步流程
- （可选）`test_execute_sync_phases_disk_space_insufficient`：mock 低空间场景

## 8. Spec Patch

### 8.1 `disk-space-guard/spec.md` — 新增场景

在 `### Requirement: 磁盘空间检查覆盖 clone 和 apply 阶段` 下新增：

```markdown
#### Scenario: 非 GitHub 仓库跳过 clone 阶段磁盘空间检查

- **WHEN** 同步引擎进入 clone 阶段，且仓库平台不是 GitHub（无法通过 API 获取仓库大小）
- **THEN** 系统跳过 clone 阶段的磁盘空间检查
- **AND** 仅在 apply 阶段执行磁盘空间检查
```

### 8.2 `sync-engine/spec.md` — 新增场景

在 `### Requirement: 同步前磁盘空间检查` 下新增：

```markdown
#### Scenario: 非 GitHub 仓库跳过 clone 阶段磁盘空间检查

- **WHEN** 同步引擎进入 clone 阶段，且仓库平台不是 GitHub
- **THEN** 系统跳过 clone 阶段磁盘空间检查
- **AND** 仅在 apply 阶段执行磁盘空间检查
```

## 9. 技术风险

| 风险 | 影响 | 缓解 |
|------|------|------|
| fs2 路径不存在 | get_disk_usage 返回全零 | cache_dir 和 dock root_path 在创建时已建目录 |
| GitHub API 限速 | 无法获取仓库大小 | 降级为跳过 clone 检查，仅做 apply 检查 |
| 检查与写入时间窗口 | 其他进程可能消耗空间 | 安全阈值（默认 1GB）覆盖 |
| fs2 crate 维护 | 依赖外部 crate | fs2 成熟稳定，被广泛使用 |
| 空间预估不精确 | GitHub size 为 KB 精度 | 安全阈值覆盖误差 |
