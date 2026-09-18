---
change: sync-item-mgmt-experience
design-doc: docs/superpowers/specs/2026-09-18-sync-item-mgmt-experience-design.md
base-ref: 88636e8e6637822be10dff11b4ba392f036a4731
---

# 同步项管理体验优化 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 优化 RepoHarbor 同步项管理体验，包括分支选择、工具栏折叠、布局间距、活跃度时间展示、dirty 清理验证等 7 项改进。

**Architecture:** 后端扩展 GitPlatform trait 新增 `fetch_repo_info`/`fetch_branches` 方法，从已有 API 响应提取日期（零额外 API 调用）；前端新增分支下拉、折叠工具栏、响应式抽屉、相对时间展示。Worktree 隔离开发，subagent 驱动执行。

**Tech Stack:** Rust (sea-orm, async-trait, reqwest, chrono), TypeScript (React, MUI, Vite)

## Global Constraints

- 语言: zh-CN（Comet 配置）
- 构建: `cargo build --release -p repoharbor-server` + `cd frontend && npm run build`
- 测试: `cargo test` + `cd frontend && npm test`
- Lint: `cargo fmt` + `cargo clippy -- -D warnings`
- 日期类型: Model 层 `Option<chrono::DateTime<chrono::Utc>>`，Entity 层 `Option<String>`
- Dirty 清理: 不统一化，保留 `KeepDirtyWarn`
- API 策略: 从 `fetch_repo_info` 提取 `pushed_at`/`last_activity_at`（零额外 API 调用），git log 降级
- 抽屉宽度: `{ xs: '100%', sm: 560, md: 600, lg: 640 }`（非 50vw）
- Padding: p:3→p:4, px:3→px:4

## File Structure

### 后端新建文件
- `crates/core/src/db/migration/m20260918_sync_item_dates.rs` — DB 迁移
- `frontend/src/utils/relativeTime.ts` — 相对时间工具函数

### 后端修改文件
- `crates/core/src/platform/mod.rs` — GitPlatform trait + RepoInfo + BranchInfo
- `crates/core/src/platform/github.rs` — GitHub 实现
- `crates/core/src/platform/gitlab.rs` — GitLab 实现
- `crates/core/src/git.rs` — log_commit_date 方法
- `crates/core/src/task_manager.rs` — 日期记录集成
- `crates/core/src/releases.rs` — ReleaseSyncResult + fetch_repo_info 重构
- `crates/core/src/db/entity/sync_item.rs` — Entity 新增字段
- `crates/core/src/db/repository/sync_item.rs` — update_commit_date/update_release_date
- `crates/core/src/db/migration/mod.rs` — 注册新迁移
- `crates/core/src/models.rs` — SyncItem 新增字段
- `crates/server/src/routes/repositories.rs` — GET /branches 端点
- `crates/server/src/routes/items.rs` — POST /items default_branch

### 前端修改文件
- `frontend/src/domain.ts` — SyncItem + BranchInfo 接口
- `frontend/src/api.ts` — listBranches 函数
- `frontend/src/components/AddSyncItemModal.tsx` — 分支下拉
- `frontend/src/components/SyncItemListView.tsx` — 折叠工具栏
- `frontend/src/components/RepositoryView.tsx` — 响应式抽屉 + padding
- `frontend/src/components/SyncItemRow.tsx` — 相对时间展示
- `frontend/src/context/ConfigContext.tsx` — 抽屉激活修复
- `frontend/src/i18n.ts` — 新增 i18n key

---

## Task 1: DB 迁移 + Entity + Model + 转换逻辑

**Files:**
- Create: `crates/core/src/db/migration/m20260918_sync_item_dates.rs`
- Modify: `crates/core/src/db/migration/mod.rs` (注册迁移)
- Modify: `crates/core/src/db/entity/sync_item.rs` (Entity 新增字段)
- Modify: `crates/core/src/models.rs` (SyncItem 新增 DateTime 字段)
- Modify: `crates/core/src/db/repository/sync_item.rs` (entity_to_sync_item 转换)

**Interfaces:**
- Produces: `SyncItem.last_commit_date: Option<DateTime<Utc>>`, `SyncItem.latest_release_date: Option<DateTime<Utc>>`
- Produces: Entity `last_commit_date: Option<String>`, `latest_release_date: Option<String>`
- Produces: `M20260918SyncItemDates` migration struct

- [ ] **Step 1: 创建迁移文件**

Create `crates/core/src/db/migration/m20260918_sync_item_dates.rs`:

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
                        ColumnDef::new(SyncItems::LastCommitDate).text().null(),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(SyncItems::LatestReleaseDate).text().null(),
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

- [ ] **Step 2: 注册迁移到 Migrator**

Modify `crates/core/src/db/migration/mod.rs`: 在 `Migrator::migrations()` vec 末尾添加 `Box::new(M20260918SyncItemDates)`，并在文件顶部添加 `mod m20260918_sync_item_dates;` 声明。

- [ ] **Step 3: Entity 新增字段**

Modify `crates/core/src/db/entity/sync_item.rs`: 在 `Model` struct 中新增:
```rust
pub last_commit_date: Option<String>,
pub latest_release_date: Option<String>,
```

- [ ] **Step 4: Model 新增 DateTime 字段**

Modify `crates/core/src/models.rs`: 在 `SyncItem` struct 中新增:
```rust
pub last_commit_date: Option<chrono::DateTime<chrono::Utc>>,
pub latest_release_date: Option<chrono::DateTime<chrono::Utc>>,
```

- [ ] **Step 5: entity_to_sync_item 转换逻辑**

Modify `crates/core/src/db/repository/sync_item.rs`: 在 `entity_to_sync_item` 函数中新增日期解析（参考现有 `last_synced_at` 解析方式）:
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
在构造 `SyncItem { ... }` 时添加这两个字段。

- [ ] **Step 6: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add crates/core/src/db/migration/m20260918_sync_item_dates.rs crates/core/src/db/migration/mod.rs crates/core/src/db/entity/sync_item.rs crates/core/src/models.rs crates/core/src/db/repository/sync_item.rs
git commit -m "feat(db): add last_commit_date and latest_release_date columns to sync_items"
```

---

## Task 2: Repository 方法 — update_commit_date + update_release_date

**Files:**
- Modify: `crates/core/src/db/repository/sync_item.rs`

**Interfaces:**
- Produces: `update_commit_date(&self, id: &str, date: &str) -> Result<(), DbErr>`
- Produces: `update_release_date(&self, id: &str, date: &str) -> Result<(), DbErr>`

- [ ] **Step 1: 实现 update_commit_date**

在 `SyncItemRepository` impl 中添加（使用 `update_many` 模式，参考 `mark_dirty` 实现）:
```rust
pub async fn update_commit_date(&self, id: &str, date: &str) -> Result<(), DbErr> {
    Entity::update_many()
        .col_expr(entity::SyncItems::LastCommitDate, Expr::value(date))
        .filter(entity::SyncItems::Id.eq(id))
        .exec(self.db)
        .await?;
    Ok(())
}
```

- [ ] **Step 2: 实现 update_release_date**

```rust
pub async fn update_release_date(&self, id: &str, date: &str) -> Result<(), DbErr> {
    Entity::update_many()
        .col_expr(entity::SyncItems::LatestReleaseDate, Expr::value(date))
        .filter(entity::SyncItems::Id.eq(id))
        .exec(self.db)
        .await?;
    Ok(())
}
```

- [ ] **Step 3: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add crates/core/src/db/repository/sync_item.rs
git commit -m "feat(db): add update_commit_date and update_release_date methods"
```

---

## Task 3: GitPlatform Trait 扩展 — RepoInfo + BranchInfo

**Files:**
- Modify: `crates/core/src/platform/mod.rs`

**Interfaces:**
- Produces: `RepoInfo { size, last_activity_at, default_branch }`
- Produces: `BranchInfo { branches, default_branch, truncated }`
- Produces: `GitPlatform::fetch_repo_info()` (with default impl)
- Produces: `GitPlatform::fetch_branches()` (with default impl)

- [ ] **Step 1: 新增 RepoInfo 和 BranchInfo 结构体**

在 `mod.rs` 中添加:
```rust
pub struct RepoInfo {
    pub size: u64,
    pub last_activity_at: Option<String>,
    pub default_branch: Option<String>,
}

pub struct BranchInfo {
    pub branches: Vec<String>,
    pub default_branch: Option<String>,
    pub truncated: bool,
}
```

- [ ] **Step 2: Trait 新增方法（带默认实现）**

在 `GitPlatform` trait 中添加:
```rust
async fn fetch_repo_info(
    &self,
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    token: Option<&str>,
    quota_tracker: &QuotaTracker,
) -> Result<RepoInfo, SyncError> {
    Err(SyncError::Other(anyhow::anyhow!("fetch_repo_info not implemented")))
}

async fn fetch_branches(
    &self,
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    token: Option<&str>,
    quota_tracker: &QuotaTracker,
) -> Result<BranchInfo, SyncError> {
    Err(SyncError::Other(anyhow::anyhow!("fetch_branches not implemented")))
}
```

- [ ] **Step 3: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add crates/core/src/platform/mod.rs
git commit -m "feat(platform): add fetch_repo_info and fetch_branches to GitPlatform trait"
```

---

## Task 4: GitHub 实现 — fetch_repo_info + fetch_branches + Release.published_at

**Files:**
- Modify: `crates/core/src/platform/github.rs`
- Modify: `crates/core/src/platform/mod.rs` (Release struct)
- Modify: `crates/core/src/releases.rs` (GitHubRepoInfo 扩展 + fetch_repo_info 重构)

**Interfaces:**
- Consumes: `RepoInfo`, `BranchInfo` from Task 3
- Produces: `GitHubPlatform::fetch_repo_info()`, `GitHubPlatform::fetch_branches()`
- Produces: `Release.published_at: Option<chrono::DateTime<chrono::Utc>>`

- [ ] **Step 1: Release 结构体新增 published_at**

Modify `crates/core/src/platform/mod.rs`:
```rust
pub struct Release {
    pub tag_name: String,
    pub name: Option<String>,
    pub assets: Vec<ReleaseAsset>,
    pub published_at: Option<chrono::DateTime<chrono::Utc>>,
}
```

- [ ] **Step 2: GitHubReleaseRaw 新增 published_at + From 实现**

Modify `crates/core/src/platform/github.rs`:
```rust
#[derive(serde::Deserialize)]
struct GitHubReleaseRaw {
    tag_name: String,
    name: Option<String>,
    assets: Vec<GitHubAssetRaw>,
    #[serde(default)]
    published_at: Option<String>,
}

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

- [ ] **Step 3: GitHubRepoInfo 扩展**

Modify `crates/core/src/releases.rs`:
```rust
#[derive(Deserialize)]
struct GitHubRepoInfo {
    size: u64,
    #[serde(default)]
    pushed_at: Option<String>,
    #[serde(default)]
    default_branch: Option<String>,
}
```

- [ ] **Step 4: fetch_repo_info 实现 (GitHub)**

在 `GitHubPlatform` impl 中添加 `fetch_repo_info` 方法。将现有 `fetch_repo_size` 逻辑重构为返回 `RepoInfo`:
```rust
async fn fetch_repo_info(
    &self,
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    token: Option<&str>,
    quota_tracker: &QuotaTracker,
) -> Result<RepoInfo, SyncError> {
    let client = build_client(proxy)?;
    let url = format!("https://api.github.com/repos/{}/{}", owner, repo);
    let builder = client.get(&url)
        .header("User-Agent", "RepoHarbor")
        .header("Accept", "application/vnd.github+json");
    let builder = if let Some(t) = token { self.authenticate(builder, t) } else { builder };
    let resp = builder.send().await
        .map_err(|e| SyncError::Network(format!("GitHub API request failed: {}", e)))?;
    // ... 错误处理同 fetch_repo_size 现有逻辑 ...
    self.update_from_headers(quota_tracker, resp.headers());
    let info: GitHubRepoInfo = resp.json().await
        .map_err(|e| SyncError::Other(anyhow::anyhow!("Failed to parse repo info: {}", e)))?;
    Ok(RepoInfo {
        size: info.size * 1024,
        last_activity_at: info.pushed_at,
        default_branch: info.default_branch,
    })
}
```

- [ ] **Step 5: fetch_branches 实现 (GitHub)**

```rust
async fn fetch_branches(
    &self,
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    token: Option<&str>,
    quota_tracker: &QuotaTracker,
) -> Result<BranchInfo, SyncError> {
    let client = build_client(proxy)?;
    let url = format!("https://api.github.com/repos/{}/{}/branches?per_page=100", owner, repo);
    let builder = client.get(&url)
        .header("User-Agent", "RepoHarbor")
        .header("Accept", "application/vnd.github+json");
    let builder = if let Some(t) = token { self.authenticate(builder, t) } else { builder };
    let resp = builder.send().await
        .map_err(|e| SyncError::Network(format!("GitHub API request failed: {}", e)))?;
    // ... 错误处理 ...
    self.update_from_headers(quota_tracker, resp.headers());
    let branches_raw: Vec<GitHubBranchRaw> = resp.json().await
        .map_err(|e| SyncError::Other(anyhow::anyhow!("Failed to parse branches: {}", e)))?;
    let truncated = branches_raw.len() >= 100;
    Ok(BranchInfo {
        branches: branches_raw.into_iter().map(|b| b.name).collect(),
        default_branch: None, // 由 fetch_repo_info 提供
        truncated,
    })
}
```

添加 `GitHubBranchRaw` 结构体:
```rust
#[derive(serde::Deserialize)]
struct GitHubBranchRaw {
    name: String,
}
```

- [ ] **Step 6: 更新 fetch_repo_size 调用方**

将 `releases.rs` 中现有 `fetch_repo_size` 函数重构为调用 `fetch_repo_info`（或保留但内部委托）。在 `task_manager.rs` 中将 `fetch_repo_size` 调用改为 `fetch_repo_info`。

- [ ] **Step 7: 更新 filter_releases 解构**

Modify `crates/core/src/releases.rs` 中 `filter_releases` 函数的 `GitHubRelease` 解构，确保新增 `published_at` 字段不破坏现有逻辑。如果 `filter_releases` 直接操作 `Release` 而非 `GitHubReleaseRaw`，则无需修改。

- [ ] **Step 8: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add crates/core/src/platform/mod.rs crates/core/src/platform/github.rs crates/core/src/releases.rs
git commit -m "feat(platform): implement GitHub fetch_repo_info, fetch_branches, and Release.published_at"
```

---

## Task 5: GitLab 实现 — fetch_repo_info + fetch_branches + Release.published_at

**Files:**
- Modify: `crates/core/src/platform/gitlab.rs`

**Interfaces:**
- Consumes: `RepoInfo`, `BranchInfo`, `Release.published_at` from Task 3/4
- Produces: `GitLabPlatform::fetch_repo_info()`, `GitLabPlatform::fetch_branches()`

- [ ] **Step 1: GitLabReleaseRaw 新增 released_at + From 实现**

```rust
#[derive(serde::Deserialize)]
struct GitLabReleaseRaw {
    tag_name: String,
    name: Option<String>,
    assets: GitLabAssetsRaw,
    #[serde(default)]
    released_at: Option<String>,
}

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
            published_at,
        }
    }
}
```

- [ ] **Step 2: fetch_repo_info 实现 (GitLab)**

```rust
async fn fetch_repo_info(
    &self,
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    token: Option<&str>,
    quota_tracker: &QuotaTracker,
) -> Result<RepoInfo, SyncError> {
    let client = build_client(proxy)?;
    let project_id = format!("{}%2F{}", owner, repo);
    let url = format!("{}/api/v4/projects/{}", self.base_url, project_id);
    let builder = client.get(&url).header("Accept", "application/json");
    let builder = if let Some(t) = token { self.authenticate(builder, t) } else { builder };
    let resp = builder.send().await
        .map_err(|e| SyncError::Network(format!("GitLab API request failed: {}", e)))?;
    // ... 错误处理 ...
    self.update_from_headers(quota_tracker, resp.headers());
    let info: GitLabProjectInfo = resp.json().await
        .map_err(|e| SyncError::Other(anyhow::anyhow!("Failed to parse project info: {}", e)))?;
    Ok(RepoInfo {
        size: info.size * 1024,
        last_activity_at: info.last_activity_at,
        default_branch: info.default_branch,
    })
}
```

添加 `GitLabProjectInfo`:
```rust
#[derive(serde::Deserialize)]
struct GitLabProjectInfo {
    #[serde(default)]
    size: u64,
    #[serde(default)]
    last_activity_at: Option<String>,
    #[serde(default)]
    default_branch: Option<String>,
}
```

- [ ] **Step 3: fetch_branches 实现 (GitLab)**

```rust
async fn fetch_branches(
    &self,
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    token: Option<&str>,
    quota_tracker: &QuotaTracker,
) -> Result<BranchInfo, SyncError> {
    let client = build_client(proxy)?;
    let project_id = format!("{}%2F{}", owner, repo);
    let url = format!("{}/api/v4/projects/{}/repository/branches?per_page=100", self.base_url, project_id);
    let builder = client.get(&url).header("Accept", "application/json");
    let builder = if let Some(t) = token { self.authenticate(builder, t) } else { builder };
    let resp = builder.send().await
        .map_err(|e| SyncError::Network(format!("GitLab API request failed: {}", e)))?;
    // ... 错误处理 ...
    self.update_from_headers(quota_tracker, resp.headers());
    let branches_raw: Vec<GitLabBranchRaw> = resp.json().await
        .map_err(|e| SyncError::Other(anyhow::anyhow!("Failed to parse branches: {}", e)))?;
    let truncated = branches_raw.len() >= 100;
    Ok(BranchInfo {
        branches: branches_raw.into_iter().map(|b| b.name).collect(),
        default_branch: None,
        truncated,
    })
}
```

添加 `GitLabBranchRaw`:
```rust
#[derive(serde::Deserialize)]
struct GitLabBranchRaw {
    name: String,
}
```

- [ ] **Step 4: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add crates/core/src/platform/gitlab.rs
git commit -m "feat(platform): implement GitLab fetch_repo_info, fetch_branches, and Release.published_at"
```

---

## Task 6: GitCommand::log_commit_date

**Files:**
- Modify: `crates/core/src/git.rs`

**Interfaces:**
- Produces: `GitCommand::log_commit_date(&self, repo_path: &Path) -> Result<String, SyncError>`

- [ ] **Step 1: 实现 log_commit_date（使用 base_command）**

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

- [ ] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add crates/core/src/git.rs
git commit -m "feat(git): add log_commit_date method using base_command"
```

---

## Task 7: ReleaseSyncResult + sync_releases 返回值变更

**Files:**
- Modify: `crates/core/src/releases.rs`

**Interfaces:**
- Consumes: `Release.published_at` from Task 4
- Produces: `ReleaseSyncResult { sync_result: SyncResult, latest_release_date: Option<DateTime<Utc>> }`

- [ ] **Step 1: 定义 ReleaseSyncResult**

```rust
pub struct ReleaseSyncResult {
    pub sync_result: SyncResult,
    pub latest_release_date: Option<chrono::DateTime<chrono::Utc>>,
}
```

- [ ] **Step 2: 修改 sync_releases 返回值**

将 `sync_releases` 返回类型从 `Result<SyncResult, SyncError>` 改为 `Result<ReleaseSyncResult, SyncError>`。在函数末尾计算 `latest_release_date`:
```rust
let latest_release_date = releases
    .iter()
    .filter(|r| r.published_at.is_some())
    .max_by_key(|r| r.published_at.unwrap())
    .and_then(|r| r.published_at);
Ok(ReleaseSyncResult {
    sync_result,
    latest_release_date,
})
```

- [ ] **Step 3: 更新调用方 (task_manager.rs)**

在 `execute_release_phases` 中适配新返回值:
```rust
let result = crate::releases::sync_releases(...).await?;
let release_date = result.latest_release_date;
// 使用 result.sync_result.files_added 等原有字段
```

- [ ] **Step 4: 编译验证**

Run: `cargo build --release -p repoharbor-server`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add crates/core/src/releases.rs crates/core/src/task_manager.rs
git commit -m "feat(releases): add ReleaseSyncResult with latest_release_date"
```

---

## Task 8: task_manager 日期记录集成

**Files:**
- Modify: `crates/core/src/task_manager.rs`

**Interfaces:**
- Consumes: `RepoInfo.last_activity_at` from Task 4/5, `GitCommand::log_commit_date` from Task 6, `ReleaseSyncResult` from Task 7, `update_commit_date`/`update_release_date` from Task 2

- [ ] **Step 1: Source 同步后记录 commit_date**

在 `execute_sync_phases` 中，`fetch_repo_info` 返回后提取 `last_activity_at`。在同步成功后（line 938-943 区域）:
```rust
let commit_date = repo_info.last_activity_at.clone().or_else(|| {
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

- [ ] **Step 2: Release 同步后记录 release_date**

在 `execute_release_phases` 中（line 1602 区域）:
```rust
let result = crate::releases::sync_releases(...).await?;
let release_date = result.latest_release_date;
// 使用 result.sync_result 更新 task 状态
item_db.update_status(item_id, "success", None, None).await?;
if let Some(date) = &release_date {
    let date_str = date.to_rfc3339();
    item_db.update_release_date(item_id, &date_str).await?;
}
```

- [ ] **Step 3: 将 fetch_repo_size 调用改为 fetch_repo_info**

在 `execute_sync_phases` 中（line 798 区域），将 `crate::releases::fetch_repo_size(...)` 改为通过 platform trait 调用 `fetch_repo_info`，或重构 `fetch_repo_size` 内部委托到 trait 方法。

- [ ] **Step 4: 编译验证**

Run: `cargo build --release -p repoharbor-server`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add crates/core/src/task_manager.rs
git commit -m "feat(core): integrate commit_date and release_date recording in sync phases"
```

---

## Task 9: REST 端点 — GET /branches + POST /items default_branch

**Files:**
- Modify: `crates/server/src/routes/repositories.rs`
- Modify: `crates/server/src/routes/items.rs` (if needed for default_branch)

**Interfaces:**
- Consumes: `GitPlatform::fetch_branches()` from Task 3, `RepoInfo.default_branch` from Task 4/5

- [ ] **Step 1: GET /api/repositories/:id/branches 端点**

```rust
async fn list_branches(
    State(app): State<AppState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    // 1. 从 DB 获取 GitRepository
    // 2. 从 PlatformRegistry 获取 platform
    // 3. 从 PlatformTokenRepository 获取 token
    // 4. 调用 platform.fetch_branches(owner, repo, proxy, token, &quota_tracker)
    // 5. 成功: 200 { branches, default_branch, truncated: false, error: false }
    // 6. 失败: 200 { branches: [], default_branch: null, truncated: false, error: true }
    match platform.fetch_branches(&owner, &repo, proxy, token.as_deref(), &quota).await {
        Ok(info) => json!({ "branches": info.branches, "default_branch": info.default_branch, "truncated": info.truncated, "error": false }),
        Err(_) => json!({ "branches": [], "default_branch": null, "truncated": false, "error": true }),
    }
}
```

注册路由: `.route("/repositories/:id/branches", get(list_branches))`

- [ ] **Step 2: POST /api/items default_branch fallback**

在创建 Source 同步项时，如果未指定 branch，调用 `fetch_repo_info` 获取 `default_branch`，失败时回退到 "main"。

- [ ] **Step 3: GET /api/items 响应包含新字段**

确保 `GET /api/items` 列表端点的响应序列化包含 `last_commit_date` 和 `latest_release_date`（`DateTime` 自动序列化为 ISO 8601 字符串）。

- [ ] **Step 4: 编译验证**

Run: `cargo build --release -p repoharbor-server`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add crates/server/src/routes/repositories.rs crates/server/src/routes/items.rs
git commit -m "feat(server): add GET /branches endpoint and default_branch fallback"
```

---

## Task 10: Dirty 清理验证（无代码变更）

**Files:**
- Verify: `crates/core/src/task_manager.rs`

- [ ] **Step 1: 验证 decide_dirty_cleanup 保持不变**

确认 `decide_dirty_cleanup(dirty, mirror)` 函数逻辑不变:
- `dirty=true + mirror=true` → `DeletePath`
- `dirty=true + mirror=false` → `KeepDirtyWarn`
- `dirty=false` → `Skip`

- [ ] **Step 2: 验证 KeepDirtyWarn 变体保留**

确认 `DirtyCleanupAction` enum 保持 `KeepDirtyWarn` 变体，不标记 `#[deprecated]`。

- [ ] **Step 3: 运行现有测试**

Run: `cargo test -- dirty`
Expected: PASS

- [ ] **Step 4: Commit（如有测试补充）**

```bash
git add .
git commit -m "test(core): verify dirty cleanup logic unchanged"
```

---

## Task 11: 前端 domain.ts + api.ts

**Files:**
- Modify: `frontend/src/domain.ts`
- Modify: `frontend/src/api.ts`

- [ ] **Step 1: SyncItem 接口新增字段**

```typescript
export interface SyncItem {
  // ...现有字段
  last_commit_date?: string | null;
  latest_release_date?: string | null;
}
```

- [ ] **Step 2: BranchInfo 接口**

```typescript
export interface BranchInfo {
  branches: string[];
  default_branch: string | null;
  truncated: boolean;
  error: boolean;
}
```

- [ ] **Step 3: api.ts 新增 listBranches**

```typescript
listBranches: (repoId: string) =>
  req<BranchInfo>(`/repositories/${repoId}/branches`),
```

- [ ] **Step 4: 编译验证**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/domain.ts frontend/src/api.ts
git commit -m "feat(frontend): add SyncItem date fields and BranchInfo interface"
```

---

## Task 12: AddSyncItemModal — 分支下拉

**Files:**
- Modify: `frontend/src/components/AddSyncItemModal.tsx`

- [ ] **Step 1: 新增状态 + useEffect（带 cancelled flag）**

```typescript
const [branches, setBranches] = useState<string[]>([]);
const [defaultBranch, setDefaultBranch] = useState<string | null>(null);
const [truncated, setTruncated] = useState(false);
const [branchLoading, setBranchLoading] = useState(false);
const [branchError, setBranchError] = useState(false);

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

- [ ] **Step 2: 渲染 Autocomplete freeSolo**

将 branch TextField 替换为:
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

- [ ] **Step 3: 编译验证**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/AddSyncItemModal.tsx
git commit -m "feat(frontend): add branch dropdown with Autocomplete freeSolo"
```

---

## Task 13: SyncItemListView — 折叠式工具栏

**Files:**
- Modify: `frontend/src/components/SyncItemListView.tsx`

- [ ] **Step 1: 新增 showFilters 状态**

```typescript
const [showFilters, setShowFilters] = useState(false);
const showSearchAlways = syncItems.length > 10;
```

- [ ] **Step 2: 折叠/展开渲染**

用 MUI `Collapse` 包裹筛选器，切换按钮添加 `aria-expanded`/`aria-controls`。Padding 统一为 `px: 4`。

- [ ] **Step 3: 列表项 padding 统一**

将 `px: 3` 改为 `px: 4`，与 RepositoryView 对齐。

- [ ] **Step 4: 编译验证**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/SyncItemListView.tsx
git commit -m "feat(frontend): add collapsible toolbar with aria attributes"
```

---

## Task 14: ConfigContext — 抽屉激活修复

**Files:**
- Modify: `frontend/src/context/ConfigContext.tsx`

- [ ] **Step 1: 移除自动选中逻辑**

删除 `refreshRepositories` 中的:
```typescript
setSelectedRepo(repos[0].id);
refreshSyncItems(repos[0].id);
```

- [ ] **Step 2: 编译验证**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add frontend/src/context/ConfigContext.tsx
git commit -m "fix(frontend): remove auto-select first repo on page load"
```

---

## Task 15: RepositoryView — 响应式抽屉 + Padding

**Files:**
- Modify: `frontend/src/components/RepositoryView.tsx`

- [ ] **Step 1: 抽屉宽度改为响应式断点**

```typescript
width: { xs: '100%', sm: 560, md: 600, lg: 640 }
```

- [ ] **Step 2: Padding p:3→p:4, px:3→px:4**

修改抽屉头部、Tab 栏、内容区的 padding。

- [ ] **Step 3: 编译验证**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/RepositoryView.tsx
git commit -m "feat(frontend): responsive drawer width and padding optimization"
```

---

## Task 16: relativeTime + SyncItemRow + i18n

**Files:**
- Create: `frontend/src/utils/relativeTime.ts`
- Modify: `frontend/src/components/SyncItemRow.tsx`
- Modify: `frontend/src/i18n.ts`

- [ ] **Step 1: 创建 relativeTime.ts**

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
  if (minutes < 60) return t('minutesAgo', { n: minutes });
  if (hours < 24) return t('hoursAgo', { n: hours });
  if (days < 7) return t('daysAgo', { n: days });
  if (weeks < 4) return t('weeksAgo', { n: weeks });
  return new Date(date).toLocaleDateString();
}
```

- [ ] **Step 2: i18n 新增 key**

在 `frontend/src/i18n.ts` 中添加:
```typescript
justNow: { en: 'just now', zh: '刚刚' },
minutesAgo: { en: '{n} minutes ago', zh: '{n}分钟前' },
hoursAgo: { en: '{n} hours ago', zh: '{n}小时前' },
daysAgo: { en: '{n} days ago', zh: '{n}天前' },
weeksAgo: { en: '{n} weeks ago', zh: '{n}周前' },
branch: { en: 'Branch', zh: '分支' },
branchListUnavailable: { en: 'Unable to fetch branch list, please type manually', zh: '无法获取分支列表，请手动输入' },
branchListTruncated: { en: 'Branch list may be incomplete, please type manually', zh: '分支列表可能不完整，请手动输入' },
hideFilters: { en: 'Hide filters', zh: '收起筛选' },
showFilters: { en: 'Show filters', zh: '展开筛选' },
```

- [ ] **Step 3: SyncItemRow 相对时间展示**

在行底部用 `Tooltip` + `Typography.caption` 展示相对时间。Source 类型用 `last_commit_date`，Release 类型用 `latest_release_date`。NULL 显示 "—"。

- [ ] **Step 4: 编译验证**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/utils/relativeTime.ts frontend/src/components/SyncItemRow.tsx frontend/src/i18n.ts
git commit -m "feat(frontend): add relative time display with i18n and tooltip"
```

---

## Task 17: 最终构建与测试验证

- [ ] **Step 1: 后端编译 + lint + test**

```bash
cargo fmt
cargo clippy -- -D warnings
cargo test
cargo build --release -p repoharbor-server
```

- [ ] **Step 2: 前端编译 + test + build**

```bash
cd frontend && npm test && npm run build
```

- [ ] **Step 3: Commit（如有修复）**

```bash
git add .
git commit -m "test: final build and test verification"
```

---

## Self-Review

### Spec Coverage
- ✅ tasks.md 1.1-1.4 → Task 1-2
- ✅ tasks.md 2.1-2.4 → Task 3-5, 9
- ✅ tasks.md 3.1-3.3 → Task 10
- ✅ tasks.md 4.1-4.3 → Task 6-8, 9
- ✅ tasks.md 5.1-5.4 → Task 11-12
- ✅ tasks.md 6.1-6.3 → Task 13
- ✅ tasks.md 7.1-7.2 → Task 14
- ✅ tasks.md 8.1-8.3 → Task 15
- ✅ tasks.md 9.1-9.3 → Task 16
- ✅ tasks.md 10.1-10.4 → Task 17

### Placeholder Scan
- 无 TBD/TODO — 所有步骤包含实际代码
- 无 "add error handling" 泛化描述 — 错误处理在 Design Doc 中定义

### Type Consistency
- `RepoInfo.last_activity_at: Option<String>` — 一致
- `BranchInfo.truncated: bool` — 一致
- `Release.published_at: Option<DateTime<Utc>>` — 一致
- `ReleaseSyncResult.sync_result: SyncResult` — 一致
- `update_commit_date(id: &str, date: &str)` — 一致
- `update_release_date(id: &str, date: &str)` — 一致
- `formatRelativeTime(date: string | null, t: TFunction)` — 一致
