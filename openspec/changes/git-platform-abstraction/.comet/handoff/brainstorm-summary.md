# Brainstorm Summary

- Change: git-platform-abstraction
- Date: 2026-09-09

## 确认的技术方案

### 1. GitPlatform trait 方法签名

trait 方法 `fetch_releases` 接收 `&QuotaTracker` 参数，在方法内部调用 `self.update_from_headers(quota_tracker, headers)` 更新配额。`QuotaTracker` 新增 `update_state()` 方法支持平台无关的状态更新。

```rust
#[async_trait]
pub trait GitPlatform: Send + Sync {
    async fn fetch_releases(&self, owner: &str, repo: &str, proxy: Option<&str>, 
        quota_tracker: &QuotaTracker) -> Result<Vec<Release>, SyncError>;
    async fn fetch_rate_limit(&self, client: &reqwest::Client, 
        quota_tracker: &QuotaTracker) -> Result<QuotaStatus, reqwest::Error>;
    fn update_from_headers(&self, quota_tracker: &QuotaTracker, headers: &HeaderMap);
    fn parse_url(&self, url: &str) -> Option<(String, String)>;
    async fn download_asset(&self, url: &str, dest: &Path, proxy: Option<&str>) 
        -> Result<(), SyncError>;
    fn authenticate(&self, builder: reqwest::RequestBuilder, token: &str) 
        -> reqwest::RequestBuilder;
}
```

### 2. QuotaTracker 重构 + PlatformQuotaTracker

- `QuotaTracker` 新增 `update_state(remaining, limit, reset_at)` 方法（平台无关）
- 保留 `update_from_headers(&HeaderMap)` 作为 GitHub 专用便捷方法
- `PlatformQuotaTracker` 包装 `HashMap<String, QuotaTracker>`，提供 `get()`、`update_from_headers()`、`refresh_if_stale()`
- `AppState.quota_tracker` → `AppState.platform_quota: PlatformQuotaTracker`

### 3. GitLab clone URL 修正 (Spec Patch)

GitLab PAT 要求 `oauth2` 用户名：`https://oauth2:{token}@{host}/{path}.git`。GitHub 使用 `https://{token}@{host}/{path}.git`。需修改 `platform-auth/spec.md`。

### 4. URL 解析 + PlatformRegistry

- 使用 `reqwest::Url`（已有依赖）替代手动字符串分割
- `PlatformRegistry` 在 `AppState::new()` 中创建，注册 GitHub 和 GitLab 实现
- `detect_platform()` 按 github.com → gitlab.com → 自建实例域名优先级匹配

### 5. 测试策略

- 单元测试：每个平台实现的 parse_url、update_from_headers、authenticate
- 集成测试：PlatformRegistry 注册和分发，detect_platform() 覆盖所有路径
- 回归测试：现有 305 个测试保持通过
- 前端：npm run build 验证类型正确性

## 关键取舍与风险

- trait 方法签名包含 `&QuotaTracker` 参数 — 可接受的轻度耦合，配额更新是 API 调用的自然副作用
- GitLab 无独立限流查询端点 — `fetch_rate_limit()` 返回缓存状态，被动更新
- Token 明文存储 — 与 `llm_api_key` 一致，后续可统一加密
- 向后兼容 — 保留 `/api/github/quota` 别名路由

## 测试策略

单元测试 + 集成测试 + 回归测试 + 前端 build 验证

## Spec Patch

修改 `specs/platform-auth/spec.md` 中 "Token 注入 git clone" 的 scenario，区分 GitHub (`{token}@`) 和 GitLab (`oauth2:{token}@`) 的 URL 格式。
