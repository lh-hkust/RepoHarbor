# Sync Performance Optimization (P0-P2)

## Overview

RepoHarbor 的同步引擎优化为"静默后台"工具。本规格覆盖 VOC 分析报告中采纳和延后的全部 P0-P2 需求（共 11 项）：分离信号量、文件比较优化、available_permits 准确化、动态并发调节、预留槽位、Release 并行下载、进程优先级降低、前台活动感知、Git 进度流式输出、GitBackend trait 抽象、按仓库路径去重并行。

当前架构使用单一 `tokio::sync::Semaphore` 被所有任务类型（同步、预览、Release）共享。信号量在启动时固定，运行时无法调整大小。Git 子进程以默认 OS 优先级运行。Release 资产串行下载。无系统负载感知。无前台活动跟踪。

## 分离信号量

### 双信号量模型

将 `InMemoryTaskManager` 中的单一 `semaphore: Arc<Semaphore>` 拆分为两个独立信号量：

- `git_semaphore: Arc<Semaphore>` — 控制源码同步、预览任务（消耗 CPU + 磁盘 I/O）
- `release_semaphore: Arc<Semaphore>` — 控制 Release 同步、Release 预览任务（消耗网络带宽 + 磁盘 I/O）

### 配置项

新增 `max_concurrent_release_syncs` 配置：

- 存储在 settings 表，与 `max_concurrent_syncs` 独立
- 默认值：2
- 范围：1-20
- 通过 `resolve_max_concurrent_release_syncs()` 解析（类似现有 `resolve_max_concurrent()`）

### 信号量选择逻辑

`submit()` 和 `submit_release()` 根据任务类型选择对应信号量：
- `submit()` → `git_semaphore`
- `submit_release()` → `release_semaphore`
- `submit_preview()` → `git_semaphore`（预览与源码同步同类）
- `submit_release_preview()` → `release_semaphore`（Release 预览消耗网络带宽，与 Release 同步同类）

`with_backoff_retry()` 接收要使用的信号量引用，而非固定使用 `self.semaphore`。

### RunningTask 区分任务类型

`RunningTask` 新增 `semaphore_kind: SemaphoreKind` 字段（枚举 `Git` / `Release`），标识任务所属信号量。`available_permits()` 按 `semaphore_kind` 过滤计算 `git_running_count`，`available_release_permits()` 计算 `release_running_count`。

### available_permits 分离

`available_permits()` 改为返回 `effective_max - git_running_count`（其中 `effective_max` = `effective_max_concurrency()`）。新增 `available_release_permits()` 返回 `max_concurrent_release_syncs - release_running_count`。调度器根据任务类型选择检查对应信号量可用数：
- 源码同步候选 → 检查 `available_permits()`
- Release 同步候选 → 检查 `available_release_permits()`

`available_permits()` 和 `available_release_permits()` 纳入 `TaskManager` trait，调度器通过 `Arc<dyn TaskManager>` 调用。

### 构造函数参数整合

`InMemoryTaskManager::new()` 已有 11 个参数，新增 `release_semaphore`、`LoadMonitor`、`last_activity_at` 后达 14 个。引入 `TaskManagerConfig` 结构体合并并发相关参数（`max_concurrent_syncs`、`max_concurrent_release_syncs`、`reserved_slots` 等），减少参数膨胀。

### 影响文件

- `crates/core/src/task_manager.rs` — 拆分信号量字段，RunningTask 新增 semaphore_kind，修改 submit/with_backoff_retry 逻辑，新增 available_release_permits()，引入 TaskManagerConfig
- `crates/server/src/state.rs` — 新增 `resolve_max_concurrent_release_syncs()`，传入两个值
- `crates/core/src/settings.rs` 或 `models.rs` — 新增 `max_concurrent_release_syncs` 字段
- `crates/server/src/scheduler_loop.rs` — 分别检查两类信号量可用数

## 文件比较优化

### mtime 快速路径

`sync.rs` 的 `files_equal()` 增加快速路径：

1. 比较文件 size（已有逻辑，`std::fs::metadata`）
2. **新增**：比较 mtime（`std::fs::metadata` 的 `modified()`）
3. size 和 mtime 都相同 → 判定文件相等，跳过逐字节内容比较
4. size 或 mtime 不同 → 回退到现有的逐字节内容比较（64KB 缓冲）

### mtime 精度说明

- NTFS / ext4：纳秒精度，可靠
- FAT32：2 秒精度，仍可用于快速跳过
- 跨设备同步时 mtime 可能因文件系统差异略有不同，此时回退到内容比较是安全兜底

### mtime 获取失败处理

- `modified()` 返回 `Err` 时回退到内容比较（视为 mtime 不同）
- 首次同步（目标文件不存在）时直接判定为不同，不尝试 mtime 比较
- touch 篡改可使内容不同但 mtime+size 相同的文件被误判为相等，此风险可接受

### 影响文件

- `crates/core/src/sync.rs` — 修改 `files_equal()` 函数（约 line 116-168）

## available_permits 准确化

### 问题

当前 `available_permits()` 直接返回 `self.semaphore.available_permits()`。由于 `submit()` 时不获取许可（在 `with_backoff_retry` 内获取），`available_permits()` 不反映已提交但未获取许可的任务，导致调度器可能过提交。

### 解决方案

`available_permits()` 改为返回 `effective_max - git_running_count`：
- `effective_max` = `effective_max_concurrency()`（考虑动态调节后的值）
- `git_running_count` = `running` HashMap 中 `semaphore_kind == Git` 的任务数

新增 `available_release_permits()` 返回 `max_concurrent_release_syncs - release_running_count`。

### 行为变更说明

`available_permits()` 返回值语义从信号量可用数改为有效容量减去运行数，属行为变更，调用方（`scheduler_loop`）需同步更新。

### 已知保守行为

- submit 后、acquire 前的窗口导致保守提交（少提交一个），此行为可接受
- backoff 期间（permit 已释放但任务仍在 running 中）导致保守，此行为可接受

### 影响文件

- `crates/core/src/task_manager.rs` — 修改 `available_permits()` 实现，新增 `available_release_permits()`
- `crates/server/src/scheduler_loop.rs` — 使用新的返回值

## 动态并发调节

### 负载监测器

新增 `LoadMonitor` 组件，通过 trait 接口注入（支持 mock 测试），使用 `sysinfo` crate（已是工作区依赖 v0.32）定期采样系统指标：

- **CPU 使用率**：`sysinfo::System::cpu_usage()`，每 10 秒采样
- **内存使用率**：`sysinfo::System::used_memory()` / `total_memory()`
- **磁盘可用空间**：已有 `disk_space::get_disk_usage()`

### 滞回控制

| 指标 | 高阈值（降低） | 低阈值（恢复） | 动作 |
| --- | --- | --- | --- |
| CPU 使用率 | > 80% | < 60% | 有效并发降至配置最大值的 50% |
| 内存使用率 | > 85% | < 70% | 有效并发降至配置最大值的 50% |
| 磁盘可用空间 | < 1GB | — | 停止接受新同步任务（已有行为） |

CPU 或内存处于"高"状态时，有效并发减半（向上取整，最小 1）。两者都恢复到"低"状态时，并发恢复。状态转换以 `info!` 级别记录触发指标和新的有效限制。

### 有效并发计算

`effective_max_concurrency()` 纳入 `TaskManager` trait，返回以下值的最小值：
- 配置的 `max_concurrent_syncs`
- 负载调节后的限制（如检测到高负载）
- 前台活动调节后的限制（如有近期活动）

调度器使用 `effective_max_concurrency()` 而非 `available_permits()` 来决定提交多少任务。

### 崩溃回退策略

LoadMonitor 后台线程崩溃或数据过期（> 60 秒未更新）时，`effective_max_concurrency()` 回退到配置最大值。启动后前 10 秒（首次采样完成前）使用配置最大值。

### 阈值常量

阈值为常量（本次迭代不可由用户配置）：
- `CPU_HIGH_THRESHOLD: f32 = 80.0`
- `CPU_LOW_THRESHOLD: f32 = 60.0`
- `MEM_HIGH_THRESHOLD: f32 = 85.0`
- `MEM_LOW_THRESHOLD: f32 = 70.0`
- `LOAD_SAMPLE_INTERVAL_SECS: u64 = 10`
- `LOAD_REDUCTION_FACTOR: f32 = 0.5`
- `LOAD_DATA_STALE_SECS: u64 = 60`

## 预留槽位

### 手动 vs 调度优先级

任务管理器为手动操作预留 1 个许可。预留检查在 `submit()` 时执行：
- 手动任务（`TaskSource::Manual`）检查 `effective_max` 全量（可以使用预留槽位）
- 调度任务（`TaskSource::Scheduled`）检查 `effective_max - reserved`（不可占用预留）

- `RESERVED_SLOTS_FOR_MANUAL: usize = 1`
- 调度器每轮提交最多 `effective_max - reserved` 个任务
- 手动 API 提交竞争全部许可（含预留）
- 不实现抢占：不取消运行中的调度任务为手动操作让路

### 边界降级

当 `effective_max <= reserved_slots` 时，`reserved` 降为 `max(0, effective_max - 1)`，确保调度器至少有 1 个槽位（当 `effective_max >= 1` 时）。

### 任务取消中断等待

任务取消时，正在等待信号量的任务也能被中断。使用 `tokio::select!` 包裹 `semaphore.acquire()` 和取消信号，避免取消的任务无限等待信号量。

### 手动同步检测

通过 API 端点提交的任务为"手动"（如 `POST /api/sync/:id/trigger`）。调度器提交的为"调度"。通过任务记录上的 `task_source: TaskSource` 字段区分（`TaskSource::Manual` vs `TaskSource::Scheduled`）。

## Release 并行下载

### 并发资产下载

`releases.rs` 的 `sync_releases()` 并行下载资产：

- 使用 `tokio::task::JoinSet`（已有依赖，不引入 `futures::stream`）管理并发下载
- `MAX_CONCURRENT_ASSET_DOWNLOADS: usize = 3`
- 每个资产下载保持独立可重试和现有退避逻辑
- 下载跳过逻辑（size 比较）在尝试下载前运行
- 校验和验证（SHA256）在每个资产完成后运行
- 校验和不匹配时：现有 `KeepExisting` / `SkipMismatched` 行为按资产生效
- 一个资产出错不取消其他进行中的下载；失败资产收集后报告

### Manifest 串行合并

下载结果在并行完成后串行合并到 manifest，避免并发写入 `&mut`。失败下载的资产 key 仍加入 `downloaded` 集合，防止旧版本被 `clean_old_releases` 清理。

### 磁盘空间预检

并行下载开始前检查 `sum(asset.size)` 是否小于 `available_disk_space`，避免下载中途磁盘空间耗尽。

### Release 信号量

Release 同步任务使用独立的 `release_semaphore` 控制任务级并发（限制同时运行的 Release 同步数）。并行下载在单个 Release 同步任务内使用独立的有界并发（3），不消耗任务级许可。

## 进程优先级

### Windows

`CliGitBackend` 的 `base_command()` 在 Windows 设置进程优先级：

使用 `creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS)`：
- `CREATE_NO_WINDOW`: 0x08000000
- `BELOW_NORMAL_PRIORITY_CLASS`: 0x00004000
- 合并: `creation_flags(0x08004000)`

### Linux

在 Linux 上通过 `nice -n 10 git ...` 启动（零依赖，命令前缀方式），或通过 `CommandExt` trait 的 `pre_exec` 钩子设置 `libc::setpriority`。

### 跨平台抽象

辅助函数 `set_low_priority(command: &mut Command)` 抽象平台特定逻辑。设置为 best-effort：失败时记 `warn!` 日志，继续执行。

### 超时影响

进程优先级降低可能延长同步时间，建议超时设置考虑此因素。

## 前台活动感知

### 活动跟踪中间件

新增 Axum 中间件 `activity_tracker` 记录最后 API 请求时间：

- 使用 `axum::middleware::from_fn` 模式，通过 `axum::extract::State` 提取 `AppState`（非 `rate_limit` 的全局 `OnceLock` 模式）
- 在 `AppState` 中存储 `last_activity_at: Arc<AtomicU64>`（Unix 时间戳秒）
- 对每个非 SSE、非健康检查的 API 请求更新
- SSE 流端点（`/api/events/stream`）不更新活动（长轮询会始终显示活动）

### 活动感知并发

任务管理器在计算 `effective_max_concurrency()` 时检查 `last_activity_at`：

- 如果 `now - last_activity_at < FRONTEND_ACTIVITY_WINDOW_SECS`（30），有效并发降至 `max(1, configured_max * FRONTEND_ACTIVITY_REDUCTION_FACTOR)`
- `FRONTEND_ACTIVITY_WINDOW_SECS: u64 = 30`
- `FRONTEND_ACTIVITY_REDUCTION_FACTOR: f32 = 0.5`

### 时钟回拨处理

使用 `saturating_sub` 处理系统时钟回拨，将 0 delta 视为"活跃"。

### AppState 变更

在 `AppState` 新增 `last_activity_at: Arc<AtomicU64>`，初始化为 0（无活动）。中间件通过 `store(current_unix_secs)` 更新。

### 多因素叠加

系统高负载（A1）和前台活动（A5）同时触发时，`effective_max_concurrency()` 返回两者调节后的最小值。持续前台活动导致并发始终 50% 是设计意图（保护前台）。

## Git 进度流式输出

### 进度捕获

git clone 进度通过逐行读取 stderr 在执行期间捕获：

- 将 `clone_shallow()` 从 `.output().await` 改为 spawn 进程并通过 `tokio::process::Command::stderr` 管道读取
- 解析匹配进度模式的行：`Receiving objects:  X% (Y/Z)` 或 `Counting objects: X%`
- 提取百分比并发出进度事件

### 非进度行收集

非进度 stderr 行（警告、错误信息）在 clone 完成后收集用于错误消息构造，避免信息丢失。

### 进度事件

进度通过现有 `EventBroadcaster` 广播：

- 事件类型：`sync_progress`，字段：`task_id`, `item_id`, `phase`（如 "counting", "receiving", "resolving"）, `percent`, `current`, `total`
- 事件节流为每任务每秒最多 1 个，避免 SSE 通道洪泛
- 前端 SSE 处理器已存在，可最小改动显示进度
- 无 SSE 客户端时进度事件被丢弃（broadcast channel 无接收者），节流已限制浪费
- 极小仓库无进度输出时不产生误导性 0% 事件

### 进度 trait 方法

`GitBackend` trait 包含 `clone_shallow_with_progress()` 方法，接受可选进度回调。

## GitBackend trait

### Trait 定义

```rust
#[async_trait]
pub trait GitBackend: Send + Sync {
    async fn clone_shallow(&self, url: &str, dest: &Path, branch: Option<&str>, proxy: Option<&str>, token: Option<&str>, platform: Option<&str>) -> Result<()>;
    async fn clone_shallow_with_progress(&self, url: &str, dest: &Path, branch: Option<&str>, proxy: Option<&str>, token: Option<&str>, platform: Option<&str>, progress: Option<ProgressCallback>) -> Result<()>;
    async fn sparse_checkout_set(&self, dest: &Path, paths: &[&str]) -> Result<()>;
    async fn sparse_checkout_disable(&self, dest: &Path) -> Result<()>;
    async fn rev_parse_head(&self, dest: &Path) -> Result<String>;
    fn log_commit_date(&self, dest: &Path) -> Result<String>;
}
```

### CLI 实现

`git.rs` 中的现有函数重构为 `CliGitBackend` 结构体，实现 `GitBackend` trait。`CliGitBackend` 持有 `git_path` 配置（无运行时状态，所有操作都是无状态 CLI 调用）。`sync.rs` 中的同步逻辑使用注入的 `Arc<dyn GitBackend>`。

### 后端选择

任务管理器或同步模块在构造时接收 `GitBackend` 实例。默认：`CliGitBackend::new(git_path)`。未来可通过实现 trait 添加后端。

## 按仓库路径去重并行

### 当前行为

任务管理器通过 `item_id` 检查同步项是否正在运行。两个指向同一仓库但不同 sparse-checkout 路径的同步项有不同的 `item_id`，已经可以并行运行。潜在问题是同一仓库被 clone 到同一目标目录 — 但 sparse-checkout 路径不同，目标目录也不同。

### 验证与实现

- 验证当前代码中不存在人为的同仓库锁
- 如果存在锁（如按仓库 URL），移除它并依赖 per-item `item_id` 去重
- 确保 `clone_shallow` 对每个同步项使用唯一目标目录（已是如此 — 每项有自己的目标路径）
- 添加测试用例：两个同仓库不同路径的同步项并行运行

## 实现顺序

1. **分离信号量**（P0#1）— 基础架构变更，其他项依赖
2. **文件比较 mtime 快速路径**（P0#2）— 独立小改动
3. **available_permits 准确化**（P0#3）— 依赖分离信号量
4. **GitBackend trait + CLI 重构**（P2#10）— 基础；后续改动基于此
5. **进程优先级**（P1#7）— 小改动，修改 CliGitBackend
6. **Git 进度流式输出**（P2#9）— 修改 CliGitBackend，使用 EventBroadcaster
7. **Release 并行下载**（P1#6）— 修改 releases.rs，独立
8. **前台活动中间件**（P1#8）— 新增中间件 + AppState 字段
9. **负载监测 + 动态并发**（P1#4）— 新增 LoadMonitor，修改 task_manager
10. **预留槽位**（P1#5）— 修改 scheduler_loop，依赖动态并发
11. **按仓库路径去重**（P2#11）— 验证 + 可能的小改动

## 文件影响

| 文件 | 变更 |
| --- | --- |
| `crates/core/src/task_manager.rs` | 拆分信号量，RunningTask 新增 semaphore_kind，effective_max_concurrency() 纳入 trait，available_release_permits()，负载监测集成，手动/调度任务来源，TaskManagerConfig，预留槽位 submit 时检查，tokio::select! 包裹 acquire |
| `crates/core/src/sync.rs` | files_equal() mtime 快速路径（含失败回退），使用 GitBackend trait |
| `crates/core/src/releases.rs` | 并行资产下载（tokio::task::JoinSet），manifest 串行合并，磁盘空间预检 |
| `crates/core/src/git.rs` | 重构为 CliGitBackend，新增 trait，进度流式输出，进程优先级 |
| `crates/server/src/scheduler_loop.rs` | 使用有效并发，预留槽位，分离信号量检查 |
| `crates/server/src/state.rs` | 新增 last_activity_at，resolve_max_concurrent_release_syncs() |
| `crates/core/src/settings.rs` 或 `models.rs` | 新增 max_concurrent_release_syncs 配置 |
| `crates/server/src/middleware/mod.rs` | 新增 activity_tracker 模块 |
| `crates/server/src/middleware/activity_tracker.rs` | 新文件：活动跟踪中间件（State 提取器模式） |
| `crates/core/src/load_monitor.rs` | 新文件：系统负载监测与滞回控制（trait 接口 + sysinfo 实现） |
| `crates/core/src/lib.rs` | 导出新模块 |
| `crates/core/Cargo.toml` | 添加 sysinfo 依赖（从工作区） |
| `crates/server/src/routes/mod.rs` | 应用 activity_tracker 中间件 |
| `frontend/src/` | 处理 sync_progress SSE 事件（最小改动） |
