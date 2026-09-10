---
change: git-platform-abstraction
design-doc: docs/superpowers/specs/2026-09-09-git-platform-abstraction-design.md
base-ref: bb7df1eb99e64e57b6b376fec98ce95eaebb310c
archived-with: 2026-09-10-git-platform-abstraction
---

# Git 平台层抽象实施计�?
> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**目标:** �?GitHub 硬编码重构为 GitPlatform trait 抽象层，新增 GitLab 平台支持

**架构:** �?`crates/core/src/platform/` 下定�?`GitPlatform` trait，GitHub �?GitLab 各为实现。`PlatformRegistry` 管理平台注册，`PlatformQuotaTracker` 管理多平台配额。上层通过 trait 调用，不关心底层平台�?
**技术栈:** Rust (workspace), axum, sea-orm, reqwest, async-trait, React + TypeScript + Vite

## 全局约束

- 语言: zh-CN
- Rust 工具�? 1.94.0
- 工作�? `D:\GitRepo\l00511986\RepoMirror\.worktrees\git-platform-abstraction`
- 分支: `comet/git-platform-abstraction`
- 现有测试 305 个必须保持通过（回归测试）
- 前端构建: `npm run build`
- 后端构建: `cargo build --release -p repoharbor-server`
- 测试: `cargo test --workspace`

---

## 文件结构

### 新建文件

| 文件 | 职责 |
|------|------|
| `crates/core/src/platform/mod.rs` | trait 定义、统一模型、PlatformRegistry |
| `crates/core/src/platform/github.rs` | GitHub trait 实现（重构） |
| `crates/core/src/platform/gitlab.rs` | GitLab trait 实现（新增） |
| `crates/core/src/platform/detection.rs` | URL 平台识别 |
| `crates/core/src/db/migration/m20260909_platform_tokens.rs` | platform_tokens 表迁�?|
| `crates/core/src/db/entity/platform_token.rs` | platform_tokens Entity |
| `crates/core/src/db/repository/platform_token.rs` | platform_tokens Repository |
| `crates/server/src/routes/platforms.rs` | 平台管理 API 路由 |

### 修改文件

| 文件 | 变更 |
|------|------|
| `crates/core/src/lib.rs` | 导出 `platform` 模块 |
| `crates/core/src/releases.rs` | `GitHubRelease` �?统一 `Release`，`filter_releases` 签名变更 |
| `crates/core/src/quota.rs` | 新增 `update_state()`，`PlatformQuotaTracker` |
| `crates/core/src/config.rs` | URL 校验改为 `detect_platform()` |
| `crates/core/src/paths.rs` | `resolve_dest_path` host 提取，新�?`detect_path_conflicts` |
| `crates/core/src/git.rs` | `clone_shallow` Token 注入 |
| `crates/core/src/db/repository/git_repo.rs` | `parse_github_url_parts` �?`detect_platform` |
| `crates/core/src/db/migration/mod.rs` | 注册新迁�?|
| `crates/server/src/state.rs` | `quota_tracker` �?`platform_quota`，新�?`PlatformRegistry` |
| `crates/server/src/scheduler_loop.rs` | `consumes_github_api` �?`consumes_platform_api` |
| `crates/server/src/routes/mod.rs` | 注册 platforms 路由 |
| `crates/server/src/routes/quota.rs` | �?platform 参数查询 |
| `crates/server/src/routes/releases.rs` | 通过 PlatformRegistry 分发 |
| `frontend/src/api.ts` | `getGithubQuota` �?`getPlatformQuota` |
| `frontend/src/domain.ts` | `GitHubRelease` �?`Release`，`GithubQuota` �?`PlatformQuota` |
| `frontend/src/components/SettingsView.tsx` | 多平台配额显�?|
| `frontend/src/components/RepositoryModal.tsx` | URL placeholder 通用�?|
| `frontend/src/i18n.ts` | 翻译 key 更名 |

---

## Task 1: Platform 模块�?trait 定义

**Files:**
- Create: `crates/core/src/platform/mod.rs`
- Modify: `crates/core/src/lib.rs`
- Test: `crates/core/src/platform/mod.rs` (inline tests)

**Interfaces:**
- Produces: `GitPlatform` trait, `Release` struct, `ReleaseAsset` struct, `PlatformRegistry` struct

- [x] **Step 1: 创建 `platform/mod.rs`，定�?trait 和统一数据模型**

```rust
use crate::error::SyncError;
use crate::quota::QuotaTracker;
use reqwest::header::HeaderMap;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Release {
    pub tag_name: String,
    pub name: Option<String>,
    pub assets: Vec<ReleaseAsset>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseAsset {
    pub name: String,
    pub download_url: String,
    pub size: u64,
}

#[async_trait::async_trait]
pub trait GitPlatform: Send + Sync {
    fn name(&self) -> &str;
    async fn fetch_releases(
        &self,
        owner: &str,
        repo: &str,
        proxy: Option<&str>,
        quota_tracker: &QuotaTracker,
    ) -> Result<Vec<Release>, SyncError>;
    async fn fetch_rate_limit(
        &self,
        client: &reqwest::Client,
        quota_tracker: &QuotaTracker,
    ) -> Result<crate::quota::QuotaStatus, reqwest::Error>;
    fn update_from_headers(&self, quota_tracker: &QuotaTracker, headers: &HeaderMap);
    fn parse_url(&self, url: &str) -> Option<(String, String)>;
    async fn download_asset(
        &self,
        url: &str,
        dest: &std::path::Path,
        proxy: Option<&str>,
    ) -> Result<(), SyncError>;
    fn authenticate(&self, builder: reqwest::RequestBuilder, token: &str) -> reqwest::RequestBuilder;
}

pub struct PlatformRegistry {
    platforms: std::collections::HashMap<String, Box<dyn GitPlatform>>,
}

impl PlatformRegistry {
    pub fn new() -> Self {
        Self {
            platforms: std::collections::HashMap::new(),
        }
    }

    pub fn register(&mut self, platform: Box<dyn GitPlatform>) {
        let name = platform.name().to_string();
        self.platforms.insert(name, platform);
    }

    pub fn get(&self, platform: &str) -> Option<&dyn GitPlatform> {
        self.platforms.get(platform).map(|p| p.as_ref())
    }

    pub fn list(&self) -> Vec<&str> {
        self.platforms.keys().map(|s| s.as_str()).collect()
    }
}

impl Default for PlatformRegistry {
    fn default() -> Self {
        Self::new()
    }
}
```

- [x] **Step 2: �?`lib.rs` 中导�?platform 模块**

�?`crates/core/src/lib.rs` 末尾添加:

```rust
pub mod platform;
```

- [x] **Step 3: 验证编译**

Run: `cargo check -p repoharbor-core`
Expected: PASS (可能�?unused warning)

- [x] **Step 4: 编写 PlatformRegistry 单元测试**

�?`platform/mod.rs` 末尾添加:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    struct MockPlatform {
        name: String,
    }

    #[async_trait::async_trait]
    impl GitPlatform for MockPlatform {
        fn name(&self) -> &str { &self.name }
        async fn fetch_releases(&self, _: &str, _: &str, _: Option<&str>, _: &QuotaTracker) -> Result<Vec<Release>, SyncError> { Ok(vec![]) }
        async fn fetch_rate_limit(&self, _: &reqwest::Client, _: &QuotaTracker) -> Result<crate::quota::QuotaStatus, reqwest::Error> { unimplemented!() }
        fn update_from_headers(&self, _: &QuotaTracker, _: &HeaderMap) {}
        fn parse_url(&self, _: &str) -> Option<(String, String)> { None }
        async fn download_asset(&self, _: &str, _: &std::path::Path, _: Option<&str>) -> Result<(), SyncError> { Ok(()) }
        fn authenticate(&self, b: reqwest::RequestBuilder, _: &str) -> reqwest::RequestBuilder { b }
    }

    #[test]
    fn test_registry_register_and_get() {
        let mut registry = PlatformRegistry::new();
        registry.register(Box::new(MockPlatform { name: "github".to_string() }));
        assert!(registry.get("github").is_some());
        assert!(registry.get("gitlab").is_none());
    }

    #[test]
    fn test_registry_list() {
        let mut registry = PlatformRegistry::new();
        registry.register(Box::new(MockPlatform { name: "github".to_string() }));
        registry.register(Box::new(MockPlatform { name: "gitlab".to_string() }));
        let mut names = registry.list();
        names.sort();
        assert_eq!(names, vec!["github", "gitlab"]);
    }
}
```

- [x] **Step 5: 运行测试**

Run: `cargo test -p repoharbor-core platform::tests`
Expected: PASS

- [x] **Step 6: 提交**

```bash
git add crates/core/src/platform/mod.rs crates/core/src/lib.rs
git commit -m "feat(platform): define GitPlatform trait, Release model, PlatformRegistry"
```

---

## Task 2: GitHub trait 实现（重构现有代码）

**Files:**
- Create: `crates/core/src/platform/github.rs`
- Modify: `crates/core/src/releases.rs` (多处)
- Test: `crates/core/src/platform/github.rs` (inline tests)

**Interfaces:**
- Consumes: `GitPlatform` trait, `Release`, `ReleaseAsset` from Task 1
- Produces: `GitHubPlatform` struct implementing `GitPlatform`

- [x] **Step 1: 创建 `platform/github.rs`，实�?`GitHubPlatform`**

```rust
use crate::error::SyncError;
use crate::platform::{Release, ReleaseAsset, GitPlatform};
use crate::quota::QuotaTracker;
use reqwest::header::HeaderMap;
use std::path::Path;

pub struct GitHubPlatform;

#[async_trait::async_trait]
impl GitPlatform for GitHubPlatform {
    fn name(&self) -> &str { "github" }

    async fn fetch_releases(
        &self,
        owner: &str,
        repo: &str,
        proxy: Option<&str>,
        quota_tracker: &QuotaTracker,
    ) -> Result<Vec<Release>, SyncError> {
        let client = build_client(proxy)?;
        let url = format!("https://api.github.com/repos/{}/{}/releases?per_page=100", owner, repo);
        let resp = client
            .get(&url)
            .header("User-Agent", "RepoHarbor")
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| SyncError::Network(format!("GitHub API request failed: {}", e)))?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Err(SyncError::NotFound(format!("Repository {}/{} not found", owner, repo)));
        }
        if status.as_u16() == 429 || (status.as_u16() == 403 && is_rate_limited(resp.headers())) {
            self.update_from_headers(quota_tracker, resp.headers());
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
        if !status.is_success() {
            return Err(SyncError::Other(anyhow::anyhow!("GitHub API error: {}", status)));
        }
        self.update_from_headers(quota_tracker, resp.headers());
        let github_releases: Vec<GitHubReleaseRaw> = resp
            .json()
            .await
            .map_err(|e| SyncError::Other(anyhow::anyhow!("Failed to parse releases: {}", e)))?;
        Ok(github_releases.into_iter().map(|r| r.into()).collect())
    }

    async fn fetch_rate_limit(
        &self,
        client: &reqwest::Client,
        quota_tracker: &QuotaTracker,
    ) -> Result<crate::quota::QuotaStatus, reqwest::Error> {
        let resp = client
            .head("https://api.github.com/rate_limit")
            .header("User-Agent", "RepoHarbor")
            .send()
            .await?;
        self.update_from_headers(quota_tracker, resp.headers());
        Ok(quota_tracker.status())
    }

    fn update_from_headers(&self, quota_tracker: &QuotaTracker, headers: &HeaderMap) {
        quota_tracker.update_from_headers(headers);
    }

    fn parse_url(&self, url: &str) -> Option<(String, String)> {
        let url = url.trim_end_matches(".git").trim_end_matches('/');
        let rest = url.strip_prefix("https://github.com/")?;
        let parts: Vec<&str> = rest.splitn(3, '/').collect();
        if parts.len() >= 2 {
            Some((parts[0].to_string(), parts[1].to_string()))
        } else {
            None
        }
    }

    async fn download_asset(
        &self,
        url: &str,
        dest: &Path,
        proxy: Option<&str>,
    ) -> Result<(), SyncError> {
        crate::releases::download_asset_internal(url, dest, proxy).await
    }

    fn authenticate(&self, builder: reqwest::RequestBuilder, token: &str) -> reqwest::RequestBuilder {
        builder
            .header("Authorization", format!("Bearer {}", token))
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "RepoHarbor")
    }
}

#[derive(serde::Deserialize)]
struct GitHubReleaseRaw {
    tag_name: String,
    name: Option<String>,
    assets: Vec<GitHubAssetRaw>,
}

#[derive(serde::Deserialize)]
struct GitHubAssetRaw {
    name: String,
    browser_download_url: String,
    size: u64,
}

impl From<GitHubReleaseRaw> for Release {
    fn from(r: GitHubReleaseRaw) -> Self {
        Release {
            tag_name: r.tag_name,
            name: r.name,
            assets: r.assets.into_iter().map(|a| a.into()).collect(),
        }
    }
}

impl From<GitHubAssetRaw> for ReleaseAsset {
    fn from(a: GitHubAssetRaw) -> Self {
        ReleaseAsset {
            name: a.name,
            download_url: a.browser_download_url,
            size: a.size,
        }
    }
}

fn is_rate_limited(headers: &HeaderMap) -> bool {
    headers
        .get("x-ratelimit-remaining")
        .and_then(|v| v.to_str().ok())
        .map(|v| v == "0")
        .unwrap_or(false)
}

fn parse_reset_at_from_headers(headers: &HeaderMap) -> Option<chrono::DateTime<chrono::Utc>> {
    headers
        .get("x-ratelimit-reset")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<i64>().ok())
        .and_then(|ts| chrono::DateTime::from_timestamp(ts, 0).map(|dt| dt.with_timezone(&chrono::Utc)))
}

fn build_client(proxy: Option<&str>) -> Result<reqwest::Client, SyncError> {
    let mut builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(30));
    if let Some(p) = proxy {
        if !p.is_empty() {
            builder = builder.proxy(
                reqwest::Proxy::all(p)
                    .map_err(|e| SyncError::Other(anyhow::anyhow!("proxy config: {}", e)))?,
            );
        }
    }
    builder
        .build()
        .map_err(|e| SyncError::Other(anyhow::anyhow!("HTTP client build: {}", e)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_url_github() {
        let platform = GitHubPlatform;
        assert_eq!(platform.parse_url("https://github.com/rust-lang/rust"), Some(("rust-lang".to_string(), "rust".to_string())));
    }

    #[test]
    fn test_parse_url_with_dot_git() {
        let platform = GitHubPlatform;
        assert_eq!(platform.parse_url("https://github.com/rust-lang/rust.git"), Some(("rust-lang".to_string(), "rust".to_string())));
    }

    #[test]
    fn test_parse_url_invalid() {
        let platform = GitHubPlatform;
        assert_eq!(platform.parse_url("https://gitlab.com/owner/repo"), None);
    }
}
```

- [x] **Step 2: �?`platform/mod.rs` 中添�?`pub mod github;`**

�?`platform/mod.rs` 顶部添加:
```rust
pub mod github;
```

- [x] **Step 3: 修改 `releases.rs`，将 `download_asset` 重命名为 `download_asset_internal`，移�?quota_tracker 参数**

�?`releases.rs` 中的 `download_asset` 函数重命名为 `download_asset_internal`，移�?`quota_tracker` 参数和所�?quota 相关逻辑（header 更新已移�?trait 实现）。同时将 `GitHubRelease`/`GitHubAsset` 保留为兼容类型别名，�?`filter_releases` 改为接受 `Vec<Release>`�?
�?`releases.rs` �?
- �?`pub struct GitHubRelease` 改为 `pub type GitHubRelease = crate::platform::Release;`
- �?`pub struct GitHubAsset` 改为 `pub type GitHubAsset = crate::platform::ReleaseAsset;`
- �?`GitHubRelease.browser_download_url` 引用改为 `ReleaseAsset.download_url`
- �?`filter_releases` 签名改为 `pub fn filter_releases(releases: Vec<Release>, filter: &ReleaseFilter) -> Vec<(Release, Vec<ReleaseAsset>)>`
- �?`download_asset` 重命名为 `download_asset_internal`，移�?`quota_tracker` 参数
- �?`sync_releases` �?`plan_release_sync` 中的 `quota_tracker` 参数改为 `&QuotaTracker`，调用改�?`GitHubPlatform.fetch_releases()`
- �?`fetch_releases` 标记�?`#[deprecated]`，委托给 `GitHubPlatform`

- [x] **Step 4: 验证编译**

Run: `cargo check -p repoharbor-core`
Expected: PASS

- [x] **Step 5: 运行现有 releases 测试**

Run: `cargo test -p repoharbor-core releases`
Expected: 现有测试通过（可能有类型名变更需调整�?
- [x] **Step 6: 提交**

```bash
git add crates/core/src/platform/github.rs crates/core/src/platform/mod.rs crates/core/src/releases.rs
git commit -m "feat(platform): implement GitHubPlatform trait, refactor releases.rs"
```

---

## Task 3: GitLab trait 实现

**Files:**
- Create: `crates/core/src/platform/gitlab.rs`
- Modify: `crates/core/src/platform/mod.rs`
- Test: `crates/core/src/platform/gitlab.rs` (inline tests)

**Interfaces:**
- Consumes: `GitPlatform` trait from Task 1
- Produces: `GitLabPlatform` struct implementing `GitPlatform`

- [x] **Step 1: 创建 `platform/gitlab.rs`**

```rust
use crate::error::SyncError;
use crate::platform::{GitPlatform, Release, ReleaseAsset};
use crate::quota::QuotaTracker;
use reqwest::header::HeaderMap;
use std::path::Path;

pub struct GitLabPlatform {
    base_url: String,
}

impl GitLabPlatform {
    pub fn new() -> Self {
        Self { base_url: "https://gitlab.com".to_string() }
    }

    pub fn with_base_url(base_url: &str) -> Self {
        Self { base_url: base_url.trim_end_matches('/').to_string() }
    }
}

impl Default for GitLabPlatform {
    fn default() -> Self { Self::new() }
}

#[async_trait::async_trait]
impl GitPlatform for GitLabPlatform {
    fn name(&self) -> &str { "gitlab" }

    async fn fetch_releases(
        &self,
        owner: &str,
        repo: &str,
        proxy: Option<&str>,
        quota_tracker: &QuotaTracker,
    ) -> Result<Vec<Release>, SyncError> {
        let client = build_client(proxy)?;
        let project_id = format!("{}%2F{}", owner, repo);
        let url = format!("{}/api/v4/projects/{}/releases?per_page=100", self.base_url, project_id);
        let resp = client
            .get(&url)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|e| SyncError::Network(format!("GitLab API request failed: {}", e)))?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Err(SyncError::NotFound(format!("Project {}/{} not found", owner, repo)));
        }
        if !status.is_success() {
            return Err(SyncError::Other(anyhow::anyhow!("GitLab API error: {}", status)));
        }
        self.update_from_headers(quota_tracker, resp.headers());
        let gl_releases: Vec<GitLabReleaseRaw> = resp
            .json()
            .await
            .map_err(|e| SyncError::Other(anyhow::anyhow!("Failed to parse GitLab releases: {}", e)))?;
        Ok(gl_releases.into_iter().map(|r| r.into()).collect())
    }

    async fn fetch_rate_limit(
        &self,
        _client: &reqwest::Client,
        quota_tracker: &QuotaTracker,
    ) -> Result<crate::quota::QuotaStatus, reqwest::Error> {
        Ok(quota_tracker.status())
    }

    fn update_from_headers(&self, quota_tracker: &QuotaTracker, headers: &HeaderMap) {
        let remaining = headers.get("ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u32>().ok());
        let limit = headers.get("ratelimit-limit")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u32>().ok());
        let reset_at = headers.get("ratelimit-reset")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<i64>().ok())
            .and_then(|ts| chrono::DateTime::from_timestamp(ts, 0).map(|dt| dt.with_timezone(&chrono::Utc)));
        if remaining.is_some() || limit.is_some() || reset_at.is_some() {
            quota_tracker.update_state(remaining, limit, reset_at);
        }
    }

    fn parse_url(&self, url: &str) -> Option<(String, String)> {
        let url = url.trim_end_matches(".git").trim_end_matches('/');
        let rest = url.strip_prefix("https://")?;
        let parts: Vec<&str> = rest.splitn(4, '/').collect();
        if parts.len() >= 3 {
            Some((parts[1].to_string(), parts[2].to_string()))
        } else {
            None
        }
    }

    async fn download_asset(
        &self,
        url: &str,
        dest: &Path,
        proxy: Option<&str>,
    ) -> Result<(), SyncError> {
        crate::releases::download_asset_internal(url, dest, proxy).await
    }

    fn authenticate(&self, builder: reqwest::RequestBuilder, token: &str) -> reqwest::RequestBuilder {
        builder
            .header("PRIVATE-TOKEN", token)
            .header("Accept", "application/json")
    }
}

#[derive(serde::Deserialize)]
struct GitLabReleaseRaw {
    tag_name: String,
    name: Option<String>,
    assets: GitLabAssetsRaw,
}

#[derive(serde::Deserialize)]
struct GitLabAssetsRaw {
    links: Vec<GitLabLinkRaw>,
}

#[derive(serde::Deserialize)]
struct GitLabLinkRaw {
    name: String,
    direct_asset_url: String,
}

impl From<GitLabReleaseRaw> for Release {
    fn from(r: GitLabReleaseRaw) -> Self {
        Release {
            tag_name: r.tag_name,
            name: r.name,
            assets: r.assets.links.into_iter().map(|l| ReleaseAsset {
                name: l.name,
                download_url: l.direct_asset_url,
                size: 0,
            }).collect(),
        }
    }
}

fn build_client(proxy: Option<&str>) -> Result<reqwest::Client, SyncError> {
    let mut builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(30));
    if let Some(p) = proxy {
        if !p.is_empty() {
            builder = builder.proxy(
                reqwest::Proxy::all(p)
                    .map_err(|e| SyncError::Other(anyhow::anyhow!("proxy config: {}", e)))?,
            );
        }
    }
    builder.build().map_err(|e| SyncError::Other(anyhow::anyhow!("HTTP client build: {}", e)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_url_gitlab() {
        let platform = GitLabPlatform::new();
        assert_eq!(platform.parse_url("https://gitlab.com/owner/repo"), Some(("owner".to_string(), "repo".to_string())));
    }

    #[test]
    fn test_parse_url_self_hosted() {
        let platform = GitLabPlatform::with_base_url("https://gitlab.example.com");
        assert_eq!(platform.parse_url("https://gitlab.example.com/owner/repo"), Some(("owner".to_string(), "repo".to_string())));
    }

    #[test]
    fn test_parse_url_github_returns_none() {
        let platform = GitLabPlatform::new();
        assert_eq!(platform.parse_url("https://github.com/owner/repo"), None);
    }
}
```

- [x] **Step 2: �?`platform/mod.rs` 中添�?`pub mod gitlab;`**

- [x] **Step 3: 验证编译**

Run: `cargo check -p repoharbor-core`
Expected: PASS

- [x] **Step 4: 运行测试**

Run: `cargo test -p repoharbor-core platform::gitlab`
Expected: PASS

- [x] **Step 5: 提交**

```bash
git add crates/core/src/platform/gitlab.rs crates/core/src/platform/mod.rs
git commit -m "feat(platform): implement GitLabPlatform trait"
```

---

## Task 4: 平台认证管理（数据库迁移 + Entity + Repository�?
**Files:**
- Create: `crates/core/src/db/migration/m20260909_platform_tokens.rs`
- Create: `crates/core/src/db/entity/platform_token.rs`
- Create: `crates/core/src/db/repository/platform_token.rs`
- Modify: `crates/core/src/db/migration/mod.rs`
- Modify: `crates/core/src/db/entity/mod.rs` (if exists)
- Modify: `crates/core/src/db/repository/mod.rs` (if exists)
- Modify: `crates/core/src/git.rs` (Token 注入 clone URL)

**Interfaces:**
- Produces: `PlatformToken` entity, `PlatformTokenRepository` trait

- [x] **Step 1: 创建迁移 `m20260909_platform_tokens.rs`**

```rust
use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum PlatformTokens {
    Table,
    Platform,
    Token,
    UpdatedAt,
}

pub struct M20260909PlatformTokens;

impl MigrationName for M20260909PlatformTokens {
    fn name(&self) -> &str { "m20260909_platform_tokens" }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260909PlatformTokens {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .create_table(
                Table::create()
                    .table(PlatformTokens::Table)
                    .col(ColumnDef::new(PlatformTokens::Platform).string().not_null().primary_key())
                    .col(ColumnDef::new(PlatformTokens::Token).string())
                    .col(ColumnDef::new(PlatformTokens::UpdatedAt).string().not_null())
                    .to_owned(),
            )
            .await
    }
    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(PlatformTokens::Table).to_owned())
            .await
    }
}
```

- [x] **Step 2: 注册迁移�?`mod.rs`**

�?`migration/mod.rs` 中添�?
```rust
pub mod m20260909_platform_tokens;
pub use m20260909_platform_tokens::M20260909PlatformTokens;
```
�?`Migrator::migrations()` �?vec 中添�?
```rust
Box::new(M20260909PlatformTokens),
```

- [x] **Step 3: 创建 Entity `platform_token.rs`**

参照现有 entity 模式（如 `git_repository.rs`），创建:
```rust
use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "platform_tokens")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub platform: String,
    pub token: Option<String>,
    pub updated_at: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
```

- [x] **Step 4: 创建 Repository `platform_token.rs`**

```rust
use async_trait::async_trait;
use sea_orm::*;
use crate::db::entity::platform_token;
use crate::error::DbError;

pub struct PlatformTokenRepo {
    db: DatabaseConnection,
}

impl PlatformTokenRepo {
    pub fn new(db: DatabaseConnection) -> Self { Self { db } }
}

#[async_trait]
pub trait PlatformTokenRepository: Send + Sync {
    async fn get_token(&self, platform: &str) -> Result<Option<String>, DbError>;
    async fn upsert_token(&self, platform: &str, token: &str) -> Result<(), DbError>;
    async fn delete_token(&self, platform: &str) -> Result<(), DbError>;
}

#[async_trait]
impl PlatformTokenRepository for PlatformTokenRepo {
    async fn get_token(&self, platform: &str) -> Result<Option<String>, DbError> {
        let model = platform_token::Entity::find_by_id(platform).one(&self.db).await
            .map_err(|e| DbError::Database(e.to_string()))?;
        Ok(model.and_then(|m| m.token))
    }

    async fn upsert_token(&self, platform: &str, token: &str) -> Result<(), DbError> {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = platform_token::ActiveModel {
            platform: Set(platform.to_string()),
            token: Set(Some(token.to_string())),
            updated_at: Set(now),
        };
        platform_token::Entity::insert(active)
            .on_conflict(ConflictAction::Update(ColumnIndex::from(platform_token::Column::Platform)).to_owned())
            .exec(&self.db).await
            .map_err(|e| DbError::Database(e.to_string()))?;
        Ok(())
    }

    async fn delete_token(&self, platform: &str) -> Result<(), DbError> {
        platform_token::Entity::delete_many()
            .filter(platform_token::Column::Platform.eq(platform))
            .exec(&self.db).await
            .map_err(|e| DbError::Database(e.to_string()))?;
        Ok(())
    }
}
```

- [x] **Step 5: 修改 `git.rs` �?`clone_shallow`，支�?Token 注入**

�?`clone_shallow` 方法中，添加可�?`token` �?`platform` 参数:
```rust
pub fn clone_shallow(
    &self,
    url: &str,
    branch: &str,
    dest: &Path,
    proxy: Option<&str>,
    token: Option<&str>,
    platform: &str,
) -> Result<String, SyncError> {
    let final_url = match token {
        Some(t) => inject_token(url, t, platform),
        None => url.to_string(),
    };
    // ... existing logic using final_url
}

fn inject_token(url: &str, token: &str, platform: &str) -> String {
    if platform == "gitlab" {
        url.replacen("https://", &format!("https://oauth2:{}@", token), 1)
    } else {
        url.replacen("https://", &format!("https://{}@", token), 1)
    }
}
```

- [x] **Step 6: 验证编译和测�?*

Run: `cargo check -p repoharbor-core && cargo test -p repoharbor-core`
Expected: PASS

- [x] **Step 7: 提交**

```bash
git add crates/core/src/db/migration/m20260909_platform_tokens.rs crates/core/src/db/migration/mod.rs crates/core/src/db/entity/platform_token.rs crates/core/src/db/repository/platform_token.rs crates/core/src/git.rs
git commit -m "feat(platform): add platform_tokens table, entity, repository, token injection"
```

---

## Task 5: 平台检测与启用/禁用

**Files:**
- Create: `crates/core/src/platform/detection.rs`
- Modify: `crates/core/src/db/repository/git_repo.rs`
- Modify: `crates/core/src/config.rs`
- Modify: `crates/core/src/paths.rs`

**Interfaces:**
- Consumes: `GitHubPlatform::parse_url`, `GitLabPlatform::parse_url` from Tasks 2-3
- Produces: `detect_platform()` function

- [x] **Step 1: 创建 `platform/detection.rs`**

```rust
use std::collections::HashSet;

pub fn detect_platform(
    url: &str,
    gitlab_instances: &[String],
) -> Result<String, String> {
    let host = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .and_then(|u| u.split('/').next())
        .ok_or("无法解析 URL")?;

    if host == "github.com" {
        return Ok("github".to_string());
    }
    if host == "gitlab.com" {
        return Ok("gitlab".to_string());
    }
    if gitlab_instances.iter().any(|h| h == host) {
        return Ok("gitlab".to_string());
    }
    Err(format!("无法识别�?Git 平台: {}", host))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_github() {
        assert_eq!(detect_platform("https://github.com/owner/repo", &[]).unwrap(), "github");
    }

    #[test]
    fn test_detect_gitlab() {
        assert_eq!(detect_platform("https://gitlab.com/owner/repo", &[]).unwrap(), "gitlab");
    }

    #[test]
    fn test_detect_self_hosted_gitlab() {
        let instances = vec!["gitlab.example.com".to_string()];
        assert_eq!(detect_platform("https://gitlab.example.com/owner/repo", &instances).unwrap(), "gitlab");
    }

    #[test]
    fn test_detect_unknown() {
        assert!(detect_platform("https://unknown.com/owner/repo", &[]).is_err());
    }
}
```

- [x] **Step 2: �?`platform/mod.rs` 中添�?`pub mod detection;`**

- [x] **Step 3: 修改 `db/repository/git_repo.rs` �?`parse_github_url_parts`**

�?`parse_github_url_parts` 替换为使�?`detect_platform`:
```rust
fn parse_url_parts(url: &str) -> (String, String, String) {
    let url = url.trim_end_matches(".git");
    let host = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))
        .and_then(|u| u.split('/').next()).unwrap_or("github.com");
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))
        .and_then(|u| u.splitn(3, '/').nth(1)).unwrap_or("");
    let parts: Vec<&str> = rest.splitn(3, '/').collect();
    if parts.len() >= 2 {
        (parts[0].to_string(), parts[1].to_string(), host.to_string())
    } else {
        ("unknown".to_string(), "unknown".to_string(), host.to_string())
    }
}
```
�?`create` 方法中，�?`parse_url_parts` 替换 `parse_github_url_parts`，设置正确的 `platform` 字段�?
- [x] **Step 4: 修改 `config.rs` �?`validate_config`**

�?`if !item.source_url.starts_with("https://github.com/")` 替换�?
```rust
let platform = crate::platform::detection::detect_platform(&item.source_url, &[]);
if platform.is_err() {
    errors.push(format!("Invalid sourceUrl: {}", item.source_url));
}
```

- [x] **Step 5: 修改 `paths.rs` �?`resolve_dest_path`**

�?`unwrap_or("github.com")` 改为�?URL 提取 host，无默认回退:
```rust
let host = repo.url.strip_prefix("https://").or_else(|| repo.url.strip_prefix("http://"))
    .and_then(|u| u.split('/').next())
    .unwrap_or("unknown");
```

- [x] **Step 6: 验证编译和测�?*

Run: `cargo check -p repoharbor-core && cargo test -p repoharbor-core`
Expected: PASS

- [x] **Step 7: 提交**

```bash
git add crates/core/src/platform/detection.rs crates/core/src/platform/mod.rs crates/core/src/db/repository/git_repo.rs crates/core/src/config.rs crates/core/src/paths.rs
git commit -m "feat(platform): add detect_platform, refactor URL parsing and config validation"
```

---

## Task 6: 多平台限流管�?
**Files:**
- Modify: `crates/core/src/quota.rs`
- Modify: `crates/server/src/scheduler_loop.rs`
- Modify: `crates/core/src/task_manager.rs` (if needed)

**Interfaces:**
- Consumes: `QuotaTracker` from existing code
- Produces: `PlatformQuotaTracker`, `update_state()` method

- [x] **Step 1: �?`quota.rs` 中添�?`update_state` 方法**

```rust
impl QuotaTracker {
    pub fn update_state(
        &self,
        remaining: Option<u32>,
        limit: Option<u32>,
        reset_at: Option<DateTime<Utc>>,
    ) {
        let mut state = self.state.write().unwrap();
        if remaining.is_some() { state.remaining = remaining; }
        if limit.is_some() { state.limit = limit; }
        if reset_at.is_some() { state.reset_at = reset_at; }
        state.updated_at = Some(Utc::now());
    }
}
```

- [x] **Step 2: 创建 `PlatformQuotaTracker`**

�?`quota.rs` 中添�?
```rust
pub struct PlatformQuotaTracker {
    trackers: std::sync::RwLock<std::collections::HashMap<String, QuotaTracker>>,
}

impl PlatformQuotaTracker {
    pub fn new() -> Self {
        Self { trackers: std::sync::RwLock::new(std::collections::HashMap::new()) }
    }

    pub fn get(&self, platform: &str) -> QuotaTracker {
        let trackers = self.trackers.read().unwrap();
        trackers.get(platform).cloned().unwrap_or_else(|| QuotaTracker::new())
    }

    pub fn update_from_headers(&self, platform: &str, headers: &HeaderMap) {
        let tracker = self.get(platform);
        tracker.update_from_headers(headers);
        let mut trackers = self.trackers.write().unwrap();
        trackers.insert(platform.to_string(), tracker);
    }

    pub async fn refresh_if_stale(&self, platform: &str, client: &reqwest::Client) -> Result<(), reqwest::Error> {
        let tracker = self.get(platform);
        tracker.refresh_if_stale(client).await?;
        let mut trackers = self.trackers.write().unwrap();
        trackers.insert(platform.to_string(), tracker);
        Ok(())
    }

    pub fn is_quota_low(&self, platform: &str, threshold: u32) -> bool {
        self.get(platform).is_quota_low(threshold)
    }

    pub fn status(&self, platform: &str) -> QuotaStatus {
        self.get(platform).status()
    }
}

impl Default for PlatformQuotaTracker {
    fn default() -> Self { Self::new() }
}
```

- [x] **Step 3: 修改 `scheduler_loop.rs`**

�?`consumes_github_api` 重命名为 `consumes_platform_api`，添�?platform 参数:
```rust
fn consumes_platform_api(item: &SyncItem, platform: &str) -> bool {
    match item.item_type.as_str() {
        "release" => true,
        _ => item.last_synced_at.is_none(),
    }
}
```

�?`scheduler_tick` 中，�?`state.quota_tracker` 改为 `state.platform_quota`，按 item �?platform 查询:
```rust
let platform = &item.platform; // 需要从 SyncItem �?repo 获取 platform
let quota_low = state.platform_quota.is_quota_low(platform, quota_threshold);
if quota_low && consumes_platform_api(&item, platform) {
    let status = state.platform_quota.status(platform);
    tracing::info!(
        item_id = %item.id,
        platform = %platform,
        remaining = ?status.remaining,
        "Skipping API-consuming task due to low {} API quota", platform
    );
    continue;
}
```

- [x] **Step 4: 验证编译**

Run: `cargo check -p repoharbor-core -p repoharbor-server`
Expected: PASS

- [x] **Step 5: 运行现有测试**

Run: `cargo test --workspace`
Expected: 现有测试通过

- [x] **Step 6: 提交**

```bash
git add crates/core/src/quota.rs crates/server/src/scheduler_loop.rs
git commit -m "feat(platform): add PlatformQuotaTracker, refactor scheduler for multi-platform quota"
```

---

## Task 7: 路径冲突检�?
**Files:**
- Modify: `crates/core/src/paths.rs`
- Modify: `crates/server/src/routes/docks.rs` (or relevant route handler)

**Interfaces:**
- Consumes: `resolve_dest_path` from existing code
- Produces: `PathConflict` struct, `detect_path_conflicts()` function

- [x] **Step 1: �?`paths.rs` 中添加路径冲突检�?*

```rust
#[derive(Debug, Clone, serde::Serialize)]
pub struct PathConflict {
    pub item_id: String,
    pub repo_url: String,
    pub platform: String,
    pub resolved_path: String,
}

pub fn detect_path_conflicts(
    dock: &Dock,
    repos: &[GitRepository],
    items: &[SyncItem],
) -> Vec<PathConflict> {
    let mut path_map: std::collections::HashMap<String, Vec<PathConflict>> = std::collections::HashMap::new();
    for item in items {
        if let Some(repo) = repos.iter().find(|r| r.id == item.repo_id) {
            let path = resolve_dest_path(dock, repo, item);
            let path_str = path.to_string_lossy().replace('\\', "/");
            let conflict = PathConflict {
                item_id: item.id.clone(),
                repo_url: repo.url.clone(),
                platform: repo.platform.clone(),
                resolved_path: path_str.clone(),
            };
            path_map.entry(path_str).or_default().push(conflict);
        }
    }
    path_map.into_values()
        .filter(|group| group.len() > 1)
        .flatten()
        .collect()
}
```

- [x] **Step 2: 在添加仓库和保存 Dock �?handler 中调用冲突检�?*

�?`routes/docks.rs` �?`add_repo_to_dock` handler 中，保存前调�?`detect_path_conflicts()`，冲突时返回错误�?
- [x] **Step 3: 在修�?naming strategy �?handler 中调用冲突检�?*

�?`update_dock` handler 中，�?`naming_strategy` 变更时，�?Dock 内所有仓库执行冲突检测�?
- [x] **Step 4: 在导入配�?handler 中调用冲突检�?*

�?`routes/config.rs` �?`import_config` handler 中，写入数据库前对所�?Dock 执行冲突检测�?
- [x] **Step 5: 编写单元测试**

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Dock, GitRepository, SyncItem};

    #[test]
    fn test_no_conflict_different_hosts() {
        let dock = Dock { id: "d1".into(), name: "test".into(), root_path: "/data".into(), naming_strategy: "{host}/{owner}/{repo}".into(), default_proxy: None, default_sync_frequency: None, scheduler_enabled: true, created_at: "".into() };
        let repo1 = GitRepository { id: "r1".into(), url: "https://github.com/owner/repo".into(), protocol: "https".into(), platform: "github".into(), owner: "owner".into(), repo: "repo".into(), repo_created_at: None, repo_updated_at: None, created_at: "".into() };
        let repo2 = GitRepository { id: "r2".into(), url: "https://gitlab.com/owner/repo".into(), protocol: "https".into(), platform: "gitlab".into(), owner: "owner".into(), repo: "repo".into(), repo_created_at: None, repo_updated_at: None, created_at: "".into() };
        let item1 = SyncItem { id: "i1".into(), repo_id: "r1".into(), dock_id: "d1".into(), item_type: "repo".into(), branch: "".into(), source_path: "".into(), mirror: false, proxy: None, exclude_patterns: vec![], release_filter: None, local_path_override: None, sync_frequency: None, last_status: None, last_synced_at: None, last_commit: None, current_state: "idle".into(), dirty: false, storage_size: 0, created_at: "".into(), updated_at: "".into() };
        let item2 = SyncItem { id: "i2".into(), repo_id: "r2".into(), dock_id: "d1".into(), item_type: "repo".into(), branch: "".into(), source_path: "".into(), mirror: false, proxy: None, exclude_patterns: vec![], release_filter: None, local_path_override: None, sync_frequency: None, last_status: None, last_synced_at: None, last_commit: None, current_state: "idle".into(), dirty: false, storage_size: 0, created_at: "".into(), updated_at: "".into() };
        let conflicts = detect_path_conflicts(&dock, &[repo1, repo2], &[item1, item2]);
        assert!(conflicts.is_empty());
    }

    #[test]
    fn test_conflict_same_path_different_platforms() {
        let dock = Dock { id: "d1".into(), name: "test".into(), root_path: "/data".into(), naming_strategy: "{owner}/{repo}".into(), default_proxy: None, default_sync_frequency: None, scheduler_enabled: true, created_at: "".into() };
        let repo1 = GitRepository { id: "r1".into(), url: "https://github.com/owner/repo".into(), protocol: "https".into(), platform: "github".into(), owner: "owner".into(), repo: "repo".into(), repo_created_at: None, repo_updated_at: None, created_at: "".into() };
        let repo2 = GitRepository { id: "r2".into(), url: "https://gitlab.com/owner/repo".into(), protocol: "https".into(), platform: "gitlab".into(), owner: "owner".into(), repo: "repo".into(), repo_created_at: None, repo_updated_at: None, created_at: "".into() };
        let item1 = SyncItem { id: "i1".into(), repo_id: "r1".into(), dock_id: "d1".into(), item_type: "repo".into(), branch: "".into(), source_path: "".into(), mirror: false, proxy: None, exclude_patterns: vec![], release_filter: None, local_path_override: None, sync_frequency: None, last_status: None, last_synced_at: None, last_commit: None, current_state: "idle".into(), dirty: false, storage_size: 0, created_at: "".into(), updated_at: "".into() };
        let item2 = SyncItem { id: "i2".into(), repo_id: "r2".into(), dock_id: "d1".into(), item_type: "repo".into(), branch: "".into(), source_path: "".into(), mirror: false, proxy: None, exclude_patterns: vec![], release_filter: None, local_path_override: None, sync_frequency: None, last_status: None, last_synced_at: None, last_commit: None, current_state: "idle".into(), dirty: false, storage_size: 0, created_at: "".into(), updated_at: "".into() };
        let conflicts = detect_path_conflicts(&dock, &[repo1, repo2], &[item1, item2]);
        assert_eq!(conflicts.len(), 2);
    }
}
```

- [x] **Step 6: 验证编译和测�?*

Run: `cargo check -p repoharbor-core && cargo test -p repoharbor-core paths`
Expected: PASS

- [x] **Step 7: 提交**

```bash
git add crates/core/src/paths.rs crates/server/src/routes/docks.rs crates/server/src/routes/config.rs
git commit -m "feat(platform): add path conflict detection for cross-platform repos"
```

---

## Task 8: API 路由

**Files:**
- Create: `crates/server/src/routes/platforms.rs`
- Modify: `crates/server/src/routes/mod.rs`
- Modify: `crates/server/src/routes/quota.rs`
- Modify: `crates/server/src/routes/releases.rs`
- Modify: `crates/server/src/state.rs`

**Interfaces:**
- Consumes: `PlatformRegistry`, `PlatformQuotaTracker` from Tasks 1, 6
- Produces: `/api/platforms` route group

- [x] **Step 1: 创建 `routes/platforms.rs`**

实现以下端点:
- `GET /api/platforms` �?返回所有平台及启用状�?- `PUT /api/platforms/:platform/enabled` �?启用/禁用平台
- `GET/PUT/DELETE /api/platforms/:platform/token` �?Token 管理
- `GET /api/platforms/:platform/quota` �?平台配额查询

- [x] **Step 2: 修改 `state.rs`**

�?`quota_tracker: QuotaTracker` 替换�?`platform_quota: PlatformQuotaTracker`，新�?`platform_registry: Arc<PlatformRegistry>` �?`platform_token_repo: Arc<dyn PlatformTokenRepository>`�?
- [x] **Step 3: 修改 `routes/mod.rs`**

注册新路�?
```rust
.route("/api/platforms", get(platforms::list_platforms))
.route("/api/platforms/:platform/enabled", put(platforms::set_platform_enabled))
.route("/api/platforms/:platform/token", get(platforms::get_token).put(platforms::set_token).delete(platforms::delete_token))
.route("/api/platforms/:platform/quota", get(platforms::get_quota))
```
保留 `/api/github/quota` 作为别名�?
- [x] **Step 4: 修改 `routes/quota.rs`**

`get_quota` 改为�?platform 参数查询，或保留为别名转发�?
- [x] **Step 5: 修改 `routes/releases.rs`**

`list_releases` �?`classify` 通过 `PlatformRegistry` 分发到对应平台实现，返回类型�?`Vec<GitHubRelease>` 改为 `Vec<Release>`�?
- [x] **Step 6: 验证编译**

Run: `cargo check -p repoharbor-server`
Expected: PASS

- [x] **Step 7: 提交**

```bash
git add crates/server/src/routes/platforms.rs crates/server/src/routes/mod.rs crates/server/src/routes/quota.rs crates/server/src/routes/releases.rs crates/server/src/state.rs
git commit -m "feat(platform): add platform management API routes, refactor state for multi-platform"
```

---

## Task 9: 前端更新

**Files:**
- Modify: `frontend/src/api.ts`
- Modify: `frontend/src/domain.ts`
- Modify: `frontend/src/components/SettingsView.tsx`
- Modify: `frontend/src/components/RepositoryModal.tsx`
- Modify: `frontend/src/i18n.ts`

- [x] **Step 1: 修改 `domain.ts`**

�?`GitHubRelease`/`GitHubAsset` 改为 `Release`/`ReleaseAsset`:
```typescript
export interface ReleaseAsset { name: string; download_url: string; size: number }
export interface Release { tag_name: string; name: string | null; assets: ReleaseAsset[] }
```
�?`GithubQuota` 改为 `PlatformQuota`:
```typescript
export interface PlatformQuota {
  remaining: number | null; limit: number | null;
  reset_at: string | null; reset_in_secs: number | null;
}
export interface Platform {
  platform: string; enabled: boolean;
}
```

- [x] **Step 2: 修改 `api.ts`**

�?`getGithubQuota` 改为 `getPlatformQuota`:
```typescript
getPlatformQuota: (platform: string) => req<PlatformQuota>(`/platforms/${platform}/quota`),
getPlatforms: () => req<Platform[]>('/platforms'),
setPlatformEnabled: (platform: string, enabled: boolean) => req(`/platforms/${platform}/enabled`, { method: 'PUT', body: JSON.stringify({ enabled }) }),
getPlatformToken: (platform: string) => req<{ configured: boolean }>(`/platforms/${platform}/token`),
setPlatformToken: (platform: string, token: string) => req(`/platforms/${platform}/token`, { method: 'PUT', body: JSON.stringify({ token }) }),
deletePlatformToken: (platform: string) => req(`/platforms/${platform}/token`, { method: 'DELETE' }),
```
�?`listReleases` 返回类型�?`GitHubRelease[]` 改为 `Release[]`�?
- [x] **Step 3: 修改 `SettingsView.tsx`**

配额区域改为遍历已启用平台显示，新增平台启用/禁用开关和 Token 配置输入框�?
- [x] **Step 4: 修改 `RepositoryModal.tsx`**

URL placeholder 改为通用提示（如 `https://github.com/owner/repo �?https://gitlab.com/owner/repo`）�?
- [x] **Step 5: 修改 `i18n.ts`**

�?`githubApiQuota` 改为 `apiQuota`，新增平台管理相关翻�?key�?
- [x] **Step 6: 新增路径冲突提示对话框组�?*

�?API 返回路径冲突错误时显示冲突详情，提供"修改 naming strategy"�?选择其它 Dock"操作入口�?
- [x] **Step 7: 验证前端构建**

Run: `npm run build`
Expected: PASS

- [x] **Step 8: 提交**

```bash
git add frontend/src/
git commit -m "feat(platform): refactor frontend for multi-platform support"
```

---

## Task 10: 构建验证

- [x] **Step 1: 运行全部后端测试**

Run: `cargo test --workspace`
Expected: 所有现有测�?+ 新增测试通过

- [x] **Step 2: 运行 release 构建**

Run: `cargo build --release -p repoharbor-server`
Expected: PASS

- [x] **Step 3: 运行前端构建**

Run: `npm run build`
Expected: PASS

- [x] **Step 4: 运行 platform 模块测试**

Run: `cargo test --workspace platform`
Expected: 所�?platform 模块单元测试通过

- [x] **Step 5: 提交最终验证状�?*

```bash
git add -A
git commit -m "chore: verify build and tests pass for git-platform-abstraction"
```
