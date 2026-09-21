---
comet_change: sync-item-mgmt-experience
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-18-sync-item-mgmt-experience
status: final
---

# 同步项管理体验优化 — 深度技术设计

> **修订记录**: 本文档经三视角（前端/后端/SRE）交叉审视后修订，采纳全部严重问题与建议改进项。

## 1. 架构概览

### 1.1 数据流

```
用户打开 AddSyncItemModal
  → GET /api/repositories/:id/branches
  → PlatformRegistry.get(platform).fetch_branches(owner, repo, ...)
  → 返回 { branches, default_branch, truncated, error }
  → 前端渲染 Autocomplete (freeSolo) 下拉框

Source 同步完成
  → 从 fetch_repo_info 返回的 pushed_at/last_activity_at 提取提交日期 (零额外 API 调用)
  → API 数据不可用时: GitCommand::log_commit_date(cache_dir) 降级
  → 写入 sync_items.last_commit_date

Release 同步完成
  → sync_releases 返回 ReleaseSyncResult { sync_result, latest_release_date }
  → 从已有 releases API 响应的 published_at/released_at 提取 (零额外 API 调用)
  → 写入 sync_items.latest_release_date

dirty 同步项下次同步
  → decide_dirty_cleanup(dirty, mirror) — 不统一化，保留 KeepDirtyWarn
  → mirror=true: DeletePath; mirror=false: KeepDirtyWarn (保护用户手动添加的文件)
```

### 1.2 组件依赖

```
GitPlatform trait (mod.rs)
  ├─ fetch_repo_info (新增，替代独立 fetch_repo_size，返回 size + last_activity_at + default_branch)
  ├─ fetch_branches (新增，带默认实现)
  └─ fetch_releases (现有，Release 结构体新增 published_at: Option<DateTime<Utc>>)

GitCommand (git.rs)
  └─ log_commit_date (新增，使用 self.base_command)

task_manager.rs
  ├─ execute_sync_phases: 同步后从 fetch_repo_info 提取 commit_date
  └─ execute_release_phases: 同步后从 ReleaseSyncResult 提取 release_date

sync_item.rs (repository)
  ├─ update_status: 不变
  ├─ update_commit_date (新增，使用 update_many 模式)
  └─ update_release_date (新增，使用 update_many 模式)

sync.rs
  └─ prepare_source: 不变（cache reuse 逻辑不受影响）

releases.rs
  └─ sync_releases: 返回值改为 ReleaseSyncResult (包含原有 SyncResult 字段)
  └─ fetch_repo_size → 重构为 fetch_repo_info (返回 RepoInfo)
```

## 2. 后端设计

### 2.1 GitPlatform Trait 扩展

**文件**: `crates/core/src/platform/mod.rs`

新增返回类型:

```rust
/// 仓库综合信息 — 从单次 API 调用获取 size、活跃度日期、默认分支
pub struct RepoInfo {
    pub size: u64,
    pub last_activity_at: Option<String>,  // GitHub: pushed_at, GitLab: last_activity_at
    pub default_branch: Option<String>,
}

/// 分支列表信息
pub struct BranchInfo {
    pub branches: Vec<String>,
    pub default_branch: Option<String>,
    pub truncated: bool,  // 分支数 == per_page 上限时为 true
}
```

Trait 新增方法 (均提供安全默认实现):

```rust
/// 获取仓库综合信息 (size + 活跃度 + 默认分支)
/// GitHub: GET /repos/{owner}/{repo} — 一次调用获取全部字段
/// GitLab: GET /api/v4/projects/{id} — 一次调用获取全部字段
async fn fetch_repo_info(
    &self,
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    token: Option<&str>,
    quota_tracker: &QuotaTracker,
) -> Result<RepoInfo, SyncError> {
    // 默认实现: 返回错误，调用方降级处理
    Err(SyncError::Other(anyhow::anyhow!("fetch_repo_info not implemented")))
}

/// 获取分支列表
async fn fetch_branches(
    &self,
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    token: Option<&str>,
    quota_tracker: &QuotaTracker,
) -> Result<BranchInfo, SyncError> {
    // 默认实现: 返回错误，调用方降级到空列表
    Err(SyncError::Other(anyhow::anyhow!("fetch_branches not implemented")))
}
```

> **设计决策**: 不再新增 `fetch_latest_commit_date` 方法。提交日期从 `fetch_repo_info` 返回的 `pushed_at`/`last_activity_at` 提取，该 API 调用**已被 `fetch_repo_size` 使用**，零额外 API 消耗。

### 2.2 GitHub 实现

**文件**: `crates/core/src/platform/github.rs`

`fetch_repo_info` (替代 `fetch_repo_size` 中的逻辑):
- `GET /repos/{owner}/{repo}` — 单次调用返回 `size`、`pushed_at`、`default_branch`
- 扩展 `GitHubRepoInfo` 结构体:

```rust
#[derive(Deserialize)]
struct GitHubRepoInfo {
    size: u64,
    pushed_at: Option<String>,      // 新增: 最近推送时间 (任意分支)
    default_branch: Option<String>,  // 新增: 默认分支
}
```

- 返回 `RepoInfo { size: info.size * 1024, last_activity_at: info.pushed_at, default_branch: info.default_branch }`

> **注意**: `pushed_at` 是最近推送到**任意分支**的时间，非特定跟踪分支。作为"仓库活跃度"指标足够；精确的分支提交日期可通过 git log 降级获取。GitHub API 文档: https://docs.github.com/en/rest/repos/repos#get-a-repository

`fetch_branches`:
- `GET /repos/{owner}/{repo}/branches?per_page=100` — 返回分支列表
- `default_branch` 优先从 `fetch_repo_info` 结果获取（避免冗余 API 调用）
- 若需独立调用，使用 `GET /repos/{owner}/{repo}` 获取 `default_branch`
- `branches.len() == 100` 时 `truncated = true`
- API 失败时返回 `Err(SyncError::...)`，由调用方处理降级

`GitHubReleaseRaw` 新增字段:
```rust
#[derive(serde::Deserialize)]
struct GitHubReleaseRaw {
    tag_name: String,
    name: Option<String>,
    assets: Vec<GitHubAssetRaw>,
    published_at: Option<String>,  // 新增: GitHub API 已返回此字段
}
```

`Release` 结构体新增:
```rust
pub struct Release {
    pub tag_name: String,
    pub name: Option<String>,
    pub assets: Vec<ReleaseAsset>,
    pub published_at: Option<chrono::DateTime<chrono::Utc>>,  // 新增: 类型安全
}
```

`From<GitHubReleaseRaw> for Release` 实现更新:
```rust
impl From<GitHubReleaseRaw> for Release {
    fn from(r: GitHubReleaseRaw) -> Self {
        let published_at = r.published_at
            .as_deref()
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.with_timezone(&chrono::Utc));
        Release {
            tag_name: r.tag_name,
            name: r.name,
            assets: r.assets.into_iter().map(|a| a.into()).collect(),
            published_at,
        }
    }
}
```

> **日期类型**: `Release.published_at` 使用 `Option<DateTime<Utc>>` 而非 `Option<String>`，与现有 `SyncItem.last_synced_at` 保持一致。解析失败时设为 `None`，不阻断流程。

### 2.3 GitLab 实现

**文件**: `crates/core/src/platform/gitlab.rs`

`fetch_repo_info`:
- `GET /api/v4/projects/{id}` — 返回 `size`、`last_activity_at`、`default_branch`
- GitLab 项目 ID: `owner%2Frepo` (URL 编码)
- 返回 `RepoInfo { size, last_activity_at: info.last_activity_at, default_branch: info.default_branch }`

`fetch_branches`:
- `GET /api/v4/projects/{id}/repository/branches?per_page=100` — 返回分支列表
- `default_branch` 从 `fetch_repo_info` 结果获取
- `truncated` 逻辑同 GitHub

GitLab Release 解析:
```rust
#[derive(serde::Deserialize)]
struct GitLabReleaseRaw {
    tag_name: String,
    name: Option<String>,
    assets: GitLabAssetsRaw,
    released_at: Option<String>,  // 新增: GitLab 用 released_at (非 published_at)
}
```

`From<GitLabReleaseRaw> for Release` 实现更新:
```rust
impl From<GitLabReleaseRaw> for Release {
    fn from(r: GitLabReleaseRaw) -> Self {
        let published_at = r.released_at
            .as_deref()
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.with_timezone(&chrono::Utc));
        Release {
            tag_name: r.tag_name,
            name: r.name,
            assets: r.assets.links.into_iter().map(|l| l.into()).collect(),
            published_at,  // 统一映射到 published_at 字段
        }
    }
}
```

> **平台差异**: GitHub 返回 `published_at`，GitLab 返回 `released_at`。在 `From` 实现中统一映射到 `Release.published_at`。

### 2.4 DB 迁移

**新增文件**: `crates/core/src/db/migration/m20260918_sync_item_dates.rs`

```rust
use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum SyncItems {
    Table,
    LastCommitDate,
    LatestReleaseDate,
}

pub struct M20260918SyncItemDates;

impl MigrationName for M20260918SyncItemDates {
    fn name(&self) -> &str {
        "m20260918_sync_item_dates"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260918SyncItemDates {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(SyncItems::LastCommitDate)
                            .text()
                            .null(),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(SyncItems::LatestReleaseDate)
                            .text()
                            .null(),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .drop_column(SyncItems::LastCommitDate)
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .drop_column(SyncItems::LatestReleaseDate)
                    .to_owned(),
            )
            .await
    }
}
```

注册到 `crates/core/src/db/migration/mod.rs` 的 `Migrator::migrations()` vec 末尾（第 13 个迁移）。

> **SQLite DDL 风险**: SQLite 的 `ALTER TABLE ADD COLUMN` 不支持事务性 DDL。如果第一列添加成功但第二列失败，数据库将处于半迁移状态。缓解措施: (1) 两个 `add_column_if_not_exists` 使用 `IF NOT EXISTS`，重复执行安全; (2) 迁移失败时需手动执行 `down` 方法或删除数据库重新初始化; (3) 启动时 `Migrator::up` 会检测并继续未完成的迁移。

> **旧数据回填策略**: 迁移后已有 sync_items 的 `last_commit_date`/`latest_release_date` 为 `NULL`。**不执行批量回填**（回填需访问文件系统/API，复杂度过高）。NULL 值在下次同步时自动填充。前端对 NULL 值显示 "—" 而非空白。

### 2.5 Entity 与 Model 更新

**文件**: `crates/core/src/db/entity/sync_item.rs` (Entity 层 — SQLite 兼容)

```rust
pub last_commit_date: Option<String>,       // ISO 8601 字符串
pub latest_release_date: Option<String>,    // ISO 8601 字符串
```

**文件**: `crates/core/src/models.rs` (Model 层 — 类型安全)

```rust
pub struct SyncItem {
    // ...现有字段
    pub last_commit_date: Option<chrono::DateTime<chrono::Utc>>,    // 新增
    pub latest_release_date: Option<chrono::DateTime<chrono::Utc>>,  // 新增
}
```

**文件**: `crates/core/src/db/repository/sync_item.rs` (转换逻辑)

`entity_to_sync_item` 中新增日期解析（参考现有 `last_synced_at` 解析方式，line 138-149）:
```rust
let last_commit_date = model.last_commit_date
    .as_deref()
    .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
    .map(|dt| dt.with_timezone(&chrono::Utc));
let latest_release_date = model.latest_release_date
    .as_deref()
    .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
    .map(|dt| dt.with_timezone(&chrono::Utc));
```

> **类型策略**: Entity 层用 `Option<String>`（SeaORM SQLite 不原生支持 DateTime），Model 层用 `Option<DateTime<Utc>>`，在 `entity_to_sync_item` 中做转换。与现有 `last_synced_at` 完全一致。前端 API 序列化时 `DateTime` 自动序列化为 ISO 8601 字符串。

`NewSyncItem` 不需要新增（创建时这两个字段默认为 null，由同步后填充）。

### 2.6 REST 端点

**文件**: `crates/server/src/routes/repositories.rs`

新增端点:
```
GET /api/repositories/:id/branches
```

处理逻辑:
1. 从 DB 获取 `GitRepository`（包含 platform, owner, repo, proxy）
2. 从 `PlatformRegistry` 获取对应 platform
3. 从 `PlatformTokenRepository` 获取 token
4. 调用 `platform.fetch_branches(owner, repo, proxy, token, &quota_tracker)`
5. 成功: 返回 `200 { branches: [...], default_branch: "...", truncated: false, error: false }`
6. 失败: 返回 `200 { branches: [], default_branch: null, truncated: false, error: true }`（不报错，不阻塞；增加 `error` 字段让前端可区分"无分支"和"API 失败"）

> **API 错误降级修正**: 原设计返回 200+空数组但前端 `branchError` 永不触发。现增加 `error: true` 字段，前端据此设置 `branchError` 状态并显示提示。

### 2.7 提交日期获取：API 优先 + git log 降级

**策略**: 提交日期从 `fetch_repo_info` 返回的 `pushed_at`/`last_activity_at` 提取，该 API 调用**已被 `fetch_repo_size` 使用**，**零额外 API 消耗**。仅在 API 数据不可用时降级到 git log。

**文件**: `crates/core/src/releases.rs`

重构 `fetch_repo_size` → `fetch_repo_info`:
```rust
pub async fn fetch_repo_info(
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    quota_tracker: &QuotaTracker,
) -> Result<RepoInfo, SyncError> {
    // ... 现有 HTTP 请求逻辑 (GET /repos/{owner}/{repo})
    // 扩展 GitHubRepoInfo 解析 pushed_at + default_branch
    // 返回 RepoInfo { size, last_activity_at, default_branch }
}
```

> **注意**: `fetch_repo_info` 当前仅实现了 GitHub 版本（硬编码 `api.github.com`）。GitLab 需新增实现（`GET /api/v4/projects/{id}`）。考虑将 `fetch_repo_info` 提升为 `GitPlatform` trait 方法，各平台分别实现。

**文件**: `crates/core/src/git.rs`

新增方法 (使用 `self.base_command`):
```rust
pub fn log_commit_date(&self, repo_path: &Path) -> Result<String, SyncError> {
    let mut cmd = self.base_command(Some(repo_path));
    cmd.args(["log", "-1", "--format=%cI"]);
    let output = cmd.output()
        .map_err(|e| SyncError::Other(anyhow::anyhow!("git log failed: {}", e)))?;
    if !output.status.success() {
        return Err(SyncError::Other(anyhow::anyhow!(
            "git log exit code: {}",
            output.status.code().unwrap_or(-1)
        )));
    }
    String::from_utf8(output.stdout)
        .map(|s| s.trim().to_string())
        .map_err(|e| SyncError::Other(anyhow::anyhow!("invalid utf8: {}", e)))
}
```

> **安全修正**: 使用 `self.base_command(Some(repo_path))` 而非 `Command::new("git")`，确保使用用户配置的 `git_path` 和 `GIT_TERMINAL_PROMPT=0` 安全设置。

**文件**: `crates/core/src/task_manager.rs` (line 798-819 区域)

Source 同步完成后日期记录流程:
```rust
// fetch_repo_info 已在 execute_sync_phases 中调用（替代 fetch_repo_size）
// 从返回的 RepoInfo 提取 last_activity_at 作为 commit_date
let commit_date = repo_info.last_activity_at.clone().or_else(|| {
    // API 未返回日期时降级到 git log
    let git = GitCommand::new(None);
    match git.log_commit_date(&source_dir) {
        Ok(date) => Some(date),
        Err(e) => {
            tracing::warn!(error = %e, item_id = %item_id, "git log commit date failed");
            None
        }
    }
});

item_db.update_status(item_id, "success", Some(&commit), Some(size as i64)).await?;
if let Some(date) = &commit_date {
    item_db.update_commit_date(item_id, date).await?;
}
```

> **git log 失败处理修正**: 不再使用 `.ok()` 静默忽略错误。改为匹配 `Err` 并记录 warn 日志，包含 `item_id` 和失败原因，便于排查。

> **QuotaTracker 前置检查**: `fetch_repo_info` 内部在发起 HTTP 请求前应检查 `quota_tracker.is_quota_low()`。当 `remaining` 为 `None`（首次启动/未初始化）时，`is_quota_low` 返回 `false`（不限制），这是合理的行为——首次调用会通过响应头初始化配额状态。

### 2.8 Release 日期记录

**文件**: `crates/core/src/releases.rs`

`sync_releases` 返回值变更:
```rust
pub struct ReleaseSyncResult {
    pub sync_result: SyncResult,  // 原有字段: files_added, files_modified, files_deleted, checksum_mismatches
    pub latest_release_date: Option<chrono::DateTime<chrono::Utc>>,  // 新增
}

pub async fn sync_releases(...) -> Result<ReleaseSyncResult, SyncError> {
    // ... 现有同步逻辑
    let sync_result = SyncResult { /* 原有字段 */ };
    let latest_release_date = releases
        .iter()
        .filter(|r| r.published_at.is_some())
        .max_by_key(|r| r.published_at.unwrap())
        .and_then(|r| r.published_at);
    Ok(ReleaseSyncResult {
        sync_result,
        latest_release_date,
    })
}
```

> **返回值修正**: `ReleaseSyncResult` 必须包含原有 `SyncResult` 的所有字段（`files_added`/`files_modified`/`files_deleted`/`checksum_mismatches`），否则 task 完成事件中这些数据将丢失。

**需同步更新的位置**:

1. `From<GitHubReleaseRaw> for Release` — 新增 `published_at` 字段映射（见 §2.2）
2. `From<GitLabReleaseRaw> for Release` — 新增 `published_at` 字段映射（见 §2.3）
3. `filter_releases` (releases.rs:237-241) — `GitHubRelease` 解构需更新:
   ```rust
   // 修改前: let GitHubRelease { tag_name, name, assets } = release;
   // 修改后: let GitHubRelease { tag_name, name, assets, published_at } = release;
   ```
4. `execute_release_phases` (task_manager.rs:1581-1605) — 适配新返回值:
   ```rust
   let result = crate::releases::sync_releases(...).await?;
   let release_date = result.latest_release_date;
   // 使用 result.sync_result.files_added 等原有字段更新 task 状态
   item_db.update_status(item_id, "success", None, None).await?;
   if let Some(date) = &release_date {
       let date_str = date.to_rfc3339();
       item_db.update_release_date(item_id, &date_str).await?;
   }
   ```

### 2.9 独立更新方法

**文件**: `crates/core/src/db/repository/sync_item.rs`

新增两个独立方法 (使用 `update_many` 模式，避免 read-then-write 开销):
```rust
async fn update_commit_date(&self, id: &str, date: &str) -> Result<(), DbErr> {
    Entity::update_many()
        .col_expr(SyncItems::LastCommitDate, Expr::value(date))
        .filter(SyncItems::Id.eq(id))
        .exec(self.db)
        .await?;
    Ok(())
}

async fn update_release_date(&self, id: &str, date: &str) -> Result<(), DbErr> {
    Entity::update_many()
        .col_expr(SyncItems::LatestReleaseDate, Expr::value(date))
        .filter(SyncItems::Id.eq(id))
        .exec(self.db)
        .await?;
    Ok(())
}
```

> **非原子性取舍**: `update_status` + `update_commit_date` 是两次独立 UPDATE，无事务包裹。如果 `update_commit_date` 失败，`last_status` 已更新为 "success" 但 `last_commit_date` 为 `NULL`。这与现有 `update_status` 失败时的处理方式一致（warn + 继续），功能上可接受（前端显示空日期）。并发安全由 `InMemoryTaskManager` 的 `running` HashMap 保证（同一 item 不会有并发 task）。

> **实现模式**: 使用 `update_many().col_expr()` 模式（参考现有 `mark_dirty` 实现，sync_item.rs:482-490），避免 `find()` + `into_active_model()` + `update()` 的额外查询开销。

### 2.10 Dirty 清理 — 不统一化

**文件**: `crates/core/src/task_manager.rs`

**决策**: 不修改 `decide_dirty_cleanup`，保留现有逻辑:

```rust
// 保持不变 (line 1637-1646)
fn decide_dirty_cleanup(dirty: bool, mirror: bool) -> DirtyCleanupAction {
    if !dirty { return DirtyCleanupAction::Skip; }
    if mirror { DirtyCleanupAction::DeletePath }
    else { DirtyCleanupAction::KeepDirtyWarn }
}
```

**理由**: 非 mirror 模式下，目标目录可能包含用户手动添加的文件。`KeepDirtyWarn` 保留 dirty 标记并记录警告，让用户手动处理，避免数据丢失。mirror 模式下目标目录是源仓库的精确镜像，删除后重新同步是安全的。

`KeepDirtyWarn` 变体和 `DirtyCleanupAction` enum 保持不变，不标记 `#[deprecated]`。

## 3. 前端设计

### 3.1 domain.ts 接口扩展

**文件**: `frontend/src/domain.ts`

```typescript
export interface SyncItem {
  // ...现有字段
  last_commit_date?: string | null;
  latest_release_date?: string | null;
}

export interface BranchInfo {
  branches: string[];
  default_branch: string | null;
  truncated: boolean;
  error: boolean;
}
```

### 3.2 api.ts 新增

**文件**: `frontend/src/api.ts`

```typescript
listBranches: (repoId: string) =>
  req<BranchInfo>(`/repositories/${repoId}/branches`),
```

### 3.3 AddSyncItemModal — 分支下拉选择

**文件**: `frontend/src/components/AddSyncItemModal.tsx`

状态:
```typescript
const [branches, setBranches] = useState<string[]>([]);
const [defaultBranch, setDefaultBranch] = useState<string | null>(null);
const [truncated, setTruncated] = useState(false);
const [branchLoading, setBranchLoading] = useState(false);
const [branchError, setBranchError] = useState(false);
```

useEffect (Modal 打开时，带请求取消):
```typescript
useEffect(() => {
  if (!open || !repoId) return;
  let cancelled = false;
  setBranchLoading(true);
  setBranchError(false);
  api.listBranches(repoId)
    .then(result => {
      if (cancelled) return;
      setBranches(result.branches);
      setDefaultBranch(result.default_branch);
      setTruncated(result.truncated);
      setBranchError(result.error);
      if (result.default_branch && !editItem?.branch) {
        setBranch(result.default_branch);
      } else if (result.branches.length > 0 && !editItem?.branch) {
        setBranch(result.branches[0]);
      }
    })
    .catch(() => { if (!cancelled) setBranchError(true); })
    .finally(() => { if (!cancelled) setBranchLoading(false); });
  return () => { cancelled = true; };
}, [open, repoId]);
```

渲染 (始终使用 Autocomplete freeSolo):
- `branchLoading`: `CircularProgress` (size=20) 作为 `endAdornment`
- `branchError`: Autocomplete options 为空 + `FormHelperText` 提示 "无法获取分支列表，请手动输入"
- `truncated`: `FormHelperText` 提示 "分支列表可能不完整，请手动输入"
- 正常: `Autocomplete freeSolo autoSelect`，options = branches
- `aria-label={t('branch')}`

```tsx
<Autocomplete
  freeSolo
  autoSelect
  aria-label={t('branch')}
  options={branches}
  value={branch}
  onChange={(_, v) => setBranch(v || '')}
  loading={branchLoading}
  renderInput={(params) => (
    <TextField
      {...params}
      label={t('branch')}
      helperText={
        branchError ? t('branchListUnavailable') :
        truncated ? t('branchListTruncated') : undefined
      }
    />
  )}
/>
```

> **改进**: (1) 始终使用 `Autocomplete freeSolo`，加载失败时 options 为空，用户可手动输入; (2) `cancelled` flag 防止快速切换仓库时旧请求覆盖新 state; (3) `FormHelperText` 区分"加载失败"和"列表不完整"; (4) `aria-label` 确保可访问性。

### 3.4 SyncItemListView — 折叠式工具栏

**文件**: `frontend/src/components/SyncItemListView.tsx`

状态:
```typescript
const [showFilters, setShowFilters] = useState(false);
const showSearchAlways = syncItems.length > 10;
```

渲染逻辑:
- 始终展示: 排序按钮 (Size/Name + Asc/Desc)
- `showSearchAlways`: 折叠状态也展示搜索框
- `showFilters`: 展开 Collapse 组件，包含搜索框(如未在折叠状态展示)、状态筛选、类型筛选、大小区间
- 切换按钮: `Button variant="text" size="small"`，文案根据状态切换
  - `aria-expanded={showFilters}` `aria-controls="filter-panel"`
- 工具栏 padding: `px: 4, pb: 2` (与 RepositoryView 统一)
- 列表项 padding: `px: 4` (与工具栏对齐)

```tsx
<Button
  aria-expanded={showFilters}
  aria-controls="filter-panel"
  onClick={() => setShowFilters(!showFilters)}
>
  {showFilters ? t('hideFilters') : t('showFilters')}
</Button>
<Collapse id="filter-panel" in={showFilters}>
  {/* 筛选器 */}
</Collapse>
```

> **改进**: (1) `aria-expanded`/`aria-controls` 确保键盘导航可访问性; (2) 工具栏与列表项 padding 统一为 `px: 4`，避免视觉错位。

### 3.5 ConfigContext — 抽屉激活修复

**文件**: `frontend/src/context/ConfigContext.tsx`

移除 `refreshRepositories` 中的:
```typescript
// 删除这两行 (line 67-69)
setSelectedRepo(repos[0].id);
refreshSyncItems(repos[0].id);
```

`refreshRepositories` 仅加载仓库列表。抽屉通过 `RepoRow.onOpenDrawer` → `setSelectedRepo(id)` 打开。

> **注意**: 移除后首次加载时 `selectedRepo` 为 null，RepositoryView 需展示空状态提示（如 "请选择一个仓库"）。RepoRow 需增加 hover 态和 `cursor: pointer` 让用户知道可点击。

### 3.6 RepositoryView — 固定宽度抽屉 + Padding

**文件**: `frontend/src/components/RepositoryView.tsx`

抽屉宽度 (放弃 50vw，改用固定宽度 + 响应式断点):
```typescript
<Drawer
  PaperProps={{
    sx: {
      width: { xs: '100%', sm: 560, md: 600, lg: 640 },
    }
  }}
>
```

> **宽度修正**: 50vw 在 768px 屏幕下仅 384px，抽屉内表格（Task History 3列）和表单会溢出。固定 560px（与当前代码一致）在大多数屏幕下表现良好，`md`/`lg` 断点适度加宽。`xs: '100%'` 保留全屏 fallback。

Padding 优化 (所有 p:3 → p:4, px:3 → px:4):
- 抽屉头部: `p: 4` (16px)
- Tab 栏: `px: 4` (16px)
- 内容区: `p: 4` (16px)
- 列表项: `px: 4` (16px)
- 工具栏: `px: 4, pb: 2` (16px/8px)
- SyncItemListView 工具栏: `px: 4` (16px) — 同步修改
- SyncItemListView 列表项: `px: 4` (16px) — 同步修改

### 3.7 relativeTime.ts 工具函数

**新增文件**: `frontend/src/utils/relativeTime.ts`

```typescript
import type { TFunction } from '../i18n';

export function formatRelativeTime(
  date: string | null,
  t: TFunction,
): string {
  if (!date) return '';
  const now = Date.now();
  const then = new Date(date).getTime();
  if (isNaN(then)) return '';
  const diffMs = now - then;
  if (diffMs < 0) return t('justNow');

  const minutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(diffMs / 3600000);
  const days = Math.floor(diffMs / 86400000);
  const weeks = Math.floor(days / 7);

  if (minutes < 60)
    return t('minutesAgo', { n: minutes });
  if (hours < 24)
    return t('hoursAgo', { n: hours });
  if (days < 7)
    return t('daysAgo', { n: days });
  if (weeks < 4)
    return t('weeksAgo', { n: weeks });
  // 超过 4 周: 使用本地化日期 (避免 toISOString 时区偏差)
  return new Date(date).toLocaleDateString();
}
```

> **改进**: (1) 使用 `t()` 函数替代硬编码 `lang` 参数，与现有 i18n 系统一致; (2) 超过 4 周使用 `toLocaleDateString()` 而非 `toISOString().split('T')[0]`，避免 UTC 时区偏差。

### 3.8 SyncItemRow — 相对时间展示

**文件**: `frontend/src/components/SyncItemRow.tsx`

在同步项行底部展示活跃度时间:
- Source 类型: `formatRelativeTime(item.last_commit_date, t)` → "2h ago"
- Release 类型: `formatRelativeTime(item.latest_release_date, t)` → "3d ago"
- 样式: `typography.caption` + `palette.text.secondary`
- 分隔符 `·`: `palette.text.disabled`
- 日期为 null 时显示 "—"
- 用 MUI `Tooltip` 包裹相对时间，hover 展示完整 `toLocaleString()` 时间

```tsx
<Tooltip title={date ? new Date(date).toLocaleString() : ''}>
  <Typography variant="caption" color="text.secondary">
    {formatRelativeTime(date, t) || '—'}
  </Typography>
</Tooltip>
```

### 3.9 i18n 扩展

**文件**: `frontend/src/i18n.ts`

新增 key:
```typescript
justNow:          { en: 'just now',         zh: '刚刚' }
minutesAgo:       { en: '{n} minutes ago',  zh: '{n}分钟前' }
hoursAgo:         { en: '{n} hours ago',    zh: '{n}小时前' }
daysAgo:          { en: '{n} days ago',     zh: '{n}天前' }
weeksAgo:         { en: '{n} weeks ago',    zh: '{n}周前' }
branch:           { en: 'Branch',           zh: '分支' }
branchListUnavailable: { en: 'Unable to fetch branch list, please type manually', zh: '无法获取分支列表，请手动输入' }
branchListTruncated:   { en: 'Branch list may be incomplete, please type manually', zh: '分支列表可能不完整，请手动输入' }
hideFilters:      { en: 'Hide filters',     zh: '收起筛选' }
showFilters:      { en: 'Show filters',     zh: '展开筛选' }
```

## 4. 测试策略

### 4.1 后端单元测试

| 测试 | 文件 | 场景 |
|------|------|------|
| `decide_dirty_cleanup` | `task_manager.rs` | `dirty=true, mirror=false` → `KeepDirtyWarn` (不统一化) |
| `decide_dirty_cleanup` | 同上 | `dirty=true, mirror=true` → `DeletePath` |
| `decide_dirty_cleanup` | 同上 | `dirty=false, mirror=any` → `Skip` |
| `GitCommand::log_commit_date` | `git.rs` | mock git repo，验证 ISO 8601 输出；验证使用 `base_command` |
| `GitCommand::log_commit_date` | 同上 | git log 失败场景 (空输出/非零退出码) |
| `formatRelativeTime` | `relativeTime.ts` | 边界值: 59min/1h/23h/1d/6d/1w/3w/4w+1d |
| `From<GitHubReleaseRaw>` | `github.rs` | `published_at` 解析成功/失败/缺失 |
| `From<GitLabReleaseRaw>` | `gitlab.rs` | `released_at` 解析成功/失败/缺失 |

### 4.2 后端集成测试

| 测试 | 方式 |
|------|------|
| 分支查询端点 | mock platform API，验证返回格式含 `truncated`/`error` 字段 |
| 分支查询失败降级 | mock API 失败，验证返回 `error: true` |
| 提交日期 API 提取 | mock `fetch_repo_info` 返回 `pushed_at`，验证写入 `last_commit_date` |
| 提交日期 git log 降级 | mock API 未返回日期，验证使用 git log |
| Release 日期记录 | mock `sync_releases`，验证 `latest_release_date` 写入 |
| `ReleaseSyncResult` 字段保留 | 验证 `sync_result.files_added` 等字段未丢失 |
| DB 迁移 | `Migrator::up`，验证新列存在；重复执行安全 |

### 4.3 前端测试

| 测试 | 方式 |
|------|------|
| AddSyncItemModal 分支下拉 | mock API 成功/失败，验证 Autocomplete/回退 |
| 分支下拉请求取消 | 快速切换 repoId，验证旧请求不覆盖新 state |
| SyncItemListView 折叠工具栏 | ≤10 项默认折叠，>10 展示搜索，点击展开/折叠 |
| relativeTime 工具函数 | 各时间段输出格式；i18n 中英文 |
| 抽屉宽度 | 视觉验证: 宽屏 560-640px，窄屏 100% |

### 4.4 编译验证

```bash
cargo build --release -p repoharbor-server
cargo clippy -- -D warnings
cargo test
cd frontend && npm test
cd frontend && npm run build
```

## 5. Spec Patch

### 5.1 tasks.md 修正

tasks.md Task 8.1 和 8.2 的 padding 方向与 design.md 矛盾，需回写修正:
- Task 8.1: `p: 2.5` → `p: 4`（增加 padding，非减少）
- Task 8.2: `px: 2.5` → `px: 4`（同上），`pb: 1.5` → `pb: 2`
- Task 8.3: 响应式抽屉宽度从 `50vw` 改为固定 `560` + 断点 `md: 600, lg: 640`

### 5.2 delta spec 无需修改

Open 阶段的 4 个 delta spec 的验收场景已覆盖所有需求，无需 Spec Patch 回写。

## 6. 平台差异对照表

| 维度 | GitHub | GitLab |
|------|--------|--------|
| 仓库信息 API | `GET /repos/{owner}/{repo}` | `GET /api/v4/projects/{owner%2Frepo}` |
| 仓库活跃度字段 | `pushed_at` (最近推送到任意分支) | `last_activity_at` (最近活动) |
| 默认分支字段 | `default_branch` | `default_branch` |
| 分支列表 API | `GET /repos/{owner}/{repo}/branches?per_page=100` | `GET /api/v4/projects/{id}/repository/branches?per_page=100` |
| Release 日期字段 | `published_at` | `released_at` |
| Release 列表 API | `GET /repos/{owner}/{repo}/releases?per_page=100` | `GET /api/v4/projects/{id}/releases?per_page=100` |
| Rate limit headers | `x-ratelimit-remaining` (小写 x-) | `ratelimit-remaining` (无 x- 前缀) |
| 项目 ID 格式 | `owner/repo` | `owner%2Frepo` (URL 编码) |
| 认证方式 | `Authorization: Bearer {token}` | `PRIVATE-TOKEN: {token}` |

> **实现要求**: 各平台的 `From<...Raw> for Release` 实现中，将平台特定的日期字段（`published_at`/`released_at`）统一映射到 `Release.published_at`。`fetch_repo_info` 实现中，将平台特定的活跃度字段（`pushed_at`/`last_activity_at`）统一映射到 `RepoInfo.last_activity_at`。

## 7. 边界条件与风险

| 风险 | 缓解 |
|------|------|
| GitHub API rate limit | `QuotaTracker` 检查配额；`fetch_repo_info` 前置检查 `is_quota_low()`；失败时降级 git log |
| git log 在 cache reuse 场景下日期过期 | cache reuse 时 HEAD 不变，日期反映上次 clone 状态，可接受 |
| `sync_releases` 返回值变更 | `ReleaseSyncResult` 包含原有 `SyncResult` 字段，调用方适配 |
| 抽屉极窄窗口 | `xs: '100%'` 全屏 fallback；固定 560px 在 1024px+ 屏幕表现良好 |
| 迁移在已有数据时耗时 | SQLite `ALTER TABLE ADD COLUMN` 是 O(1) |
| 分支列表超过 100 个 | `truncated: true` 标记，前端提示"列表可能不完整"；`freeSolo` 允许手动输入 |
| 迁移失败半迁移状态 | `add_column_if_not_exists` 幂等；失败时手动执行 `down` 或重建数据库 |
| 旧数据 NULL 值 | 下次同步自动填充；前端显示 "—" |
| 非 mirror 模式 dirty 清理 | 保留 `KeepDirtyWarn`，不删除用户文件 |
| `pushed_at` 非跟踪分支精确日期 | 作为活跃度指标足够；需要精确日期时降级 git log |
| 平台 API 差异 | `From` 实现统一映射；`fetch_repo_info` 各平台独立实现 |
| 前端请求竞态 | `cancelled` flag 防止旧请求覆盖新 state |
| 日期解析失败 | `parse_from_rfc3339` 失败时设为 `None`，不阻断流程 |
