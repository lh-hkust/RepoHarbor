## 1. Platform 模块与 trait 定义

- [ ] 1.1 创建 `crates/core/src/platform/mod.rs`，定义 `GitPlatform` trait（`fetch_releases`、`fetch_rate_limit`、`update_from_headers`、`parse_url`、`download_asset`、`authenticate` 方法签名），定义统一 `Release` 和 `ReleaseAsset` 结构体。验证：`cargo check -p repoharbor-core` 通过
- [ ] 1.2 定义 `PlatformRegistry` 结构体，维护 `HashMap<String, Box<dyn GitPlatform>>` 平台注册表，提供 `get(platform) -> &dyn GitPlatform` 方法。验证：单元测试注册和获取平台实现
- [ ] 1.3 在 `crates/core/src/lib.rs` 中导出 `platform` 模块。验证：`cargo check -p repoharbor-core` 通过

## 2. GitHub trait 实现（重构现有代码）

- [ ] 2.1 创建 `crates/core/src/platform/github.rs`，将 `releases.rs` 中的 `fetch_releases()` 重构为 `GitHubPlatform::fetch_releases()` trait 实现，映射 `GitHubRelease` → 统一 `Release`。同时修改 `filter_releases()` 函数签名，接受 `Vec<Release>` 而非 `Vec<GitHubRelease>`。验证：`cargo check -p repoharbor-core` 通过，现有 `filter_releases` 测试通过
- [ ] 2.2 将 `quota.rs` 中的 `refresh_if_stale()` 重构为 `GitHubPlatform::fetch_rate_limit()`，将 `update_from_headers()` 重构为 `GitHubPlatform::update_from_headers()`。验证：单元测试验证 header 解析逻辑正确，`cargo check -p repoharbor-core` 通过
- [ ] 2.3 将 `git_repo.rs` 中的 `parse_github_url_parts()` 重构为 `GitHubPlatform::parse_url()` trait 实现。验证：单元测试 `parse_url("https://github.com/owner/repo")` 返回 `Some(("owner", "repo"))`
- [ ] 2.4 将 `releases.rs` 中的 `download_asset()` 重构为 `GitHubPlatform::download_asset()` trait 实现。验证：`cargo check -p repoharbor-core` 通过
- [ ] 2.5 实现 `GitHubPlatform::authenticate()`，注入 `Authorization: Bearer {token}` 头和 `Accept: application/vnd.github+json` 头。验证：单元测试验证请求头包含正确字段
- [ ] 2.6 修改 `releases.rs` 中 `extract_owner_repo()` 委托给 `GitHubPlatform::parse_url()`。验证：现有测试通过
- [ ] 2.7 修改 `releases.rs` 中 `sync_releases()` 和 `plan_release_sync()`，将 `GitHubRelease` 类型替换为统一 `Release`，通过 `PlatformRegistry` 分发 `fetch_releases()` 调用。验证：`cargo check -p repoharbor-core` 通过，现有 `sync_releases` 相关测试通过

## 3. GitLab trait 实现

- [ ] 3.1 创建 `crates/core/src/platform/gitlab.rs`，实现 `GitLabPlatform` 结构体。实现 `parse_url()`，支持 `gitlab.com` 和自建实例域名。验证：单元测试 `parse_url("https://gitlab.com/owner/repo")` 返回 `Some(("owner", "repo"))`，自建实例域名匹配
- [ ] 3.2 实现 `GitLabPlatform::fetch_releases()`，请求 `{base_url}/api/v4/projects/{url_encoded_owner/repo}/releases`，映射 GitLab 响应 → 统一 `Release`。验证：单元测试 mock GitLab API 响应解析正确
- [ ] 3.3 实现 `GitLabPlatform::fetch_rate_limit()`（返回当前缓存状态，GitLab 无独立限流端点）和 `GitLabPlatform::update_from_headers()`，解析 GitLab `RateLimit-*` headers。验证：单元测试解析 header 正确
- [ ] 3.4 实现 `GitLabPlatform::download_asset()` 和 `authenticate()`（`PRIVATE-TOKEN` 头和 `Accept: application/json` 头）。验证：`cargo check -p repoharbor-core` 通过

## 4. 平台认证管理

- [ ] 4.1 创建数据库迁移 `m20260909_platform_tokens.rs`，新增 `platform_tokens` 表（`platform` TEXT PK, `token` TEXT, `updated_at` TEXT）。验证：`cargo test -p repoharbor-core` 数据库迁移测试通过
- [ ] 4.2 创建 `crates/core/src/db/entity/platform_token.rs` Entity 和 `crates/core/src/db/repository/platform_token.rs` Repository trait（get、upsert、delete）。验证：`cargo check -p repoharbor-core` 通过
- [ ] 4.3 实现 Token 注入 git clone URL：修改 `crates/core/src/git.rs` 的 `clone_shallow()`，从 platform_tokens 获取 Token 并注入 URL `https://{token}@{host}/{path}`。验证：单元测试验证 URL 注入正确
- [ ] 4.4 修改 `AppState` 持有 `PlatformRegistry` 和 `platform_tokens` repository，供 API 调用时获取 Token。验证：`cargo check -p repoharbor-server` 通过

## 5. 平台检测与启用/禁用

- [ ] 5.1 创建 `crates/core/src/platform/detection.rs`，实现 `detect_platform(url, settings) -> Result<String>`，按 github.com → gitlab.com → 自建实例域名优先级匹配。验证：单元测试覆盖 GitHub、GitLab、自建实例、未识别 URL
- [ ] 5.2 修改 `crates/core/src/db/repository/git_repo.rs` 的 `create()`，用 `detect_platform()` 替换 `parse_github_url_parts()`，设置正确的 `platform` 字段。验证：单元测试创建 GitLab 仓库时 platform 为 "gitlab"
- [ ] 5.3 修改 `crates/core/src/config.rs` 的 `validate_config()`，用 `detect_platform()` 替换 `starts_with("https://github.com/")` 校验。验证：单元测试接受 GitLab URL，拒绝未启用平台 URL
- [ ] 5.4 修改 `crates/core/src/paths.rs` 的 `resolve_dest_path()`，将 `unwrap_or("github.com")` 改为从 URL 提取 host，无默认回退。验证：单元测试验证非 GitHub URL 的 host 提取
- [ ] 5.5 实现平台启用/禁用设置的存储：在 settings 表中支持 `platform_gitlab_enabled` 键（布尔值），通过 `get_setting()` / `set_setting()` 读写。验证：单元测试验证设置读写正确
- [ ] 5.6 实现自建实例域名配置的存储：在 settings 表中支持 `platform_gitlab_instances` 键（JSON 数组），通过 `get_setting()` / `set_setting()` 读写。验证：单元测试验证 JSON 序列化/反序列化正确

## 6. 多平台限流管理

- [ ] 6.1 创建 `PlatformQuotaTracker`，内部维护 `HashMap<String, QuotaTracker>`。提供 `get(platform) -> &QuotaTracker`、`update_from_headers(platform, headers)` 和 `refresh_if_stale(platform, client)` 方法。验证：单元测试验证多平台独立配额跟踪、`cargo check -p repoharbor-core` 通过
- [ ] 6.2 修改 `crates/server/src/scheduler_loop.rs`，将 `consumes_github_api()` 改为 `consumes_platform_api(item, platform)`，按仓库 platform 查找对应 QuotaTracker。日志格式改为"平台 {platform} 配额不足，跳过同步项 X，预计 N 分钟后恢复"。验证：`cargo check -p repoharbor-server` 通过
- [ ] 6.3 修改 `crates/core/src/task_manager.rs` 的 `with_backoff_retry()`，按仓库 platform 查找对应 QuotaTracker 的 reset_at。验证：单元测试验证按 platform 查找 reset_at 行为正确

## 7. 路径冲突检测

- [ ] 7.1 在 `crates/core/src/paths.rs` 新增 `detect_path_conflicts(dock, repos, items) -> Vec<PathConflict>` 函数，检测同 Dock 内所有仓库解析路径冲突。验证：单元测试覆盖冲突和无冲突场景
- [ ] 7.2 修改 `crates/server/src/routes/` 中添加仓库和保存 Dock 的 handler，调用 `detect_path_conflicts()`，冲突时返回错误。验证：集成测试验证冲突时返回错误信息
- [ ] 7.3 修改 Dock naming strategy 更新 handler，当用户修改 naming strategy 时调用 `detect_path_conflicts()` 检测新策略是否产生冲突。验证：单元测试验证 naming strategy 变更后的冲突检测
- [ ] 7.4 修改配置导入 handler，导入配置时调用 `detect_path_conflicts()` 检测冲突，冲突时拒绝导入并返回冲突详情。验证：单元测试验证导入时的冲突检测

## 8. API 路由

- [ ] 8.1 新增 `crates/server/src/routes/platforms.rs`，实现 `GET /api/platforms`、`PUT /api/platforms/{platform}/enabled`、`GET/PUT/DELETE /api/platforms/{platform}/token`、`GET /api/platforms/{platform}/quota`。验证：`cargo check -p repoharbor-server` 通过，集成测试验证端点可访问
- [ ] 8.2 修改 `routes/mod.rs` 注册新路由，保留 `/api/github/quota` 作为别名路由转发到 `/api/platforms/github/quota`。验证：`cargo check -p repoharbor-server` 通过
- [ ] 8.3 修改 `routes/quota.rs` 的 `get_quota()` 改为按 platform 参数查询。验证：集成测试验证按 platform 参数返回正确配额
- [ ] 8.4 修改 `routes/releases.rs` 的 `list_releases()` 和 `classify()` 通过 PlatformRegistry 分发到对应平台实现，返回类型从 `Vec<GitHubRelease>` 改为 `Vec<Release>`。验证：`cargo check -p repoharbor-server` 通过，集成测试验证多平台分发

## 9. 前端更新

- [ ] 9.1 修改 `frontend/src/api.ts`，将 `getGithubQuota` 改为 `getPlatformQuota(platform)`，新增 `getPlatforms()`、`setPlatformEnabled()`、`getPlatformToken()`、`setPlatformToken()`、`deletePlatformToken()` API 调用。修改 `listReleases` 返回类型从 `GitHubRelease[]` 改为 `Release[]`。验证：`npm run build` 通过
- [ ] 9.2 修改 `frontend/src/domain.ts`，将 `GitHubRelease`/`GitHubAsset` 改为 `Release`/`ReleaseAsset`，将 `GithubQuota` 改为 `PlatformQuota`，新增 `Platform` 接口。验证：`npm run build` 通过
- [ ] 9.3 修改 `frontend/src/components/SettingsView.tsx`，配额区域改为遍历已启用平台显示，新增平台启用/禁用开关和 Token 配置输入框。验证：`npm run build` 通过
- [ ] 9.4 修改 `frontend/src/components/RepositoryModal.tsx`，URL placeholder 改为通用提示，添加平台自动识别提示。验证：`npm run build` 通过
- [ ] 9.5 修改 `frontend/src/i18n.ts`，将 `githubApiQuota` 改为 `apiQuota`，新增平台管理相关翻译。验证：`npm run build` 通过
- [ ] 9.6 新增前端路径冲突提示对话框组件，当 API 返回路径冲突错误时显示冲突详情（仓库名、冲突路径），提供"修改 naming strategy"和"选择其它 Dock"操作入口。验证：`npm run build` 通过

## 10. 构建验证

- [ ] 10.1 运行 `cargo test --workspace`，验证所有现有测试通过（GitHub 行为无回归）
- [ ] 10.2 运行 `cargo build --release -p repoharbor-server`，验证 release 构建成功
- [ ] 10.3 运行 `npm run build`，验证前端构建成功
- [ ] 10.4 运行 `cargo test --workspace` 验证新增的 platform 模块单元测试全部通过
