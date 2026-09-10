---
comet_change: git-platform-abstraction
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-10-git-platform-abstraction
status: final
---

# Design Doc: Git 平台层抽象

## 1. GitPlatform trait 架构

### 1.1 trait 定义

```rust
#[async_trait]
pub trait GitPlatform: Send + Sync {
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
    ) -> Result<QuotaStatus, reqwest::Error>;

    fn update_from_headers(
        &self,
        quota_tracker: &QuotaTracker,
        headers: &HeaderMap,
    );

    fn parse_url(&self, url: &str) -> Option<(String, String)>;

    async fn download_asset(
        &self,
        url: &str,
        dest: &Path,
        proxy: Option<&str>,
    ) -> Result<(), SyncError>;

    fn authenticate(
        &self,
        builder: reqwest::RequestBuilder,
        token: &str,
    ) -> reqwest::RequestBuilder;
}
```

**设计理由**: `fetch_releases` 接收 `&QuotaTracker` 参数，在方法内部调用 `self.update_from_headers(quota_tracker, headers)` 更新配额。这保持了与当前代码模式的一致性（当前 `fetch_releases` 直接调用 `quota_tracker.update_from_headers()`），同时将平台特定的 header 解析逻辑封装在各平台实现中。

### 1.2 统一数据模型

```rust
pub struct Release {
    pub tag_name: String,
    pub name: Option<String>,
    pub assets: Vec<ReleaseAsset>,
}

pub struct ReleaseAsset {
    pub name: String,
    pub download_url: String,
    pub size: u64,
}
```

替代当前的 `GitHubRelease` 和 `GitHubAsset`。各平台实现负责 API 响应到统一模型的映射。

### 1.3 PlatformRegistry

```rust
pub struct PlatformRegistry {
    platforms: HashMap<String, Box<dyn GitPlatform>>,
}

impl PlatformRegistry {
    pub fn new() -> Self;
    pub fn register(&mut self, name: &str, platform: Box<dyn GitPlatform>);
    pub fn get(&self, name: &str) -> Option<&dyn GitPlatform>;
}
```

在 `AppState::new()` 中初始化，注册 `GitHubPlatform` 和 `GitLabPlatform`。

## 2. QuotaTracker 重构

### 2.1 QuotaTracker 变更

新增 `update_state()` 方法支持平台无关的状态更新：

```rust
impl QuotaTracker {
    // 新增：平台无关的状态更新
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

    // 保留：GitHub 专用便捷方法（内部调用 update_state）
    pub fn update_from_headers(&self, headers: &HeaderMap) {
        let remaining = headers.get("x-ratelimit-remaining")...;
        let limit = headers.get("x-ratelimit-limit")...;
        let reset_at = headers.get("x-ratelimit-reset")...;
        self.update_state(remaining, limit, reset_at);
    }

    // 保留不变：status(), is_quota_low(), get_reset_at(), is_stale(), refresh_if_stale()
}
```

### 2.2 PlatformQuotaTracker

```rust
pub struct PlatformQuotaTracker {
    trackers: HashMap<String, QuotaTracker>,
}

impl PlatformQuotaTracker {
    pub fn new() -> Self;
    pub fn get(&self, platform: &str) -> Option<&QuotaTracker>;
    pub fn get_or_create(&mut self, platform: &str) -> &QuotaTracker;
    pub fn update_from_headers(&self, platform: &str, headers: &HeaderMap, 
        platform_impl: &dyn GitPlatform);
    pub async fn refresh_if_stale(&self, platform: &str, client: &reqwest::Client,
        platform_impl: &dyn GitPlatform);
}
```

### 2.3 AppState 变更

```rust
// Before:
pub struct AppState {
    pub quota_tracker: QuotaTracker,
    ...
}

// After:
pub struct AppState {
    pub platform_quota: PlatformQuotaTracker,
    pub platform_registry: PlatformRegistry,
    ...
}
```

### 2.4 Scheduler loop 变更

```rust
// Before:
fn consumes_github_api(item: &SyncItem) -> bool { ... }
let quota_low = state.quota_tracker.is_quota_low(quota_threshold);

// After:
fn consumes_platform_api(item: &SyncItem) -> bool { ... }  // same logic, renamed
let quota_low = state.platform_quota
    .get(&item.platform)
    .map_or(false, |qt| qt.is_quota_low(quota_threshold));
```

## 3. GitHub 平台实现

`GitHubPlatform` 重构自现有 `releases.rs` 和 `quota.rs` 代码：

- `fetch_releases`: 请求 `api.github.com/repos/{owner}/{repo}/releases`，映射 `GitHubRelease` → `Release`，调用 `self.update_from_headers(quota_tracker, resp.headers())`
- `fetch_rate_limit`: 请求 `api.github.com/rate_limit`，调用 `self.update_from_headers()`
- `update_from_headers`: 调用 `quota_tracker.update_from_headers(headers)`（现有 GitHub 专用方法）
- `parse_url`: 使用 `reqwest::Url::parse()` 解析，验证 host 为 `github.com`，提取 owner/repo
- `authenticate`: 注入 `Authorization: Bearer {token}` 和 `Accept: application/vnd.github+json`
- `download_asset`: 从 `releases.rs` 迁移现有 `download_asset()` 逻辑

## 4. GitLab 平台实现

`GitLabPlatform` 新增实现：

- `fetch_releases`: 请求 `{base_url}/api/v4/projects/{url_encoded_owner%2Frepo}/releases`，映射 GitLab 响应 → `Release`
- `fetch_rate_limit`: 返回当前缓存状态（GitLab 无独立限流端点），`Quota data stale` 时触发 `GET /api/v4/projects` 获取 headers
- `update_from_headers`: 解析 `RateLimit-Limit`、`RateLimit-Remaining`、`RateLimit-Reset` headers，调用 `quota_tracker.update_state()`
- `parse_url`: 使用 `reqwest::Url::parse()` 解析，验证 host 为 `gitlab.com` 或自建实例域名
- `authenticate`: 注入 `PRIVATE-TOKEN: {token}` 和 `Accept: application/json`
- `download_asset`: 使用 `authenticate()` 构建请求下载资产

### GitLab clone URL 格式

GitLab PAT 要求 `oauth2` 用户名：
- GitHub: `https://{token}@github.com/owner/repo.git`
- GitLab: `https://oauth2:{token}@gitlab.com/owner/repo.git`

## 5. 平台检测

`detect_platform(url, settings) -> Result<String>`:

1. `reqwest::Url::parse(url)` 提取 host
2. `github.com` → `"github"`
3. `gitlab.com` → `"gitlab"`
4. 匹配 settings 中 `platform_gitlab_instances` JSON 数组 → `"gitlab"`
5. 不匹配 → `Err("无法识别的 Git 平台")`

## 6. 路径冲突检测

`detect_path_conflicts(dock, repos, items) -> Vec<PathConflict>`:

```rust
pub struct PathConflict {
    pub repo1_url: String,
    pub repo2_url: String,
    pub repo1_platform: String,
    pub repo2_platform: String,
    pub resolved_path: String,
}
```

算法：
1. 遍历 Dock 内所有仓库
2. 对每个仓库调用 `resolve_dest_path()` 计算解析路径
3. 按 resolved_path 分组
4. 同路径下有不同平台但相同 owner/repo 的仓库 → 冲突

调用时机：添加仓库、修改 naming strategy、导入配置。

## 7. 测试策略

| 层级 | 覆盖范围 | 验证方式 |
|------|---------|---------|
| 单元测试 | parse_url、update_from_headers、authenticate | mock headers/URL |
| 集成测试 | PlatformRegistry 分发、detect_platform、路径冲突 | 测试模块 |
| 回归测试 | fetch_releases、sync_releases、filter_releases | 现有 305 个测试 |
| 前端 | 类型正确性 | npm run build |
| 构建 | release 编译 | cargo build --release |

## 8. 风险与缓解

| 风险 | 缓解措施 |
|------|---------|
| GitHub 行为回归 | 保持 API URL 和 header 解析逻辑一致，现有测试验证 |
| GitLab API 兼容性 | 使用 v4 稳定端点，mock 测试覆盖 |
| Token 安全 | 明文存储与 llm_api_key 一致，API 不返回明文 |
| 路径冲突性能 | 仅添加/修改时检测，Dock 内仓库数 <100 |
| 向后兼容 | 保留 /api/github/quota 别名路由 |
