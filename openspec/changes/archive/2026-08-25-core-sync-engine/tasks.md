## 1. 项目初始化

- [x] 1.1 创建 Cargo.toml 工作空间根配置（members: core, server, desktop）
- [x] 1.2 创建 crates/core crate（Cargo.toml + src/lib.rs 公共 API 声明）
- [x] 1.3 创建 crates/server crate（Cargo.toml + src/main.rs CLI 入口）
- [x] 1.4 创建 crates/desktop crate 占位（Cargo.toml + src/main.rs 空实现）
- [x] 1.5 创建 frontend/ 目录，初始化 Vite + React 18 + TypeScript 项目
- [x] 1.6 配置 vite.config.ts 开发代理（/api → localhost:8080）
- [x] 1.7 验证 cargo build 和 npm run dev 均可启动

## 2. 配置模型 (core/config.rs)

- [x] 2.1 定义 schemaVersion 4 的 Rust 结构体（deny_unknown_fields，含 settings/rootDirectories/folderGroups/items/llm）
- [x] 2.2 实现配置验证逻辑（路径存在性、URL 格式、分支/路径一致性、目标名称合法性、目标路径唯一性、单 direct 约束）
- [x] 2.3 实现 v3 → v4 自动迁移逻辑（rootId+folderGroup+destinationName → destinations[0]，type 推断，默认值补充）
- [x] 2.4 实现 v2 拒绝逻辑（返回错误提示仅支持 v3 和 v4）
- [x] 2.5 实现 JSON 序列化/反序列化（serde，llm_api_key 不导出）
- [x] 2.6 编写配置验证和迁移的单元测试

## 3. 数据库 (core/db.rs)

- [x] 3.1 定义 SQLite schema（7 张表：root_directories, folder_groups, sync_items, destinations, schedules, run_logs, settings）
- [x] 3.2 创建 sqlx 迁移文件（migrations/ 目录）
- [x] 3.3 实现 Database 结构体（sqlx 连接池初始化，首次运行自动创建+迁移）
- [x] 3.4 实现 root_directories 和 folder_groups 的 CRUD 查询
- [x] 3.5 实现 sync_items 的 CRUD 查询（含级联删除）
- [x] 3.6 实现 destinations 的 CRUD 查询（含唯一性约束）
- [x] 3.7 实现 settings 的 key-value upsert/get 查询
- [x] 3.8 实现配置全量导入/导出（SQLite ↔ JSON 转换）
- [x] 3.9 编写数据库操作的单元测试

## 4. Git 同步引擎 (core/git.rs + core/sync.rs)

- [x] 4.1 实现 git CLI 封装（执行 git 命令，捕获 stdout/stderr/exit code，设置环境变量）
- [x] 4.2 实现 prepare_source（tempfile::TempDir + clone --depth 1 --filter=blob:none --sparse + sparse-checkout set + rev-parse HEAD）
- [x] 4.3 实现文件遍历 collect_files（walkdir + hardcoded exclusions: .git, node_modules, .DS_Store）
- [x] 4.4 实现 compare_trees（先比文件大小 O(1)，大小相同则 8KB 缓冲区逐字节比较）
- [x] 4.5 实现 apply_sync（创建目录、写入新/变更文件、镜像模式删除、清理空目录）
- [x] 4.6 实现代理设置（git -c http.proxy 或 env HTTPS_PROXY，优先级：per-item > global > gitconfig > none）
- [x] 4.7 设置 GIT_TERMINAL_PROMPT=0（禁止交互式凭证提示）
- [x] 4.8 编写同步引擎单元测试（使用临时 git 仓库和临时目录）

## 5. 异常检测 (core/sync.rs)

- [x] 5.1 实现大规模删除检测（compare_trees 结果中 delete > 总文件数 50% → 暂停）
- [x] 5.2 实现源仓库不可用错误分类（network/auth/not_found/git_error/api_rate_limit/unknown）
- [x] 5.3 实现许可证文件变更检测（LICENSE/LICENSE.md/LICENSE.txt/COPYING/COPYING.md/NOTICE 出现在变更列表 → 暂停）
- [x] 5.4 实现异常暂停流程（返回异常详情含文件列表和比例，不执行文件变更）
- [x] 5.5 实现用户确认后继续同步的流程（force=true 跳过异常检查）
- [x] 5.6 编写异常检测单元测试

## 6. Axum HTTP 服务器 (server/)

- [x] 6.1 实现 AppState（DB 连接池引用，注入到所有路由 handler）
- [x] 6.2 实现 config 路由（GET/PUT /api/config, POST /api/config/import, GET /api/config/export）
- [x] 6.3 实现 roots 路由（POST /api/roots, DELETE /api/roots/:id 级联删除）
- [x] 6.4 实现 groups 路由（POST /api/groups, DELETE /api/groups body 方式）
- [x] 6.5 实现 items 路由（POST 批量创建, GET 列表+过滤, GET/:id, PATCH 部分更新, DELETE, POST/:id/move）
- [x] 6.6 实现 destinations 路由（POST, PATCH/:destId, DELETE/:destId，含单 direct 约束验证）
- [x] 6.7 实现 sync 路由（POST /api/sync/preview, POST /api/sync/execute 含异常暂停逻辑）
- [x] 6.8 实现 filesystem 路由（GET /api/fs/browse 目录列举, POST /api/fs/validate 路径验证）
- [x] 6.9 实现 settings 路由（GET 返回不含 api_key, PUT 部分更新, POST /api/settings/llm/test 占位）
- [x] 6.10 实现统一错误响应中间件（{ "error": "描述", "category": "分类" }，HTTP 状态码映射）
- [x] 6.11 实现 rust-embed 静态文件服务（嵌入 frontend/dist，SPA fallback 到 index.html）
- [x] 6.12 实现 CLI 入口（repomirror serve [--port 8080]，启动后自动打开浏览器）
- [x] 6.13 编写 API 集成测试（使用测试数据库和临时目录）

## 7. React 前端 (frontend/src/)

- [x] 7.1 创建 domain.ts 类型定义（镜像 Rust 类型：Config, RootDirectory, FolderGroup, SyncItem, Destination, Schedule, Settings, PreviewChange, SyncResult）
- [x] 7.2 创建 api.ts fetch 客户端（所有 REST 端点封装，统一错误处理）
- [x] 7.3 创建 ConfigContext + useConfig hook（配置状态管理 + update/persist helpers）
- [x] 7.4 实现 Sidebar 组件（文件夹树渲染、根目录添加按钮、主题切换按钮）
- [x] 7.5 实现 FolderTree 组件（递归树渲染、拖拽目标高亮、边缘自动滚动）
- [x] 7.6 实现 ItemList 组件（项列表渲染、状态图标、状态过滤、选中高亮）
- [x] 7.7 实现 DetailPanel 组件（项详情展示、mirror 开关、代理输入、同步按钮）
- [x] 7.8 实现 FolderPickerModal 组件（/api/fs/browse 目录浏览、点击导航、路径输入+验证、选择确认）
- [x] 7.9 实现 AddSourcesModal 组件（多行 URL 输入、URL 格式验证、根目录+文件夹组选择）
- [x] 7.10 实现 DeleteModal 组件（确认删除提示）
- [x] 7.11 实现 MoveModal 组件（目标选择+移动文件选项）
- [x] 7.12 实现 ImportModal 组件（文件选择/粘贴 JSON、导入调用）
- [x] 7.13 实现 Toast 和 ProgressBar 组件（操作反馈、同步进度）
- [x] 7.14 实现亮/暗主题（CSS 变量 + data-theme 属性 + prefers-color-scheme 检测 + 持久化到 settings）
- [x] 7.15 实现 HTML5 拖拽移动（draggable item rows + dataTransfer + drop on tree nodes → POST /api/items/:id/move）
- [x] 7.16 实现 App.tsx 根组件（视图路由 main/logs/settings、Context 提供者、全局 Toast 容器）

## 8. 集成与构建

- [x] 8.1 配置 rust-embed 嵌入 frontend/dist 到 server 二进制
- [x] 8.2 验证生产构建流程：npm run build → cargo build --release → 单二进制可执行
- [x] 8.3 端到端测试：添加仓库 URL → 自动同步 → 文件出现在目标目录
- [x] 8.4 端到端测试：添加子目录 URL → 仅同步指定子目录
- [x] 8.5 端到端测试：镜像模式 → 源删除文件 → 目标文件被移除
- [x] 8.6 端到端测试：大规模删除 → 异常暂停 → 展示详情 → 用户确认 → 执行
- [x] 8.7 端到端测试：源仓库不可用 → 错误分类显示（not_found/auth/network）
- [x] 8.8 端到端测试：导入 v3 JSON 配置 → 自动迁移到 v4 → 数据库写入正确
- [x] 8.9 端到端测试：导出配置 → v4 JSON 格式 → llm_api_key 不包含
- [x] 8.10 端到端测试：文件夹选择器 → 目录浏览 → 选择 → 路径正确
