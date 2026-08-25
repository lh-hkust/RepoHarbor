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

**选择**: 服务端 `/api/fs/browse` 端点 + 前端导航弹窗

**理由**: 浏览器无法直接访问本地文件系统；服务端目录列举 API + 前端点击导航是 Web-first 的标准方案。Phase 5 桌面应用可切换为 `rfd` 原生对话框。

**备选**: 手动输入路径（用户体验差）、File System Access API（浏览器兼容性不足）。

### D7: 文件对比策略

**选择**: 先比文件大小（O(1)），大小相同则逐字节比较（8KB 缓冲区）

**理由**: 参考项目验证方案；避免哈希计算的 CPU 开销；对大文件友好。

**备选**: 哈希对比（CPU 开销大）、仅大小比较（可能漏判）。

## Risks / Trade-offs

- **[Windows junction 可靠性]** → 使用目录 junction 避免管理员权限需求；Phase 2 实现时需跨盘符测试
- **[SQLite 并发]** → 调度器（Phase 3）与手动同步同时写入时可能锁竞争；Phase 1 仅手动同步，风险较低；Phase 3 引入 WAL 模式和重试策略
- **[git CLI 依赖]** → 用户需预装 git；提供 settings.git_path 配置项；启动时检测 git 可用性并提示
- **[GitHub API 速率限制]** → Phase 1 不涉及 Releases API；Phase 2 Releases 同步使用未认证请求（60次/小时），对手动同步足够
- **[rust-embed 构建耦合]** → 前端必须先构建再嵌入后端二进制；开发模式使用 Vite proxy 绕过
- **[异常检测误报]** → 大规模删除阈值 50% 可能在合法重构时触发；用户可选择"仍然继续"覆盖暂停

## Migration Plan

1. 首次运行：创建 SQLite 数据库，执行 schema 迁移
2. 配置导入：检测 schemaVersion，v3 自动迁移到 v4，v2 拒绝并提示
3. 无需回滚策略（首次部署，无历史数据）

## Open Questions

1. SQLite 数据库文件默认路径：`~/.repomirror/repomirror.db` vs 当前目录 vs 可配置？
2. 异常暂停后的超时策略：用户不确认时是否自动取消同步？还是无限等待？
3. 许可证变更检测：仅检测文件名变更，还是也检测文件内容变更？（Phase 1 建议仅检测文件名出现在变更列表中）
