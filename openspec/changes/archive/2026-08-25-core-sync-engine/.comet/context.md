# Comet Design Handoff

- Change: core-sync-engine
- Phase: design
- Mode: compact
- Context hash: 1ea5acf81bc5653549d043954fb7a82ad554536eb24b55e0ac66b712c34cddcc

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/core-sync-engine/proposal.md

- Source: openspec/changes/core-sync-engine/proposal.md
- Lines: 1-39
- SHA256: 205e83ed647d93d9bc63d8c18d00676172773fcee65c21a76feb0bfe80df7755

```md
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

```

## openspec/changes/core-sync-engine/design.md

- Source: openspec/changes/core-sync-engine/design.md
- Lines: 1-115
- SHA256: 5ed8ea46e92f2283e5f61f491a5e59f176d9f4c43af49fe19b204b1e566b5e76

[TRUNCATED]

```md
## Context

参考项目 `D:\OpenSource\wutongyuonce\RepoMirror` 是一个 macOS-only 的 Tauri 2 + React 应用，其核心同步逻辑（`src-tauri/src/lib.rs`，~810 行）经过验证且设计良好。本变更将其核心逻辑移植为跨平台 Rust 工作空间，同时引入两个关键架构变更：

1. **Web-first**：用 Axum HTTP 服务器替代 Tauri 进程内调用，前端通过 fetch API 交互
2. **自动同步 + 异常确认**：移除参考项目的"每次预览确认"模式，改为默认自动同步，仅在检测到异常（大规模删除、源不可用、许可证变更）时暂停请求人工确认

现有约束：系统 git 可执行文件（不内置）、OS git 凭证（不存储令牌）、15-25MB RSS 内存目标。

## Goals / Non-Goals

**Goals:**
- 建立 3-crate Cargo 工作空间（`core` 纯业务逻辑 + `server` Axum HTTP + `desktop` Phase 5 占位）
- 实现 repo/directory 两种同步类型的完整流程：prepare_source → compare_trees → apply_sync
- 自动同步流程：正常情况自动执行，异常情况暂停并展示详情
- 基于规则的异常检测（无需 LLM）：大规模删除（>50%）、源仓库不可用、许可证文件变更
- SQLite 持久化 + JSON 配置导入/导出（schemaVersion 4，含 v3 迁移）
- Axum REST API（~25 个端点）
- React 18 前端（侧边栏、文件夹树、项列表、详情面板、核心弹窗）
- Web 兼容的文件夹选择器（服务端目录浏览 + 前端导航弹窗）
- 单二进制部署（rust-embed 嵌入前端）

**Non-Goals:**
- GitHub Releases 同步（Phase 2）
- 多目标同步 copy/symlink 模式（Phase 2）
- 排除模式和单项代理（Phase 2）
- 调度系统（Phase 3）
- 运行日志查看器 UI（Phase 3）
- LLM 辅助分析（Phase 4）
- 桌面应用 Tauri 封装（Phase 5）
- 浏览器插件（Phase 6）

## Decisions

### D1: 3-crate Cargo 工作空间

**选择**: `core`（纯业务逻辑）+ `server`（Axum HTTP）+ `desktop`（Phase 5 占位）

**理由**: `core` 无 HTTP 框架和 UI 依赖，可完全单元测试；`server` 依赖 `core` 提供 HTTP 接口；`desktop` Phase 5 复用 `server` 或 `core` + Tauri。

**备选**: 单 crate（简单但耦合）、2-crate 无 desktop 占位（Phase 5 需重构依赖树）。

### D2: Axum + rust-embed 替代 Tauri

**选择**: Axum HTTP 服务器 + rust-embed 嵌入 React 构建产物

**理由**: Web-first 架构，浏览器直接访问；单二进制部署；Phase 5 Tauri 封装时复用 `server` crate。

**备选**: Tauri 2 直接跨平台（但 Web 访问受限）、Warp（生态较小）。

### D3: 自动同步 + 异常确认

**选择**: 默认自动执行同步，仅在规则检测到异常时暂停

**理由**: 用户规格明确要求"一般情况下自动同步"；GitHub Release 制品为二进制无法展示行级变更；调度场景（Phase 3）需要无人值守同步。异常检测基于规则（Phase 1），Phase 4 扩展为 LLM 辅助。

**异常检测规则**:
- 大规模删除：`compare_trees` 结果中 delete 数量 > 总文件数 50% → 暂停
- 源不可用：`git clone` 失败 → 错误分类（network/auth/not_found）→ 暂停
- 许可证变更：检测 `LICENSE`/`LICENSE.md`/`COPYING` 文件在变更列表中 → 暂停

**备选**: 每次预览确认（参考项目方案，不适合自动化）、完全无确认（风险过高）。

### D4: SQLite (sqlx) + JSON 配置

**选择**: SQLite 作为工作状态存储，JSON 作为可移植快照

**理由**: SQLite 嵌入式无需外部服务；sqlx 异步与 tokio 生态兼容；JSON 配置便于版本管理和迁移。

**备选**: 纯 JSON 文件（并发写入困难）、PostgreSQL（过重）。

### D5: 系统 git CLI 替代 libgit2

**选择**: 调用系统 `git` 可执行文件

**理由**: 复用 OS 凭证和 credential helpers，无需存储令牌；shallow clone + sparse-checkout 通过 CLI 参数即可实现；参考项目已验证此方案。

**备选**: git2-rs（libgit2 绑定，但 sparse-checkout 支持不完善）。

### D6: Web 兼容的文件夹选择器

```

Full source: openspec/changes/core-sync-engine/design.md

## openspec/changes/core-sync-engine/tasks.md

- Source: openspec/changes/core-sync-engine/tasks.md
- Lines: 1-98
- SHA256: 7e0e51dd26b31ed8aa8737bca65a0d1703f3b49a2c7d6e1e91581ca514c42618

[TRUNCATED]

```md
## 1. 项目初始化

- [ ] 1.1 创建 Cargo.toml 工作空间根配置（members: core, server, desktop）
- [ ] 1.2 创建 crates/core crate（Cargo.toml + src/lib.rs 公共 API 声明）
- [ ] 1.3 创建 crates/server crate（Cargo.toml + src/main.rs CLI 入口）
- [ ] 1.4 创建 crates/desktop crate 占位（Cargo.toml + src/main.rs 空实现）
- [ ] 1.5 创建 frontend/ 目录，初始化 Vite + React 18 + TypeScript 项目
- [ ] 1.6 配置 vite.config.ts 开发代理（/api → localhost:8080）
- [ ] 1.7 验证 cargo build 和 npm run dev 均可启动

## 2. 配置模型 (core/config.rs)

- [ ] 2.1 定义 schemaVersion 4 的 Rust 结构体（deny_unknown_fields，含 settings/rootDirectories/folderGroups/items/llm）
- [ ] 2.2 实现配置验证逻辑（路径存在性、URL 格式、分支/路径一致性、目标名称合法性、目标路径唯一性、单 direct 约束）
- [ ] 2.3 实现 v3 → v4 自动迁移逻辑（rootId+folderGroup+destinationName → destinations[0]，type 推断，默认值补充）
- [ ] 2.4 实现 v2 拒绝逻辑（返回错误提示仅支持 v3 和 v4）
- [ ] 2.5 实现 JSON 序列化/反序列化（serde，llm_api_key 不导出）
- [ ] 2.6 编写配置验证和迁移的单元测试

## 3. 数据库 (core/db.rs)

- [ ] 3.1 定义 SQLite schema（7 张表：root_directories, folder_groups, sync_items, destinations, schedules, run_logs, settings）
- [ ] 3.2 创建 sqlx 迁移文件（migrations/ 目录）
- [ ] 3.3 实现 Database 结构体（sqlx 连接池初始化，首次运行自动创建+迁移）
- [ ] 3.4 实现 root_directories 和 folder_groups 的 CRUD 查询
- [ ] 3.5 实现 sync_items 的 CRUD 查询（含级联删除）
- [ ] 3.6 实现 destinations 的 CRUD 查询（含唯一性约束）
- [ ] 3.7 实现 settings 的 key-value upsert/get 查询
- [ ] 3.8 实现配置全量导入/导出（SQLite ↔ JSON 转换）
- [ ] 3.9 编写数据库操作的单元测试

## 4. Git 同步引擎 (core/git.rs + core/sync.rs)

- [ ] 4.1 实现 git CLI 封装（执行 git 命令，捕获 stdout/stderr/exit code，设置环境变量）
- [ ] 4.2 实现 prepare_source（tempfile::TempDir + clone --depth 1 --filter=blob:none --sparse + sparse-checkout set + rev-parse HEAD）
- [ ] 4.3 实现文件遍历 collect_files（walkdir + hardcoded exclusions: .git, node_modules, .DS_Store）
- [ ] 4.4 实现 compare_trees（先比文件大小 O(1)，大小相同则 8KB 缓冲区逐字节比较）
- [ ] 4.5 实现 apply_sync（创建目录、写入新/变更文件、镜像模式删除、清理空目录）
- [ ] 4.6 实现代理设置（git -c http.proxy 或 env HTTPS_PROXY，优先级：per-item > global > gitconfig > none）
- [ ] 4.7 设置 GIT_TERMINAL_PROMPT=0（禁止交互式凭证提示）
- [ ] 4.8 编写同步引擎单元测试（使用临时 git 仓库和临时目录）

## 5. 异常检测 (core/sync.rs)

- [ ] 5.1 实现大规模删除检测（compare_trees 结果中 delete > 总文件数 50% → 暂停）
- [ ] 5.2 实现源仓库不可用错误分类（network/auth/not_found/git_error/api_rate_limit/unknown）
- [ ] 5.3 实现许可证文件变更检测（LICENSE/LICENSE.md/LICENSE.txt/COPYING/COPYING.md/NOTICE 出现在变更列表 → 暂停）
- [ ] 5.4 实现异常暂停流程（返回异常详情含文件列表和比例，不执行文件变更）
- [ ] 5.5 实现用户确认后继续同步的流程（force=true 跳过异常检查）
- [ ] 5.6 编写异常检测单元测试

## 6. Axum HTTP 服务器 (server/)

- [ ] 6.1 实现 AppState（DB 连接池引用，注入到所有路由 handler）
- [ ] 6.2 实现 config 路由（GET/PUT /api/config, POST /api/config/import, GET /api/config/export）
- [ ] 6.3 实现 roots 路由（POST /api/roots, DELETE /api/roots/:id 级联删除）
- [ ] 6.4 实现 groups 路由（POST /api/groups, DELETE /api/groups body 方式）
- [ ] 6.5 实现 items 路由（POST 批量创建, GET 列表+过滤, GET/:id, PATCH 部分更新, DELETE, POST/:id/move）
- [ ] 6.6 实现 destinations 路由（POST, PATCH/:destId, DELETE/:destId，含单 direct 约束验证）
- [ ] 6.7 实现 sync 路由（POST /api/sync/preview, POST /api/sync/execute 含异常暂停逻辑）
- [ ] 6.8 实现 filesystem 路由（GET /api/fs/browse 目录列举, POST /api/fs/validate 路径验证）
- [ ] 6.9 实现 settings 路由（GET 返回不含 api_key, PUT 部分更新, POST /api/settings/llm/test 占位）
- [ ] 6.10 实现统一错误响应中间件（{ "error": "描述", "category": "分类" }，HTTP 状态码映射）
- [ ] 6.11 实现 rust-embed 静态文件服务（嵌入 frontend/dist，SPA fallback 到 index.html）
- [ ] 6.12 实现 CLI 入口（repomirror serve [--port 8080]，启动后自动打开浏览器）
- [ ] 6.13 编写 API 集成测试（使用测试数据库和临时目录）

## 7. React 前端 (frontend/src/)

- [ ] 7.1 创建 domain.ts 类型定义（镜像 Rust 类型：Config, RootDirectory, FolderGroup, SyncItem, Destination, Schedule, Settings, PreviewChange, SyncResult）
- [ ] 7.2 创建 api.ts fetch 客户端（所有 REST 端点封装，统一错误处理）
- [ ] 7.3 创建 ConfigContext + useConfig hook（配置状态管理 + update/persist helpers）
- [ ] 7.4 实现 Sidebar 组件（文件夹树渲染、根目录添加按钮、主题切换按钮）
- [ ] 7.5 实现 FolderTree 组件（递归树渲染、拖拽目标高亮、边缘自动滚动）
- [ ] 7.6 实现 ItemList 组件（项列表渲染、状态图标、状态过滤、选中高亮）
- [ ] 7.7 实现 DetailPanel 组件（项详情展示、mirror 开关、代理输入、同步按钮）
- [ ] 7.8 实现 FolderPickerModal 组件（/api/fs/browse 目录浏览、点击导航、路径输入+验证、选择确认）
- [ ] 7.9 实现 AddSourcesModal 组件（多行 URL 输入、URL 格式验证、根目录+文件夹组选择）
- [ ] 7.10 实现 DeleteModal 组件（确认删除提示）
- [ ] 7.11 实现 MoveModal 组件（目标选择+移动文件选项）

```

Full source: openspec/changes/core-sync-engine/tasks.md

## openspec/changes/core-sync-engine/specs/config-management/spec.md

- Source: openspec/changes/core-sync-engine/specs/config-management/spec.md
- Lines: 1-128
- SHA256: f7dcf2f39ec444c064d69fea6cd54f5b47b27ad1a2268ec26a362e28e9cfd8ba

[TRUNCATED]

```md
## ADDED Requirements

### Requirement: Config schema version 4

系统 SHALL 使用 schemaVersion 4 的 JSON 格式作为配置的可移植表示，包含 settings、rootDirectories、folderGroups、items（含 destinations、schedule、proxy、excludePatterns、releaseFilter）和 llm 部分。

#### Scenario: Valid v4 config import

- **WHEN** 用户导入一个 schemaVersion 为 4 的 JSON 配置
- **AND** 配置通过所有验证规则
- **THEN** 系统将配置写入 SQLite 数据库
- **AND** 返回成功状态

#### Scenario: Export full config

- **WHEN** 用户请求导出配置
- **THEN** 系统从 SQLite 读取所有配置数据
- **AND** 生成 schemaVersion 4 的 JSON 文件
- **AND** llm_api_key 不包含在导出中

### Requirement: Config validation

系统 SHALL 在导入或更新配置时执行全面验证，包括路径存在性、URL 格式、分支/路径一致性、目标名称合法性和目标路径唯一性。

#### Scenario: Invalid source URL

- **WHEN** 配置中某同步项的 sourceUrl 不是 https://github.com/ 开头
- **THEN** 系统拒绝该配置并返回验证错误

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

### Requirement: v3 config migration

系统 SHALL 自动将 schemaVersion 3 的配置迁移到 schemaVersion 4 格式。

#### Scenario: v3 config with single destination

- **WHEN** 导入的配置 schemaVersion 为 3
- **AND** 同步项有 rootId、folderGroup、destinationName 字段
- **THEN** 系统将其迁移为 destinations 数组，包含一个 mode 为 direct 的目标
- **AND** 自动推断 type 字段（有 sourcePath 为 directory，否则为 repo）
- **AND** 补充默认 schedule、proxy、excludePatterns、releaseFilter、settings、llm

#### Scenario: v2 config rejected

- **WHEN** 导入的配置 schemaVersion 为 2
- **THEN** 系统拒绝导入并返回错误，提示仅支持 v3 和 v4

### Requirement: SQLite persistence

系统 SHALL 使用 SQLite 数据库持久化所有工作状态，包含 7 张表：root_directories、folder_groups、sync_items、destinations、schedules、run_logs、settings。

#### Scenario: First run database creation

- **WHEN** 系统首次启动且数据库文件不存在
- **THEN** 系统自动创建数据库文件
- **AND** 执行 schema 迁移创建所有表
- **AND** 写入默认 settings

#### Scenario: Settings key-value storage

- **WHEN** 用户更新某个设置项
- **THEN** 系统在 settings 表中 upsert 该键值对
- **AND** llm_api_key 仅存储在本地数据库，不包含在 JSON 导出中

### Requirement: Root directory and folder group management

```

Full source: openspec/changes/core-sync-engine/specs/config-management/spec.md

## openspec/changes/core-sync-engine/specs/rest-api/spec.md

- Source: openspec/changes/core-sync-engine/specs/rest-api/spec.md
- Lines: 1-143
- SHA256: 30c0e27d787d8f5da9be984ce1c1307a8d909350e44982a571f56b14fe99447a

[TRUNCATED]

```md
## ADDED Requirements

### Requirement: Config API endpoints

系统 SHALL 提供配置管理的 REST API 端点：GET /api/config 获取完整配置，PUT /api/config 替换完整配置，POST /api/config/import 导入 JSON，GET /api/config/export 导出 JSON。

#### Scenario: Get full config

- **WHEN** 客户端发送 GET /api/config
- **THEN** 系统返回完整配置 JSON（rootDirectories、folderGroups、items、settings）
- **AND** llm_api_key 不包含在响应中

#### Scenario: Import config

- **WHEN** 客户端发送 POST /api/config/import，body 为 JSON 字符串
- **AND** 配置通过验证
- **THEN** 系统替换数据库中的配置并返回成功

### Requirement: Sync item CRUD endpoints

系统 SHALL 提供同步项的 CRUD 端点：POST /api/items 批量创建，GET /api/items 列表查询，GET /api/items/:id 详情，PATCH /api/items/:id 部分更新，DELETE /api/items/:id 删除。

#### Scenario: Create items from URLs

- **WHEN** 客户端发送 POST /api/items，body 包含 urls 数组、rootId、folderGroup
- **THEN** 系统解析每个 URL，创建 sync_items 记录和 destinations 记录
- **AND** 返回创建的 items 列表

#### Scenario: Move item to new folder

- **WHEN** 客户端发送 POST /api/items/:id/move，body 包含 rootId、folderGroup、moveFiles
- **THEN** 系统更新目标的 rootId 和 folderGroup
- **AND** 若 moveFiles 为 true，物理移动已同步的文件

### Requirement: Destination management endpoints

系统 SHALL 提供目标管理端点：POST /api/items/:id/destinations 创建，PATCH /api/items/:id/destinations/:destId 更新，DELETE /api/items/:id/destinations/:destId 删除。

#### Scenario: Add secondary destination

- **WHEN** 客户端发送 POST /api/items/:id/destinations，mode 为 copy 或 symlink
- **AND** 该同步项已有且仅有一个 direct 目标
- **THEN** 系统创建新的 destinations 记录

#### Scenario: Reject second direct destination

- **WHEN** 客户端发送 POST /api/items/:id/destinations，mode 为 direct
- **AND** 该同步项已有一个 direct 目标
- **THEN** 系统返回 409 Conflict 错误

### Requirement: Two-phase sync operation endpoints

系统 SHALL 提供两阶段同步操作端点：POST /api/sync/preview 预览变更并返回 previewId，POST /api/sync/execute 使用 previewId 执行同步，POST /api/sync/cancel 使用 previewId 取消暂停的同步。

#### Scenario: Preview returns changes and previewId

- **WHEN** 客户端发送 POST /api/sync/preview，body 包含 itemIds
- **THEN** 系统执行 clone、compare_trees 和异常检测
- **AND** 返回 { previewId, commit, changes, exceptions }
- **AND** 缓存 clone 结果到内存和磁盘供 execute 复用

#### Scenario: Auto-sync without exceptions (preview → execute)

- **WHEN** 客户端发送 POST /api/sync/preview
- **AND** 返回的 exceptions 为空
- **AND** 客户端自动发送 POST /api/sync/execute，body 包含 previewId
- **THEN** 系统复用缓存的 clone 结果执行 apply_sync
- **AND** 返回 { files_added, files_modified, files_deleted }

#### Scenario: Preview with exception pauses

- **WHEN** 客户端发送 POST /api/sync/preview
- **AND** 检测到异常（大规模删除、许可证类型变更、源不可用）
- **THEN** 系统返回 previewId、changes 和 exceptions
- **AND** 不执行文件变更
- **AND** 前端展示异常详情供用户确认

#### Scenario: Confirm paused sync with force

- **WHEN** 之前同步因异常暂停

```

Full source: openspec/changes/core-sync-engine/specs/rest-api/spec.md

## openspec/changes/core-sync-engine/specs/sync-engine/spec.md

- Source: openspec/changes/core-sync-engine/specs/sync-engine/spec.md
- Lines: 1-182
- SHA256: 890be3026eed83d6db9ce0956c5774a5f80661404f8e605f45e822afb2a88967

[TRUNCATED]

```md
## ADDED Requirements

### Requirement: Auto-sync repository

系统 SHALL 在用户触发同步操作时自动执行仓库同步，无需用户逐次确认文件变更。

#### Scenario: Normal auto-sync

- **WHEN** 用户对一个 repo 类型的同步项触发同步
- **AND** 源仓库可正常访问
- **AND** 变更中不存在异常情况（大规模删除、许可证变更）
- **THEN** 系统自动执行 shallow clone、文件对比、写入目标目录
- **AND** 同步完成后更新 sync_items 表的 last_status、last_synced_at、last_commit

#### Scenario: Subdirectory auto-sync

- **WHEN** 用户对一个 directory 类型的同步项触发同步（sourcePath 不为空）
- **THEN** 系统执行 `git clone --depth 1 --filter=blob:none --sparse --branch <branch>` 后执行 `git sparse-checkout set --no-cone <source_path>`
- **AND** 仅同步指定子目录的文件到目标位置

### Requirement: Mirror mode deletion

系统 SHALL 在镜像模式（mirror=true）下自动删除目标目录中不存在于源仓库的文件。

#### Scenario: Mirror mode removes absent files

- **WHEN** 同步项 mirror 设置为 true
- **AND** 源仓库中某文件已被删除
- **AND** 该文件存在于目标目录
- **AND** 不在排除列表中
- **THEN** 系统在 apply_sync 阶段删除目标目录中的该文件
- **AND** 清理空目录

### Requirement: Exception detection - mass deletion

系统 SHALL 在检测到变更中删除文件数量超过总文件数 50% 时暂停同步并请求用户确认。

#### Scenario: Mass deletion pauses sync

- **WHEN** compare_trees 结果中 delete 类型的变更数量 > 总文件数的 50%
- **THEN** 系统暂停同步执行
- **AND** 返回异常状态，包含删除文件列表和比例
- **AND** 等待用户确认后才继续执行

#### Scenario: User confirms mass deletion

- **WHEN** 系统因大规模删除暂停同步
- **AND** 用户确认继续
- **THEN** 系统执行 apply_sync 完成同步

#### Scenario: User cancels mass deletion sync

- **WHEN** 系统因大规模删除暂停同步
- **AND** 用户取消同步
- **THEN** 系统不执行任何文件变更
- **AND** 记录同步状态为 cancelled

### Requirement: Exception detection - source unavailable

系统 SHALL 在源仓库不可访问时暂停同步并返回分类错误。

#### Scenario: Repository not found

- **WHEN** git clone 返回 HTTP 404 或 "Repository not found"
- **THEN** 系统返回错误，category 为 not_found
- **AND** 不执行任何文件变更

#### Scenario: Authentication failed

- **WHEN** git clone 返回 HTTP 401/403 或 "Authentication failed"
- **THEN** 系统返回错误，category 为 auth
- **AND** 不执行任何文件变更

#### Scenario: Network failure

- **WHEN** git clone 返回连接超时、DNS 失败或 "Could not resolve host"
- **THEN** 系统返回错误，category 为 network
- **AND** 不执行任何文件变更

### Requirement: License type identification

```

Full source: openspec/changes/core-sync-engine/specs/sync-engine/spec.md

## openspec/changes/core-sync-engine/specs/web-ui/spec.md

- Source: openspec/changes/core-sync-engine/specs/web-ui/spec.md
- Lines: 1-128
- SHA256: 9a0c9bf9d801a638c988c862d247c10406687963d7ba9f54cfe7aabfb30b8187

[TRUNCATED]

```md
## ADDED Requirements

### Requirement: Sidebar folder tree

系统 SHALL 在侧边栏显示文件夹树，包含根目录和文件夹组的层级结构，支持拖拽同步项到不同文件夹组。

#### Scenario: Display folder tree

- **WHEN** 用户打开应用
- **THEN** 侧边栏显示所有根目录及其下的文件夹组
- **AND** 每个文件夹组显示其包含的同步项数量

#### Scenario: Drag item to new folder group

- **WHEN** 用户拖拽一个同步项行到文件夹树中的另一个节点
- **THEN** 前端调用 POST /api/items/:id/move
- **AND** 成功后更新文件夹树和项列表

#### Scenario: Add root directory

- **WHEN** 用户点击添加根目录
- **THEN** 弹出文件夹选择器
- **AND** 用户选择目录后调用 POST /api/roots 创建

### Requirement: Item list display

系统 SHALL 在主区域显示当前选中文件夹组中的同步项列表，每项显示名称、类型、状态和最后同步时间。

#### Scenario: Display items in folder group

- **WHEN** 用户在文件夹树中选择一个文件夹组
- **THEN** 主区域显示该文件夹组中的所有同步项
- **AND** 每项显示 sourceUrl、type、last_status、last_synced_at

#### Scenario: Filter by status

- **WHEN** 用户点击状态过滤器选择"失败"
- **THEN** 项列表仅显示 last_status 为 failed 的项

### Requirement: Detail panel

系统 SHALL 在选中同步项时显示详情面板，包含源信息、目标信息、镜像模式开关和同步操作按钮。

#### Scenario: Display item details

- **WHEN** 用户点击项列表中的某一项
- **THEN** 详情面板显示该同步项的完整信息
- **AND** 包含 sourceUrl、branch、sourcePath、mirror 开关、目标列表

#### Scenario: Toggle mirror mode

- **WHEN** 用户在详情面板切换 mirror 开关
- **THEN** 前端调用 PATCH /api/items/:id 更新 mirror 字段
- **AND** 成功后更新 UI 状态

### Requirement: Folder picker modal

系统 SHALL 提供基于 Web 的文件夹选择器弹窗，通过 /api/fs/browse 端点浏览目录，支持点击导航和手动输入路径。

#### Scenario: Navigate directories

- **WHEN** 用户在文件夹选择器中点击一个子目录
- **THEN** 弹窗显示该子目录的内容
- **AND** 更新当前路径显示

#### Scenario: Select folder

- **WHEN** 用户在文件夹选择器中点击"选择"按钮
- **THEN** 弹窗关闭并返回当前路径
- **AND** 调用方使用该路径执行后续操作

#### Scenario: Manual path input

- **WHEN** 用户在路径输入框中手动输入路径
- **THEN** 前端调用 POST /api/fs/validate 验证路径
- **AND** 有效时启用"选择"按钮

### Requirement: Add sources modal

系统 SHALL 提供添加同步源的弹窗，支持输入多个 GitHub URL（仓库或子目录），选择根目录和文件夹组。

```

Full source: openspec/changes/core-sync-engine/specs/web-ui/spec.md
