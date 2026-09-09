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
