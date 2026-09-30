# 架构

## 技术栈

- **后端：** Rust（Axum Web 服务器，通过 sqlx 使用 SQLite，系统 git CLI）
- **前端：** React 18, TypeScript, Vite
- **架构：** 4-crate Cargo 工作区（`core` / `server` / `desktop` / `scripts`）+ 共享前端
- **内存：** 目标 15-25MB RSS
- **平台：** Windows, Linux, macOS

## 项目结构

```
crates/
  core/       同步引擎、git 操作、配置、数据库、调度、日志
  server/     Axum HTTP 服务器、嵌入前端、API 路由
  desktop/    Tauri 2 封装（阶段 5）
  scripts/    发布构建脚本
frontend/     React UI（server 和 desktop 共享）
docs/         文档
```

## 设计原则

### 低内存优先

目标 15-25MB RSS。使用系统 `git` 而非嵌入式 Git 库，以避免额外的内存开销。

### 不存储凭证

直接使用操作系统的 `git` 和现有登录状态，不存储任何账户或令牌。

### 先预览后确认

所有同步操作遵循"预览 → 确认 → 执行"流程，以防止意外数据丢失。

## 依赖注入架构

RepoHarbor 在后端全面使用**基于 Trait 的依赖注入**。所有主要子系统都抽象为 Trait 并在 `AppState`（`crates/server/src/state.rs`）中装配。

### DI 模式

- **15 个 Trait** 定义在 `crates/core/src/`（10 个仓储 Trait + 5 个服务 Trait）
- 全部通过 `Arc<dyn Trait>` 或 `Box<dyn Trait>` 注入
- 中心装配点：`AppState::new()`（`state.rs`）
- 测试替身：`MockPlatform`、`CountingSettingsRepo`、`FailingBatchSetRepo`、`MockAutostartManager`

| Trait | 用途 | 实现类 |
|-------|------|--------|
| `GitPlatform` | Git 平台 API（releases、branches、auth） | GitHubPlatform、GitLabPlatform、MockPlatform |
| `GitBackend` | Git CLI 操作（clone、sparse-checkout） | CliGitBackend |
| `TaskManager` | 任务生命周期（提交、取消、状态） | InMemoryTaskManager |
| `LoadMonitor` | 系统负载监控 | NoopLoadMonitor、SysinfoLoadMonitor |
| `AutostartManager` | 操作系统自启动 | RegistryAutostartManager (Win)、StubAutostartManager (其他) |
| `*Repository` (10) | 领域实体数据库 CRUD | SeaORM 实现 |

### PlatformRegistry 模式

`PlatformRegistry`（`crates/core/src/platform/mod.rs`）提供动态平台注册。新增平台（如 Bitbucket）只需实现 `GitPlatform` 并在 `AppState::new()` 中注册——无需修改任务管理器或 Release 同步逻辑。

### EventBroadcaster 发布/订阅

`EventBroadcaster`（`crates/server/src/event_broadcaster.rs`）提供轻量级发布/订阅事件系统。订阅者（WebhookDispatcher、NotificationPersistence、SSE 流）通过 `broadcaster.subscribe()` 订阅。新增事件消费者无需修改现有代码。

### 条件编译

| 机制 | 用途 |
|------|------|
| `#[cfg(feature = "headless")]` | 为 headless 服务器模式禁用托盘/GUI |
| `#[cfg(target_os = "windows")]` | Windows 特定的自启动、进程优先级、单实例 |
| `#[cfg(target_family = "unix")]` | Unix 文件权限 |

### 规划中：特性标志架构

运行时特性标志系统已规划（详见 [VOC 分析](../internal/analysis/2026-09-30-modular-features-voc-analysis.md#11-深度分析架构调整方案)）。方案结合：

1. **Trait 条件注册** — `AppState::new()` 检查特性标志，按条件注册 Trait 实现（如存储统计关闭时跳过 `SnapshotCollector`）
2. **模块级标志** — `Settings` 结构体为每个 Level 2 功能新增 `Option<bool>` 字段
3. **前端懒加载** — `React.lazy()` + 路由级门控，禁用的功能不加载代码

此方案复用现有 DI 基础设施——无需插件系统或动态加载。
