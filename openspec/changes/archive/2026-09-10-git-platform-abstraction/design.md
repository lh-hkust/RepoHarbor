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

## Risks / Trade-offs

- **GitHub 行为回归风险** → 重构 GitHub 代码为 trait 实现时可能引入行为变化。**缓解**：保持 GitHub 实现的 API URL 和 header 解析逻辑与原代码一致，通过现有测试验证。
- **GitLab API 兼容性** → GitLab 不同版本 API 响应格式可能不同。**缓解**：使用 GitLab API v4 稳定端点，测试覆盖 gitlab.com 和一个自建实例。
- **Token 安全** → 明文存储 Token 有泄露风险。**缓解**：Token 不包含在配置导出中（与 `llm_api_key` 一致），API 查询仅返回 `configured: true/false`。
- **路径冲突检测性能** → 大量仓库时检测开销。**缓解**：仅在添加/修改时检测，不同步时检测。Dock 内仓库数量通常有限（<100）。
- **向后兼容** → `/api/github/quota` 路由变更可能影响现有前端。**缓解**：保留别名路由，前端同步更新。

## Migration Plan

1. 新增 `platform` 模块和 trait 定义
2. 重构 GitHub 代码为 trait 实现（保持行为不变）
3. 新增 GitLab 实现
4. 新增 `platform_tokens` 表（数据库迁移）
5. 修改 `config.rs` URL 校验
6. 修改 `git_repo.rs` URL 解析
7. 修改调度器和限流管理为多平台
8. 新增路径冲突检测
9. 新增平台管理 API 路由
10. 前端更新（quota 组件、平台设置、URL placeholder）
