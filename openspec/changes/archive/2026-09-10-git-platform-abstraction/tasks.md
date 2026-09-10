## 1. Platform 模块�?trait 定义

- [x] 1.1 创建 `crates/core/src/platform/mod.rs`，定�?`GitPlatform` trait（`fetch_releases`、`fetch_rate_limit`、`update_from_headers`、`parse_url`、`download_asset`、`authenticate` 方法签名），定义统一 `Release` �?`ReleaseAsset` 结构体。验证：`cargo check -p repoharbor-core` 通过
- [x] 1.2 定义 `PlatformRegistry` 结构体，维护 `HashMap<String, Box<dyn GitPlatform>>` 平台注册表，提供 `get(platform) -> &dyn GitPlatform` 方法。验证：单元测试注册和获取平台实�?- [x] 1.3 �?`crates/core/src/lib.rs` 中导�?`platform` 模块。验证：`cargo check -p repoharbor-core` 通过

## 2. GitHub trait 实现（重构现有代码）

- [x] 2.1 创建 `crates/core/src/platform/github.rs`，将 `releases.rs` 中的 `fetch_releases()` 重构�?`GitHubPlatform::fetch_releases()` trait 实现，映�?`GitHubRelease` �?统一 `Release`。同时修�?`filter_releases()` 函数签名，接�?`Vec<Release>` 而非 `Vec<GitHubRelease>`。验证：`cargo check -p repoharbor-core` 通过，现�?`filter_releases` 测试通过
- [x] 2.2 �?`quota.rs` 中的 `refresh_if_stale()` 重构�?`GitHubPlatform::fetch_rate_limit()`，将 `update_from_headers()` 重构�?`GitHubPlatform::update_from_headers()`。验证：单元测试验证 header 解析逻辑正确，`cargo check -p repoharbor-core` 通过
- [x] 2.3 �?`git_repo.rs` 中的 `parse_github_url_parts()` 重构�?`GitHubPlatform::parse_url()` trait 实现。验证：单元测试 `parse_url("https://github.com/owner/repo")` 返回 `Some(("owner", "repo"))`
- [x] 2.4 �?`releases.rs` 中的 `download_asset()` 重构�?`GitHubPlatform::download_asset()` trait 实现。验证：`cargo check -p repoharbor-core` 通过
- [x] 2.5 实现 `GitHubPlatform::authenticate()`，注�?`Authorization: Bearer {token}` 头和 `Accept: application/vnd.github+json` 头。验证：单元测试验证请求头包含正确字�?- [x] 2.6 修改 `releases.rs` �?`extract_owner_repo()` 委托�?`GitHubPlatform::parse_url()`。验证：现有测试通过
- [x] 2.7 修改 `releases.rs` �?`sync_releases()` �?`plan_release_sync()`，将 `GitHubRelease` 类型替换为统一 `Release`，通过 `PlatformRegistry` 分发 `fetch_releases()` 调用。验证：`cargo check -p repoharbor-core` 通过，现�?`sync_releases` 相关测试通过

## 3. GitLab trait 实现

- [x] 3.1 创建 `crates/core/src/platform/gitlab.rs`，实�?`GitLabPlatform` 结构体。实�?`parse_url()`，支�?`gitlab.com` 和自建实例域名。验证：单元测试 `parse_url("https://gitlab.com/owner/repo")` 返回 `Some(("owner", "repo"))`，自建实例域名匹�?- [x] 3.2 实现 `GitLabPlatform::fetch_releases()`，请�?`{base_url}/api/v4/projects/{url_encoded_owner/repo}/releases`，映�?GitLab 响应 �?统一 `Release`。验证：单元测试 mock GitLab API 响应解析正确
- [x] 3.3 实现 `GitLabPlatform::fetch_rate_limit()`（返回当前缓存状态，GitLab 无独立限流端点）�?`GitLabPlatform::update_from_headers()`，解�?GitLab `RateLimit-*` headers。验证：单元测试解析 header 正确
- [x] 3.4 实现 `GitLabPlatform::download_asset()` �?`authenticate()`（`PRIVATE-TOKEN` 头和 `Accept: application/json` 头）。验证：`cargo check -p repoharbor-core` 通过

## 4. 平台认证管理

- [x] 4.1 创建数据库迁�?`m20260909_platform_tokens.rs`，新�?`platform_tokens` 表（`platform` TEXT PK, `token` TEXT, `updated_at` TEXT）。验证：`cargo test -p repoharbor-core` 数据库迁移测试通过
- [x] 4.2 创建 `crates/core/src/db/entity/platform_token.rs` Entity �?`crates/core/src/db/repository/platform_token.rs` Repository trait（get、upsert、delete）。验证：`cargo check -p repoharbor-core` 通过
- [x] 4.3 实现 Token 注入 git clone URL：修�?`crates/core/src/git.rs` �?`clone_shallow()`，从 platform_tokens 获取 Token 并注�?URL `https://{token}@{host}/{path}`。验证：单元测试验证 URL 注入正确
- [x] 4.4 修改 `AppState` 持有 `PlatformRegistry` �?`platform_tokens` repository，供 API 调用时获�?Token。验证：`cargo check -p repoharbor-server` 通过

## 5. 平台检测与启用/禁用

- [x] 5.1 创建 `crates/core/src/platform/detection.rs`，实�?`detect_platform(url, settings) -> Result<String>`，按 github.com �?gitlab.com �?自建实例域名优先级匹配。验证：单元测试覆盖 GitHub、GitLab、自建实例、未识别 URL
- [x] 5.2 修改 `crates/core/src/db/repository/git_repo.rs` �?`create()`，用 `detect_platform()` 替换 `parse_github_url_parts()`，设置正确的 `platform` 字段。验证：单元测试创建 GitLab 仓库�?platform �?"gitlab"
- [x] 5.3 修改 `crates/core/src/config.rs` �?`validate_config()`，用 `detect_platform()` 替换 `starts_with("https://github.com/")` 校验。验证：单元测试接受 GitLab URL，拒绝未启用平台 URL
- [x] 5.4 修改 `crates/core/src/paths.rs` �?`resolve_dest_path()`，将 `unwrap_or("github.com")` 改为�?URL 提取 host，无默认回退。验证：单元测试验证�?GitHub URL �?host 提取
- [x] 5.5 实现平台启用/禁用设置的存储：�?settings 表中支持 `platform_gitlab_enabled` 键（布尔值），通过 `get_setting()` / `set_setting()` 读写。验证：单元测试验证设置读写正确
- [x] 5.6 实现自建实例域名配置的存储：�?settings 表中支持 `platform_gitlab_instances` 键（JSON 数组），通过 `get_setting()` / `set_setting()` 读写。验证：单元测试验证 JSON 序列�?反序列化正确

## 6. 多平台限流管�?
- [x] 6.1 创建 `PlatformQuotaTracker`，内部维�?`HashMap<String, QuotaTracker>`。提�?`get(platform) -> &QuotaTracker`、`update_from_headers(platform, headers)` �?`refresh_if_stale(platform, client)` 方法。验证：单元测试验证多平台独立配额跟踪、`cargo check -p repoharbor-core` 通过
- [x] 6.2 修改 `crates/server/src/scheduler_loop.rs`，将 `consumes_github_api()` 改为 `consumes_platform_api(item, platform)`，按仓库 platform 查找对应 QuotaTracker。日志格式改�?平台 {platform} 配额不足，跳过同步项 X，预�?N 分钟后恢�?。验证：`cargo check -p repoharbor-server` 通过
- [x] 6.3 修改 `crates/core/src/task_manager.rs` �?`with_backoff_retry()`，按仓库 platform 查找对应 QuotaTracker �?reset_at。验证：单元测试验证�?platform 查找 reset_at 行为正确

## 7. 路径冲突检�?
- [x] 7.1 �?`crates/core/src/paths.rs` 新增 `detect_path_conflicts(dock, repos, items) -> Vec<PathConflict>` 函数，检测同 Dock 内所有仓库解析路径冲突。验证：单元测试覆盖冲突和无冲突场景
- [x] 7.2 修改 `crates/server/src/routes/` 中添加仓库和保存 Dock �?handler，调�?`detect_path_conflicts()`，冲突时返回错误。验证：集成测试验证冲突时返回错误信�?- [x] 7.3 修改 Dock naming strategy 更新 handler，当用户修改 naming strategy 时调�?`detect_path_conflicts()` 检测新策略是否产生冲突。验证：单元测试验证 naming strategy 变更后的冲突检�?- [x] 7.4 修改配置导入 handler，导入配置时调用 `detect_path_conflicts()` 检测冲突，冲突时拒绝导入并返回冲突详情。验证：单元测试验证导入时的冲突检�?
## 8. API 路由

- [x] 8.1 新增 `crates/server/src/routes/platforms.rs`，实�?`GET /api/platforms`、`PUT /api/platforms/{platform}/enabled`、`GET/PUT/DELETE /api/platforms/{platform}/token`、`GET /api/platforms/{platform}/quota`。验证：`cargo check -p repoharbor-server` 通过，集成测试验证端点可访问
- [x] 8.2 修改 `routes/mod.rs` 注册新路由，保留 `/api/github/quota` 作为别名路由转发�?`/api/platforms/github/quota`。验证：`cargo check -p repoharbor-server` 通过
- [x] 8.3 修改 `routes/quota.rs` �?`get_quota()` 改为�?platform 参数查询。验证：集成测试验证�?platform 参数返回正确配额
- [x] 8.4 修改 `routes/releases.rs` �?`list_releases()` �?`classify()` 通过 PlatformRegistry 分发到对应平台实现，返回类型�?`Vec<GitHubRelease>` 改为 `Vec<Release>`。验证：`cargo check -p repoharbor-server` 通过，集成测试验证多平台分发

## 9. 前端更新

- [x] 9.1 修改 `frontend/src/api.ts`，将 `getGithubQuota` 改为 `getPlatformQuota(platform)`，新�?`getPlatforms()`、`setPlatformEnabled()`、`getPlatformToken()`、`setPlatformToken()`、`deletePlatformToken()` API 调用。修�?`listReleases` 返回类型�?`GitHubRelease[]` 改为 `Release[]`。验证：`npm run build` 通过
- [x] 9.2 修改 `frontend/src/domain.ts`，将 `GitHubRelease`/`GitHubAsset` 改为 `Release`/`ReleaseAsset`，将 `GithubQuota` 改为 `PlatformQuota`，新�?`Platform` 接口。验证：`npm run build` 通过
- [x] 9.3 修改 `frontend/src/components/SettingsView.tsx`，配额区域改为遍历已启用平台显示，新增平台启�?禁用开关和 Token 配置输入框。验证：`npm run build` 通过
- [x] 9.4 修改 `frontend/src/components/RepositoryModal.tsx`，URL placeholder 改为通用提示，添加平台自动识别提示。验证：`npm run build` 通过
- [x] 9.5 修改 `frontend/src/i18n.ts`，将 `githubApiQuota` 改为 `apiQuota`，新增平台管理相关翻译。验证：`npm run build` 通过
- [x] 9.6 新增前端路径冲突提示对话框组件，�?API 返回路径冲突错误时显示冲突详情（仓库名、冲突路径），提�?修改 naming strategy"�?选择其它 Dock"操作入口。验证：`npm run build` 通过

## 10. 构建验证

- [x] 10.1 运行 `cargo test --workspace`，验证所有现有测试通过（GitHub 行为无回归）
- [x] 10.2 运行 `cargo build --release -p repoharbor-server`，验�?release 构建成功
- [x] 10.3 运行 `npm run build`，验证前端构建成�?- [x] 10.4 运行 `cargo test --workspace` 验证新增�?platform 模块单元测试全部通过

## 11. Verify-fail fixes

- [x] 11.1 Fix C1: Wire token injection into sync/clone flow. sync.rs prepare_source fetches token from platform_token_repo and passes to clone_shallow. Verify: cargo test -p repoharbor-core passes, new test covers token injection path
- [x] 11.2 Fix C2: PlatformQuotaTracker race condition. Replace get()+update_from_headers() read-then-write with entry().or_default() or hold write lock for read-modify-write. Verify: cargo test -p repoharbor-core passes, existing tests unbroken
- [x] 11.3 Fix I1: PlatformQuotaTracker::refresh_if_stale delegates to QuotaTracker::refresh_if_stale which hits GitHub URL. Change to accept PlatformRegistry and call platform_impl.fetch_rate_limit(). Verify: cargo test -p repoharbor-core passes
- [x] 11.4 Fix I2: set_platform_enabled persists state. Use settings table to store platform_{name}_enabled key. list_platforms reads actual state. Verify: cargo test -p repoharbor-server passes, new test covers enable/disable
- [x] 11.5 Fix I3: releases.rs list_releases and classify use PlatformRegistry dispatch. Look up repo platform field and dispatch to correct platform impl. Verify: cargo test -p repoharbor-server passes
- [x] 11.6 Fix I5: GitLabPlatform::download_asset injects authentication. Accept token parameter, use authenticate() to inject PRIVATE-TOKEN header. Verify: cargo test -p repoharbor-core passes

## 12. Verify-fail round 2 fixes

- [x] 12.1 Fix C1+C2+C3: Wire token injection and PlatformRegistry dispatch into core sync path. fetch_releases trait method accepts token param and calls authenticate(). sync_releases and plan_release_sync use PlatformRegistry dispatch instead of hardcoding GitHubPlatform. download_asset_internal in sync_releases passes auth headers. Verify: cargo test --workspace passes, new test covers token injection in fetch_releases
- [x] 12.2 Fix I1+I2: Self-hosted GitLab instance support. Load configured GitLab instances from settings and register each with correct base_url in PlatformRegistry. detect_platform called with gitlab_instances from settings in config.rs and git_repo.rs. Verify: cargo test --workspace passes, new test covers self-hosted instance detection
- [x] 12.3 Fix I3: GitLab fetch_rate_limit makes API call. Make HEAD request to {base_url}/api/v4/projects and parse Ratelimit-* headers instead of returning cached state. Verify: cargo test -p repoharbor-core passes, new test covers GitLab quota refresh
- [x] 12.4 Fix I4: Platform validation in API routes. Validate platform parameter against PlatformRegistry in set_platform_enabled, set_token, delete_token. Return 404 for unknown platforms. Verify: cargo test -p repoharbor-server passes, new test covers 404 for unknown platform

## 13. Verify-fail round 3 fixes

- [x] 13.1 Fix I1: Releases API endpoints pass token to fetch_releases. In crates/server/src/routes/releases.rs, list_releases and classify handlers fetch the platform token from platform_token_repo and pass it as the token parameter to platform.fetch_releases() instead of passing None. Verify: cargo test -p repoharbor-server passes, new test verifies token is passed
- [x] 13.2 Fix I2: GitLab release assets populate size field. In crates/core/src/platform/gitlab.rs fetch_releases, map the GitLab asset size field from the API response instead of defaulting to 0. GitLab API returns assets.links[].size directly. Verify: cargo test -p repoharbor-core passes, new test verifies size is populated from GitLab API response
- [x] 13.3 Fix W1: extract_base_url preserves original URL scheme. In crates/core/src/platform/detection.rs, extract_base_url should detect http:// vs https:// from the input URL instead of always forcing https://. Verify: cargo test -p repoharbor-core passes, new test covers http:// URL
- [x] 13.4 Fix W2: GitLab fetch_releases handles 429/403 rate limit responses. In crates/core/src/platform/gitlab.rs fetch_releases, check response status for 429/403 and update quota from headers before returning an error. Verify: cargo test -p repoharbor-core passes, new test covers 429 response handling
- [x] 13.5 Fix W3: get_quota endpoint validates platform parameter. In crates/server/src/routes/platforms.rs get_quota handler, add platform validation against PlatformRegistry like the other endpoints. Verify: cargo test -p repoharbor-server passes, new test covers 404 for unknown platform in get_quota
