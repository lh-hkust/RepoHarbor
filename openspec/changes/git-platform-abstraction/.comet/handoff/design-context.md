# Comet Design Handoff

- Change: git-platform-abstraction
- Phase: design
- Mode: compact
- Context hash: f35b2383ac5c5d1a55c7b2dade42701616740d0fcb69ac247ea31274d306c14d

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/git-platform-abstraction/proposal.md

- Source: openspec/changes/git-platform-abstraction/proposal.md
- Lines: 1-40
- SHA256: d08b47d2d149d37ce121fe9b237ae825320e8bf7d065d59410bfb02aaef9fc9a

```md
## Why

RepoHarbor 当前所有 Git 平台交互（API 调用、URL 解析、限流管理、Release 获取）均硬编码到 GitHub，无法支持 GitLab 等其他平台。数据库中已存在 `platform` 字段但从未用于平台分发。用户需要将非 GitHub 平台的仓库加入 Dock 进行镜像，当前 config 校验直接拒绝非 GitHub URL。

## What Changes

- 定义 `GitPlatform` trait 统一抽象层，屏蔽各 Git 平台 API 差异（fetch_releases、fetch_rate_limit、parse_url、download_asset、authenticate）
- 重构现有 GitHub API 调用为 trait 实现（releases.rs、quota.rs、git_repo.rs）
- 新增 GitLab 平台实现（支持 gitlab.com 及自建实例）
- 新增平台认证管理：每平台一个 API Token，存入数据库，用于 API 调用和私有仓库 git clone
- 从仓库 URL 自动识别 Git 平台（支持 github.com、gitlab.com、自建 GitLab 实例）
- 各平台 API 限流配额独立管理（不同平台不同 header 格式和限额）
- 本地路径冲突检测：同 Dock 内不同平台但 owner/repo 相同的仓库，若路径策略导致本地路径相同，阻断保存并提示用户
- **BREAKING**: `config.rs` URL 校验从仅接受 `https://github.com/` 改为接受所有已启用平台的 URL
- **BREAKING**: API 路由 `/api/github/quota` 改为 `/api/platforms/{platform}/quota`
- **BREAKING**: 前端 `getGithubQuota` 改为 `getPlatformQuota(platform)`

## Capabilities

### New Capabilities

- `git-platform-trait`: GitPlatform trait 统一接口定义，包含 fetch_releases、fetch_rate_limit、parse_url、download_asset、authenticate 等方法，GitHub 和 GitLab 为首批实现
- `platform-auth`: 每平台 API Token 存储与管理，Token 存入数据库，支持注入 API 请求头和 git clone credentials
- `platform-detection`: 从仓库 URL 自动识别 Git 平台，支持平台启用/禁用开关，用户按需开启平台并配置认证信息
- `path-conflict-detection`: 同 Dock 内跨平台本地路径冲突检测，当不同平台但 owner/repo 相同的仓库在路径策略下产生相同本地路径时，阻断保存并引导用户

### Modified Capabilities

- `rate-limit-status-query`: 从仅支持 GitHub 限流查询改为多平台限流查询，各平台独立配额
- `api-quota-aware-scheduling`: 从仅检查 GitHub API 配额改为检查当前仓库所属平台的 API 配额
- `config-management`: URL 校验从仅接受 GitHub 改为接受所有已启用平台的 URL 格式

## Impact

- **crates/core/**: 新增 `platform/` 模块（trait 定义 + GitHub/GitLab 实现），重构 `releases.rs`、`quota.rs`、`git_repo.rs`、`config.rs`、`paths.rs`
- **crates/server/**: 重构 `scheduler_loop.rs`、`routes/quota.rs`、`routes/releases.rs`，新增平台管理路由
- **crates/core/src/db/**: 新增 platform_tokens 表，修改 git_repositories 默认值
- **frontend/**: 重构 quota 组件、settings 平台配置 UI、repository modal URL placeholder
- **数据库迁移**: 新增 platform_tokens 表，修改 git_repositories 默认值
- **依赖**: 可能新增 `url` crate 用于 URL 解析

```

## openspec/changes/git-platform-abstraction/design.md

- Source: openspec/changes/git-platform-abstraction/design.md
- Lines: 1-101
- SHA256: a34d50f1d594c08f8567366f5102f1b418b4f8a237c25259557b2776e6991546

[TRUNCATED]

```md
## Context

当前代码库中所有 Git 平台交互硬编码到 GitHub（29 处），包括 API URL、URL 解析、限流 header 格式、数据模型等。数据库 `git_repositories` 表已有 `platform` 字段但始终默认为 `"github"` 且从未用于平台分发。`config.rs` 中的 URL 校验直接拒绝非 GitHub URL。需要引入 trait 抽象层，重构 GitHub 实现并新增 GitLab 实现。

## Goals / Non-Goals

**Goals:**
- 定义 `GitPlatform` trait 统一接口，屏蔽平台 API 差异
- 重构 GitHub 代码为 trait 实现，保持行为不变
- 新增 GitLab 平台实现（支持 gitlab.com 和自建实例）
- 每平台 Token 存储与注入（API 调用 + git clone）
- URL 自动识别平台
- 各平台限流独立管理
- 路径冲突检测

**Non-Goals:**
- 不实现 Gitee、Bitbucket、Gitea（架构预留，后续扩展只需实现 trait）
- 不实现 OAuth 设备流等复杂认证（仅 API Token）
- 不修改 git clone 本身的行为（仅注入 Token 到 URL）
- 不重构前端框架（仅修改 API 调用和数据模型）

## Decisions

### 1. trait 定义位置：crates/core/src/platform/mod.rs

将 trait 定义和所有平台实现放在 `crates/core/src/platform/` 模块下：
- `mod.rs`：trait 定义 + 平台注册表
- `github.rs`：GitHub 实现（重构自 `releases.rs`、`quota.rs`）
- `gitlab.rs`：GitLab 实现

**备选方案**：放在独立 crate `crates/platform/`。**否决原因**：增加编译复杂度，且平台实现依赖 core 的 `SyncError`、`QuotaTracker` 等类型，放独立 crate 需要反向依赖或提取公共类型，不划算。

### 2. 统一数据模型 vs 平台特定模型

定义平台无关的 `Release` 和 `ReleaseAsset` 结构体，替代 `GitHubRelease` 和 `GitHubAsset`：
- `Release { tag_name, name, assets: Vec<ReleaseAsset> }`
- `ReleaseAsset { name, download_url, size }`

各平台实现负责将 API 响应映射为统一模型。`GitHubRelease.browser_download_url` → `ReleaseAsset.download_url`，GitLab `assets.links[].direct_asset_url` → `ReleaseAsset.download_url`。

各平台 `Accept` header 差异：GitHub 使用 `Accept: application/vnd.github+json`，GitLab 使用 `Accept: application/json`。各平台实现负责设置正确的 `Accept` header。

### 3. 限流管理：每平台独立配额跟踪

当前 `QuotaTracker` 是全局单例。改为 `PlatformQuotaTracker`，内部维护 `HashMap<String, QuotaTracker>`（key 为平台名），各平台独立跟踪。调度器检查配额时按仓库的 `platform` 字段查找对应 `QuotaTracker`。`PlatformQuotaTracker` 提供 `get(platform)`、`update_from_headers(platform, headers)` 和 `refresh_if_stale(platform, client)` 方法。

trait 定义两个限流相关方法：
- `fetch_rate_limit(client) -> QuotaStatus`：主动查询限流端点（GitHub: `api.github.com/rate_limit`，GitLab: 无独立端点，返回当前缓存状态）
- `update_from_headers(headers)`：从任意 API 响应 headers 解析限流信息（GitHub: `x-ratelimit-*`，GitLab: `RateLimit-*`）

**备选方案**：保持全局单例但增加平台字段。**否决原因**：不同平台限额差异大（GitHub 60/h 无认证 5000/h 有认证，GitLab 不同的限额），混在一起容易误判。

**GitLab 限流刷新**：GitLab 无独立限流查询端点（类似 `api.github.com/rate_limit`），`fetch_rate_limit()` 返回当前缓存状态。配额数据通过 `update_from_headers()` 在每次 API 响应中被动更新。`Quota data stale` 场景下，GitLab 平台触发一次轻量 API 调用（如 `GET /api/v4/projects`）获取 headers。

### 4. Token 存储：明文存入 SQLite

Token 明文存入 `platform_tokens` 表。**备选方案**：AES 加密存储。**否决原因**：加密密钥需要管理（存配置文件=明文，存系统密钥库=平台依赖），当前项目 `llm_api_key` 也是明文存 SQLite，保持一致性。后续可统一加密。

### 5. URL 识别策略

URL 识别规则（按优先级）：
1. `github.com` → GitHub
2. `gitlab.com` → GitLab
3. 匹配已配置的自建实例域名 → 对应平台
4. 不匹配 → 返回错误

自建实例域名存储在 settings 表中，key 为 `platform_gitlab_instances`，值为 JSON 数组 `["gitlab.example.com", "gitlab.company.local"]`。

### 6. GitLab project ID 处理

GitLab API 使用 URL 编码的 `owner/repo` 作为 project ID（如 `owner%2Frepo`），无需额外 API 调用获取数字 ID。这简化了实现。

### 7. 路径冲突检测位置

在 `crates/core/src/paths.rs` 的 `resolve_dest_path` 函数附近新增 `detect_path_conflicts(dock, repos, items) -> Vec<PathConflict>` 函数。在 API 层（`routes`）调用此函数进行检测。

### 8. API 路由重构

- 新增 `/api/platforms` 路由组：`GET /api/platforms`、`PUT /api/platforms/{platform}/enabled`、`GET/PUT/DELETE /api/platforms/{platform}/token`、`GET /api/platforms/{platform}/quota`
- 保留 `/api/github/quota` 作为向后兼容别名，内部重定向到 `/api/platforms/github/quota`

```

Full source: openspec/changes/git-platform-abstraction/design.md

## openspec/changes/git-platform-abstraction/tasks.md

- Source: openspec/changes/git-platform-abstraction/tasks.md
- Lines: 1-74
- SHA256: 9153676fc2507b3020d063a34b2b362f242f1f41e7d884e9258c8a806a6ad8fd

```md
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

```

## openspec/changes/git-platform-abstraction/specs/api-quota-aware-scheduling/spec.md

- Source: openspec/changes/git-platform-abstraction/specs/api-quota-aware-scheduling/spec.md
- Lines: 1-70
- SHA256: c15d51ea5ad979e5cf6e8e81a1964896f267f9d1c53621a937094b655b38a43c

```md
## Purpose

在同步调度中实现多平台 API 配额感知，根据仓库所属平台的 API 配额状态决定是否提交同步任务，避免超出平台 API 限流配额。

## MODIFIED Requirements

### Requirement: Quota-aware task gating

调度器 SHALL 在提交 API 消耗型同步任务前检查当前任务所属平台的 API 配额状态。当该平台剩余配额低于阈值时，调度器 SHALL 跳过该任务，不提交到 TaskManager。不同平台的配额独立检查，一个平台配额不足不影响其他平台的任务调度。

#### Scenario: Quota sufficient allows task submission

- **WHEN** 调度器 tick 触发
- **AND** 某同步项的 `should_sync_now()` 返回 true
- **AND** 该同步项所属平台的 API 剩余配额 >= 配额阈值（默认 5）
- **THEN** 调度器正常提交该同步项的任务

#### Scenario: Quota low skips release sync

- **WHEN** 调度器 tick 触发
- **AND** 某 release 类型同步项的 `should_sync_now()` 返回 true
- **AND** 该同步项所属平台的 API 剩余配额 < 配额阈值
- **THEN** 调度器跳过该同步项，不提交任务
- **AND** 在日志中记录跳过原因（平台配额不足）

#### Scenario: Quota low skips repo sync that needs API

- **WHEN** 调度器 tick 触发
- **AND** 某同步项需要平台 API 调用（如首次 clone 需要探测仓库）
- **AND** 该同步项所属平台的 API 剩余配额 < 配额阈值
- **THEN** 调度器跳过该同步项

#### Scenario: Quota low allows non-API sync

- **WHEN** 调度器 tick 触发
- **AND** 某同步项的同步操作不消耗平台 API 配额（如已有本地缓存的 git pull）
- **AND** 该同步项所属平台的 API 剩余配额 < 配额阈值
- **THEN** 调度器正常提交该同步项的任务

#### Scenario: Cross-platform independent quota

- **WHEN** GitHub 平台配额不足
- **AND** GitLab 平台配额充足
- **AND** 有一个 GitLab 仓库的同步项需要 API 调用
- **THEN** 调度器正常提交 GitLab 仓库的同步任务
- **AND** GitHub 仓库的同步任务被跳过

### Requirement: Quota threshold configuration

系统 SHALL 支持配置配额阈值，当剩余配额低于该值时触发配额门控。默认阈值为 5。阈值 SHALL 对所有平台统一生效。

#### Scenario: Default threshold

- **WHEN** 系统启动且未配置配额阈值
- **THEN** 配额阈值为 5

#### Scenario: Custom threshold via settings

- **WHEN** 用户通过 `PUT /api/settings` 设置 `api_quota_threshold` 为 10
- **THEN** 调度器在任一平台剩余配额 < 10 时跳过该平台 API 消耗型任务

### Requirement: Quota recovery time awareness

调度器 SHALL 在配额不足时记录配额恢复时间，并在日志中提示预计恢复时刻。

#### Scenario: Log recovery time on skip

- **WHEN** 调度器因配额不足跳过任务
- **AND** 该平台配额状态中包含 `reset_at` 时间戳
- **THEN** 日志记录"平台 {platform} 配额不足，跳过同步项 X，预计 N 分钟后恢复"

```

## openspec/changes/git-platform-abstraction/specs/config-management/spec.md

- Source: openspec/changes/git-platform-abstraction/specs/config-management/spec.md
- Lines: 1-40
- SHA256: e17b653f2c90390adc0d6c73e4c44663b1ab76b685a5f31f3e7e08d0119c5b53

```md
## MODIFIED Requirements

### Requirement: Config validation

系统 SHALL 在导入或更新配置时执行全面验证，包括路径存在性、URL 格式、分支/路径一致性、目标名称合法性和目标路径唯一性。URL 格式校验 SHALL 接受所有已启用平台的 URL，不再仅限 `https://github.com/`。

#### Scenario: Invalid source URL

- **WHEN** 配置中某同步项的 sourceUrl 属于未启用的平台
- **THEN** 系统拒绝该配置并返回验证错误"平台 {platform} 未启用"
- **WHEN** 配置中某同步项的 sourceUrl 不匹配任何已启用平台的域名
- **THEN** 系统拒绝该配置并返回验证错误"无法识别的 Git 平台"

#### Scenario: GitHub URL accepted

- **WHEN** 配置中某同步项的 sourceUrl 为 `https://github.com/owner/repo`
- **AND** GitHub 平台已启用
- **THEN** 系统接受该配置

#### Scenario: GitLab URL accepted

- **WHEN** 配置中某同步项的 sourceUrl 为 `https://gitlab.com/owner/repo`
- **AND** GitLab 平台已启用
- **THEN** 系统接受该配置

#### Scenario: Branch and sourcePath consistency

- **WHEN** 同步项的 sourceUrl 是仓库 URL（无 /tree/ 路径）
- **AND** branch 或 sourcePath 不为空
- **THEN** 系统返回验证错误，要求 branch 和 sourcePath 与 sourceUrl 一致

#### Scenario: Duplicate destination path

- **WHEN** 两个目标解析到相同的本地路径
- **THEN** 系统返回验证错误

#### Scenario: Multiple direct destinations

- **WHEN** 一个同步项有多个 mode 为 direct 的目标
- **THEN** 系统返回验证错误，要求仅一个 direct 目标

```

## openspec/changes/git-platform-abstraction/specs/git-platform-trait/spec.md

- Source: openspec/changes/git-platform-abstraction/specs/git-platform-trait/spec.md
- Lines: 1-104
- SHA256: 2d3a315398668cd36e12a6dd52bc770a736644026a6a8ee4dc38f3f4a19dcf5e

[TRUNCATED]

```md
## Purpose

定义 Git 平台统一接口抽象层，屏蔽 GitHub、GitLab 等不同 Git 平台的 API 差异，使上层调用方通过统一 trait 获取 Release、限流信息、解析 URL 和下载资产，后续扩展新平台只需实现 trait。

## ADDED Requirements

### Requirement: GitPlatform trait 统一接口

系统 SHALL 定义 `GitPlatform` trait，包含以下方法签名：
- `fetch_releases(owner, repo, proxy, quota_tracker) -> Vec<Release>`
- `fetch_rate_limit(client) -> QuotaStatus`
- `update_from_headers(headers) -> ()`
- `parse_url(url) -> Option<(owner, repo)>`
- `download_asset(url, dest, proxy) -> Result`
- `authenticate(request_builder, token) -> request_builder`

`fetch_rate_limit` 主动查询限流端点（GitHub 有独立端点，GitLab 无独立端点时返回缓存状态）。`update_from_headers` 从任意 API 响应 headers 被动解析限流信息。每个方法 SHALL 屏蔽平台特定细节，调用方无需关心底层是 GitHub 还是 GitLab。

#### Scenario: 通过 trait 获取 GitHub Release

- **WHEN** 调用方需要获取 `owner/repo` 的 Release 列表
- **AND** 仓库平台为 GitHub
- **THEN** 系统通过 `GitPlatform::fetch_releases()` 获取 Release 列表
- **AND** 返回统一的 `Release` 结构体（不包含 GitHub 特有字段名）

#### Scenario: 通过 trait 获取 GitLab Release

- **WHEN** 调用方需要获取 `owner/repo` 的 Release 列表
- **AND** 仓库平台为 GitLab
- **THEN** 系统通过相同的 `GitPlatform::fetch_releases()` 方法获取 Release 列表
- **AND** 返回相同的统一 `Release` 结构体

#### Scenario: 通过 trait 解析不同平台 URL

- **WHEN** 调用方传入 `https://github.com/owner/repo`
- **THEN** `parse_url()` 返回 `Some(("owner", "repo"))`
- **WHEN** 调用方传入 `https://gitlab.com/owner/repo`
- **THEN** `parse_url()` 返回 `Some(("owner", "repo"))`
- **WHEN** 调用方传入 `https://gitlab.example.com/owner/repo`（自建实例）
- **THEN** `parse_url()` 返回 `Some(("owner", "repo"))`

### Requirement: 统一 Release 数据模型

系统 SHALL 定义平台无关的 `Release` 和 `ReleaseAsset` 结构体，替代当前 `GitHubRelease` 和 `GitHubAsset`。

#### Scenario: GitHub Release 映射为统一模型

- **WHEN** GitHub API 返回 `GitHubRelease`（含 `tag_name`、`assets[].browser_download_url`）
- **THEN** 系统映射为统一 `Release`（含 `tag_name`、`assets[].download_url`）

#### Scenario: GitLab Release 映射为统一模型

- **WHEN** GitLab API 返回 Release（含 `tag_name`、`assets.links[].direct_asset_url`）
- **THEN** 系统映射为统一 `Release`（含 `tag_name`、`assets[].download_url`）

### Requirement: 平台分发与注册

系统 SHALL 维护平台注册表，根据仓库的 `platform` 字段选择对应的 `GitPlatform` trait 实现。未识别的平台 SHALL 返回错误而非回退到 GitHub。

#### Scenario: 根据平台字段选择实现

- **WHEN** 仓库的 `platform` 字段为 `"github"`
- **THEN** 系统选择 GitHub 平台实现
- **WHEN** 仓库的 `platform` 字段为 `"gitlab"`
- **THEN** 系统选择 GitLab 平台实现

#### Scenario: 未识别平台报错

- **WHEN** 仓库的 `platform` 字段为 `"unknown"` 或未启用平台的标识
- **THEN** 系统返回错误，不回退到 GitHub

### Requirement: GitHub 平台实现

系统 SHALL 提供 GitHub 平台的 `GitPlatform` trait 实现，重构现有 `releases.rs`、`quota.rs` 中的直接 API 调用。

#### Scenario: GitHub Release 获取行为不变

- **WHEN** 通过 trait 调用 GitHub 实现的 `fetch_releases()`
- **THEN** 行为与重构前的 `fetch_releases()` 一致
- **AND** 请求 `api.github.com/repos/{owner}/{repo}/releases`

```

Full source: openspec/changes/git-platform-abstraction/specs/git-platform-trait/spec.md

## openspec/changes/git-platform-abstraction/specs/path-conflict-detection/spec.md

- Source: openspec/changes/git-platform-abstraction/specs/path-conflict-detection/spec.md
- Lines: 1-70
- SHA256: 4057dd934d64b5c149c30df9e452386acf8fd66cf40b519d86e7fd92d9d1732d

```md
## Purpose

检测同 Dock 内不同 Git 平台但 owner/repo 相同的仓库在路径策略下是否产生相同的本地路径，冲突时阻断保存并引导用户选择其它 Dock 或修改路径策略。

## ADDED Requirements

### Requirement: 路径冲突检测

系统 SHALL 在添加仓库到 Dock 或保存 Dock 配置时，检测同 Dock 内所有仓库的解析路径是否冲突。当两个仓库来自不同平台但 owner/repo 相同，且 Dock 的路径策略（naming strategy）导致解析后本地路径相同时，系统 SHALL 阻断保存。

#### Scenario: 不同平台相同 owner/repo 路径冲突

- **WHEN** Dock 中已有仓库 `https://github.com/owner/repo`
- **AND** 用户尝试添加 `https://gitlab.com/owner/repo` 到同一 Dock
- **AND** Dock 的 naming strategy 为 `{host}/{owner}/{repo}`
- **THEN** 两个仓库解析路径分别为 `github.com/owner/repo` 和 `gitlab.com/owner/repo`
- **AND** 路径不冲突，允许添加

#### Scenario: 路径策略导致冲突

- **WHEN** Dock 中已有仓库 `https://github.com/owner/repo`
- **AND** 用户尝试添加 `https://gitlab.com/owner/repo` 到同一 Dock
- **AND** Dock 的 naming strategy 为 `{owner}/{repo}`（不含 `{host}`）
- **THEN** 两个仓库解析路径均为 `owner/repo`
- **AND** 系统阻断保存，返回冲突错误

#### Scenario: 同平台相同仓库不触发冲突

- **WHEN** Dock 中已有仓库 `https://github.com/owner/repo`
- **AND** 用户尝试添加相同的 `https://github.com/owner/repo`
- **THEN** 系统返回"仓库已存在"错误，不触发路径冲突检测

### Requirement: 冲突提示与引导

系统 SHALL 在路径冲突时返回详细的冲突信息，包含冲突的仓库名称、平台、解析路径，并引导用户选择其它 Dock 或修改 naming strategy 加入 `{host}` 变量。

#### Scenario: 冲突错误信息

- **WHEN** 路径冲突被检测到
- **THEN** 系统返回错误信息，包含：
  - 冲突仓库列表（平台、URL、解析路径）
  - 建议操作：修改 naming strategy 加入 `{host}` 变量，或选择其它 Dock

#### Scenario: 前端冲突提示

- **WHEN** 前端收到路径冲突错误
- **THEN** 显示冲突详情对话框
- **AND** 提供"修改 naming strategy"和"选择其它 Dock"两个操作入口

### Requirement: 冲突检测时机

系统 SHALL 在以下时机执行路径冲突检测：添加仓库到 Dock 时、修改 Dock naming strategy 时、导入配置时。

#### Scenario: 添加仓库时检测

- **WHEN** 用户通过 API 添加仓库到 Dock
- **THEN** 系统在保存前执行路径冲突检测
- **AND** 如有冲突，阻断保存并返回错误

#### Scenario: 修改 naming strategy 时检测

- **WHEN** 用户修改 Dock 的 naming strategy
- **THEN** 系统在保存前对 Dock 内所有已有仓库执行路径冲突检测
- **AND** 如有冲突，阻断保存并返回错误

#### Scenario: 导入配置时检测

- **WHEN** 用户导入配置文件
- **THEN** 系统在写入数据库前对所有 Dock 执行路径冲突检测
- **AND** 如有冲突，拒绝导入并返回所有冲突详情

```

## openspec/changes/git-platform-abstraction/specs/platform-auth/spec.md

- Source: openspec/changes/git-platform-abstraction/specs/platform-auth/spec.md
- Lines: 1-88
- SHA256: 805bb2c91b98213eed9709e82bc8c77965ef45efc54021b0d0db7222d0e79366

[TRUNCATED]

```md
## Purpose

提供每平台 API Token 的存储、检索和注入能力，使 API 调用和 git clone 操作能携带认证信息，支持私有仓库的访问。

## ADDED Requirements

### Requirement: 平台 Token 存储

系统 SHALL 在数据库中存储每个已启用平台的 API Token，每个平台一个 Token。Token SHALL 存储在独立的 `platform_tokens` 表中，包含 `platform`、`token`、`updated_at` 字段。

#### Scenario: 存储 GitHub Token

- **WHEN** 用户通过 API 设置 GitHub 平台的 Token
- **THEN** 系统在 `platform_tokens` 表中 upsert 记录 `{platform: "github", token: "ghp_xxx", updated_at: now}`

#### Scenario: 存储 GitLab Token

- **WHEN** 用户通过 API 设置 GitLab 平台的 Token
- **THEN** 系统在 `platform_tokens` 表中 upsert 记录 `{platform: "gitlab", token: "glpat-xxx", updated_at: now}`

#### Scenario: Token 不存在时返回 null

- **WHEN** 查询某平台的 Token 但该平台未配置 Token
- **THEN** 系统返回 `None`，不报错

### Requirement: Token 注入 API 请求

系统 SHALL 在调用平台 API 时自动注入 Token 认证头。GitHub 使用 `Authorization: Bearer {token}`，GitLab 使用 `PRIVATE-TOKEN: {token}`。

#### Scenario: GitHub API 请求携带 Token

- **WHEN** 系统调用 GitHub API 且已配置 GitHub Token
- **THEN** 请求头包含 `Authorization: Bearer {token}`
- **AND** 请求头包含 `User-Agent: RepoHarbor`

#### Scenario: GitLab API 请求携带 Token

- **WHEN** 系统调用 GitLab API 且已配置 GitLab Token
- **THEN** 请求头包含 `PRIVATE-TOKEN: {token}`

#### Scenario: 未配置 Token 时仍可访问公开仓库

- **WHEN** 系统调用平台 API 但未配置该平台 Token
- **THEN** 请求不携带认证头
- **AND** 仅能访问公开仓库的数据

### Requirement: Token 注入 git clone

系统 SHALL 在执行 git clone 时将 Token 注入仓库 URL，支持私有仓库克隆。不同平台的 Token 注入格式不同：GitHub 使用 `https://{token}@{host}/{owner}/{repo}.git`，GitLab 使用 `https://oauth2:{token}@{host}/{owner}/{repo}.git`（GitLab PAT 要求 `oauth2` 作为用户名）。

#### Scenario: GitHub 私有仓库 clone

- **WHEN** 用户添加一个 GitHub 私有仓库且已配置 GitHub Token
- **AND** 执行 git clone
- **THEN** 系统将 Token 注入 URL：`https://{token}@github.com/{owner}/{repo}.git`
- **AND** clone 成功完成

#### Scenario: GitLab 私有仓库 clone

- **WHEN** 用户添加一个 GitLab 私有仓库且已配置 GitLab Token
- **AND** 执行 git clone
- **THEN** 系统将 Token 注入 URL：`https://oauth2:{token}@gitlab.com/{owner}/{repo}.git`
- **AND** clone 成功完成

#### Scenario: 公开仓库 clone 不注入 Token

- **WHEN** 执行 git clone 且未配置平台 Token
- **THEN** 系统使用原始 URL 执行 clone
- **AND** 仅能 clone 公开仓库

### Requirement: Token 管理 API

系统 SHALL 提供 API 端点管理平台 Token：`PUT /api/platforms/{platform}/token` 设置 Token，`GET /api/platforms/{platform}/token` 查询 Token 状态（仅返回是否已配置，不返回明文 Token），`DELETE /api/platforms/{platform}/token` 删除 Token。

#### Scenario: 设置 Token

- **WHEN** 客户端发送 `PUT /api/platforms/github/token` body 为 `{"token": "ghp_xxx"}`
- **THEN** 系统存储 Token 并返回成功

#### Scenario: 查询 Token 状态

```

Full source: openspec/changes/git-platform-abstraction/specs/platform-auth/spec.md

## openspec/changes/git-platform-abstraction/specs/platform-detection/spec.md

- Source: openspec/changes/git-platform-abstraction/specs/platform-detection/spec.md
- Lines: 1-91
- SHA256: 3cbbb7bd4409f2d753003c523f69ef20d954a18000415a6af41ccc28638e9f44

[TRUNCATED]

```md
## Purpose

从仓库 URL 自动识别 Git 平台（GitHub、GitLab 及自建实例），支持平台启用/禁用开关，用户按需开启平台并配置认证信息。

## ADDED Requirements

### Requirement: URL 自动识别平台

系统 SHALL 从仓库 URL 自动识别 Git 平台。识别规则：`github.com` → GitHub，`gitlab.com` → GitLab，其他域名按已启用平台的自建实例匹配。

#### Scenario: 识别 GitHub URL

- **WHEN** 用户输入 `https://github.com/owner/repo`
- **THEN** 系统识别平台为 `github`，解析出 `owner=owner, repo=repo`

#### Scenario: 识别 GitLab URL

- **WHEN** 用户输入 `https://gitlab.com/owner/repo`
- **THEN** 系统识别平台为 `gitlab`，解析出 `owner=owner, repo=repo`

#### Scenario: 识别自建 GitLab 实例

- **WHEN** 用户输入 `https://gitlab.example.com/owner/repo`
- **AND** 平台设置中已启用 GitLab 自建实例，配置了实例域名 `gitlab.example.com`
- **THEN** 系统识别平台为 `gitlab`，解析出 `owner=owner, repo=repo`

#### Scenario: 未识别平台报错

- **WHEN** 用户输入 `https://unknown-git.com/owner/repo`
- **AND** 该域名不匹配任何已启用平台
- **THEN** 系统返回错误"无法识别的 Git 平台，请先启用对应平台"

### Requirement: 平台启用/禁用开关

系统 SHALL 支持通过 API 和设置界面启用/禁用 Git 平台。GitHub 默认启用，GitLab 默认禁用。禁用的平台 SHALL 拒绝添加该平台的仓库。

#### Scenario: 启用 GitLab 平台

- **WHEN** 用户在设置中启用 GitLab 平台
- **THEN** 系统记录 `platform_gitlab_enabled = true`
- **AND** 后续可添加 `gitlab.com` 仓库

#### Scenario: 禁用平台后拒绝添加仓库

- **WHEN** GitLab 平台已禁用
- **AND** 用户尝试添加 `https://gitlab.com/owner/repo`
- **THEN** 系统拒绝并返回错误"GitLab 平台未启用，请先在设置中启用"

#### Scenario: 禁用平台不影响已有仓库

- **WHEN** 用户禁用 GitLab 平台
- **AND** Dock 中已存在 GitLab 仓库
- **THEN** 已有仓库不受影响，继续正常同步
- **AND** 仅阻止新增 GitLab 仓库

### Requirement: 平台管理 API

系统 SHALL 提供平台管理 API：`GET /api/platforms` 返回所有平台及其启用状态，`PUT /api/platforms/{platform}/enabled` 启用/禁用平台，`GET /api/platforms/{platform}/quota` 查询平台限流状态。

#### Scenario: 查询所有平台状态

- **WHEN** 客户端发送 `GET /api/platforms`
- **THEN** 系统返回 `[{platform: "github", enabled: true}, {platform: "gitlab", enabled: false}]`

#### Scenario: 启用平台

- **WHEN** 客户端发送 `PUT /api/platforms/gitlab/enabled` body 为 `{"enabled": true}`
- **THEN** 系统启用 GitLab 平台并返回成功

#### Scenario: 查询平台限流

- **WHEN** 客户端发送 `GET /api/platforms/github/quota`
- **THEN** 系统返回 GitHub 平台的配额状态
- **WHEN** 客户端发送 `GET /api/platforms/gitlab/quota`
- **THEN** 系统返回 GitLab 平台的配额状态

### Requirement: 自建平台实例配置

系统 SHALL 支持配置自建 Git 平台实例的域名，用于 URL 识别和 API base URL 推导。


```

Full source: openspec/changes/git-platform-abstraction/specs/platform-detection/spec.md

## openspec/changes/git-platform-abstraction/specs/rate-limit-status-query/spec.md

- Source: openspec/changes/git-platform-abstraction/specs/rate-limit-status-query/spec.md
- Lines: 1-85
- SHA256: 98531cb287ea028a3125264406f24deac374d8e0a15308ff9b6e403f8430dadd

[TRUNCATED]

```md
## Purpose

提供多平台 Git API 限流配额状态查询能力，支持 GitHub 和 GitLab 等平台的 API 配额监控、主动追踪和前端展示。

## MODIFIED Requirements

### Requirement: Quota status API endpoint

系统 SHALL 提供 `GET /api/platforms/{platform}/quota` 端点，返回指定平台的 API 配额状态。`{platform}` 为 `github` 或 `gitlab`。系统 SHALL 保留 `GET /api/github/quota` 作为向后兼容的别名，内部转发到 `GET /api/platforms/github/quota`。

#### Scenario: Query quota status

- **WHEN** 客户端发送 `GET /api/platforms/github/quota`
- **THEN** 系统返回 `{ "remaining": N, "limit": M, "reset_at": "2026-09-05T12:00:00Z", "reset_in_secs": N }`
- **AND** `remaining` 为当前 GitHub 剩余配额数
- **AND** `limit` 为配额上限
- **AND** `reset_at` 为配额恢复时间（UTC ISO 8601）
- **AND** `reset_in_secs` 为距离恢复的秒数

#### Scenario: Query GitLab quota status

- **WHEN** 客户端发送 `GET /api/platforms/gitlab/quota`
- **THEN** 系统返回 GitLab 平台的配额状态
- **AND** 返回格式与 GitHub 一致

#### Scenario: No quota data available

- **WHEN** 客户端发送 `GET /api/platforms/{platform}/quota`
- **AND** 系统尚未从任何该平台 API 响应中获取配额信息
- **THEN** 系统返回 `{ "remaining": null, "limit": null, "reset_at": null, "reset_in_secs": null }`

#### Scenario: Quota data stale

- **WHEN** 客户端发送 `GET /api/platforms/{platform}/quota`
- **AND** 该平台配额数据已过期（`reset_at` 已过去）
- **THEN** 系统返回 `{ "remaining": null, "limit": null, "reset_at": null, "reset_in_secs": null }`
- **AND** 同时触发一次轻量 API 调用刷新该平台配额状态

### Requirement: Proactive quota tracking

系统 SHALL 在每次平台 API 响应（无论成功或失败）中解析对应平台的 rate limit headers，更新该平台的配额状态。不同平台使用不同的 header 格式：GitHub 使用 `x-ratelimit-*` 小写头，GitLab 使用 `RateLimit-*` 头。

#### Scenario: Parse headers on successful response

- **WHEN** GitHub API 实现的 `fetch_releases()` 收到 HTTP 200 响应
- **THEN** 系统解析 `x-ratelimit-limit`、`x-ratelimit-remaining`、`x-ratelimit-reset` headers
- **AND** 更新 GitHub 平台的配额状态
- **WHEN** GitLab API 实现的 `fetch_releases()` 收到 HTTP 200 响应
- **THEN** 系统解析 `RateLimit-Limit`、`RateLimit-Remaining`、`RateLimit-Reset` headers
- **AND** 更新 GitLab 平台的配额状态

#### Scenario: Parse headers on error response

- **WHEN** 平台 API 实现收到 HTTP 403 或 429 响应
- **THEN** 系统解析对应平台的 rate limit headers 并更新该平台配额状态
- **AND** 即使请求失败也更新配额信息

#### Scenario: Missing headers handled gracefully

- **WHEN** 平台 API 响应不包含 rate limit headers
- **THEN** 系统保持该平台当前配额状态不变
- **AND** 不报错

### Requirement: Frontend quota status display

前端 SHALL 在设置页面显示所有已启用平台的 API 配额状态，每个平台独立显示。

#### Scenario: Display quota in settings

- **WHEN** 用户打开设置页面
- **THEN** 设置页面显示"API 配额"区域
- **AND** 每个已启用平台显示独立的配额信息（剩余配额/配额上限）
- **AND** 显示配额恢复倒计时

#### Scenario: Quota low warning

- **WHEN** 某平台剩余配额低于阈值
- **THEN** 该平台配额显示区域使用警告样式（黄色或红色）
- **AND** 显示"配额不足"提示


```

Full source: openspec/changes/git-platform-abstraction/specs/rate-limit-status-query/spec.md
