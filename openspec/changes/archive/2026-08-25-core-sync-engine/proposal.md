## Why

需要一个跨平台、极低内存（15-25MB RSS）的 GitHub 仓库镜像同步工具。现有参考项目（Tauri 2 + React）仅支持 macOS，且采用每次同步前预览确认的模式，不适合自动化调度场景。本变更建立项目基础架构并实现核心同步引擎，支持仓库和子目录两种同步类型，采用默认自动同步 + 异常情况人工确认的新模式。

## What Changes

- 新建 Cargo 工作空间（`core` + `server` 两个 crate），`core` 为纯业务逻辑库，`server` 为 Axum HTTP 服务器
- 实现 git 同步引擎：`prepare_source`（shallow clone + sparse-checkout）、`compare_trees`（文件级对比）、`apply_sync`（写入/删除/镜像）
- **默认自动同步**：正常情况下同步自动执行，无需用户逐次确认
- **异常检测与暂停**：基于规则的异常检测（大规模文件删除 >50%、源仓库不可用、许可证变更），检测到异常时暂停同步并展示详情供用户确认
- SQLite 数据库（sqlx 异步），包含 7 张表（root_directories, folder_groups, sync_items, destinations, schedules, run_logs, settings）和 schema 迁移
- 配置模型（schemaVersion 4）：验证、导入/导出、v3 自动迁移
- Axum REST API：配置管理、根目录/文件夹组、同步项 CRUD、目标管理、同步操作（preview/execute）、文件系统浏览
- React 18 前端：Sidebar、FolderTree（拖拽）、ItemList、DetailPanel、核心弹窗（添加源、移动、删除、导入、文件夹选择器）
- Web 兼容的文件夹选择器（服务端目录浏览 API + 前端导航弹窗）
- 亮/暗主题（CSS 变量 + `prefers-color-scheme`）
- 单二进制部署（rust-embed 嵌入前端构建产物）

## Capabilities

### New Capabilities

- `sync-engine`: Git 仓库和子目录同步引擎，包含 prepare_source（shallow clone + sparse-checkout）、compare_trees（文件级对比）、apply_sync（写入/删除/镜像）、自动同步流程、基于规则的异常检测（大规模删除、源不可用、许可证变更）
- `config-management`: 配置模型管理，包含 schemaVersion 4 的 JSON 配置格式、验证规则（路径、URL、目标、模式约束）、导入/导出、v3 自动迁移、SQLite 持久化
- `rest-api`: HTTP REST API 服务器，提供配置管理、同步项 CRUD、目标管理、同步操作、文件系统浏览端点，统一错误响应格式
- `web-ui`: 浏览器端管理界面，包含侧边栏文件夹树（拖拽移动）、同步项列表与详情面板、文件夹选择器弹窗、亮暗主题切换

### Modified Capabilities

无（首次变更，openspec/specs/ 为空）

## Impact

- **新建代码**：`crates/core/`（8 个模块：lib, config, db, git, sync, logging, releases stub, llm stub）、`crates/server/`（main, routes/, embed, state）、`frontend/`（完整 React 应用）
- **外部依赖**：axum, sqlx (SQLite), tokio, serde, serde_json, tempfile, walkdir, url, glob, reqwest, rust-embed, cron（Phase 3 启用）；前端：react, vite, lucide-react
- **系统依赖**：系统 git 可执行文件（不内置，通过 settings.git_path 可配置路径）
- **API 契约**：新增 ~25 个 REST 端点（/api/config, /api/roots, /api/groups, /api/items, /api/items/:id/destinations, /api/sync/*, /api/fs/*, /api/settings）
- **数据**：SQLite 数据库文件（默认 `~/.repomirror/repomirror.db`），首次运行自动创建并执行迁移
- **构建**：Cargo workspace 构建 + Vite 前端构建，rust-embed 将前端嵌入 server 二进制
