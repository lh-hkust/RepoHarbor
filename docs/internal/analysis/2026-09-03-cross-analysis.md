# Change 3 `storage-stats` × Change 4 `api-rate-limit` 交叉分析报告

> 日期：2026-09-03
> 分析基于源码阅读，非方案文档推测

---

## Change 3: `storage-stats` — 存储统计仪表盘

### 遗漏的场景

1. **10K 文件截断导致数据不准确 — 方案完全未提及**
   - `count_files_and_size()` (`paths.rs:166-204`) 在文件数达到 10,000 时硬截断，且截断时 **size 归零**（`return (file_count, 0, true)`）
   - 方案说"复用 `count_files_and_size()`"，但存储统计场景下，一个中等仓库轻松超过 10K 文件。截断后用户看到的是 `10000 / 0 bytes`，完全误导
   - `DockEditPreviewItem` 已有 `truncated: bool` 字段（`models.rs:462`），说明截断在设计考虑范围内，但方案未提及如何处理

2. **缓存目录（git cache）占用未统计**
   - `resolve_cache_dir()` (`paths.rs:96-103`) 返回 `data_dir/cache`，每个 sync item 在 `cache_dir.join(&item.id)` 下有完整 git 浅克隆
   - `sync.rs:18` 显示 `prepare_source()` 在 `cache_dir` 下做 `clone_shallow`，这些缓存可能很大（尤其大仓库）
   - 方案只提"按渡口/仓库/同步项返回文件数和占用大小"，完全遗漏了 cache 目录的统计

3. **增量统计方案未考虑 — 可直接从 sync_tasks 表累计**
   - `sync_tasks` 表 (`sync_task.rs:5-26`) 每次同步都记录 `files_added`、`files_modified`、`files_deleted`
   - 方案选择"后台异步扫描文件系统"，但完全可以从 DB 聚合：`SUM(files_added) - SUM(files_deleted)` 得到净文件数
   - 这避免了文件系统扫描的开销和截断问题，且数据始终实时（每次同步后自动更新）

4. **缓存失效时机未定义**
   - 方案说"缓存结果避免重复扫描"，但未定义 TTL 和失效条件
   - 合理方案：同步任务完成后刷新缓存（`task_manager.rs:710-723` 中 `update_progress` 已有完成回调点）
   - 缺失：渡口编辑迁移文件后缓存也应失效

5. **并发扫描与同步任务争抢 I/O**
   - 后台扫描使用 `spawn_blocking`（如 `docks.rs:411` 所示），与同步任务的 git 操作竞争磁盘 I/O
   - 大仓库扫描可能耗时数分钟，期间同步性能下降

### 方向性偏差

1. **应优先做 DB 聚合统计，而非文件系统扫描**
   - 方案核心思路是"扫描文件系统 → 缓存"，但项目已有完整的 sync_tasks 记录
   - **正确方向**：从 `sync_tasks` 表聚合 `files_added/modified/deleted` 得到增量统计，首次全量扫描作为基线，之后每次同步完成后增量更新
   - 这将 O(N) 文件系统扫描降为 O(1) DB 查询

2. **"按同步项统计"的粒度可能不实用**
   - 用户真正关心的是"这个渡口占多少空间"和"这个仓库占多少空间"
   - 同步项级别的统计对普通用户过于细碎，应作为可展开的二级数据

### 过度设计

1. **前端"按大小排序的表格"足够，无需复杂仪表盘**
   - 方案提到"存储统计页面"，但核心需求是"知道哪个渡口/仓库占空间"
   - 在渡口列表和仓库列表中增加一列"占用大小"即可满足 80% 需求
   - 独立仪表盘页面可作为 P2 增强

### 建议调整

| 项 | 原方案 | 建议调整 |
|----|--------|----------|
| 数据来源 | 文件系统扫描 | sync_tasks 表 DB 聚合 + 首次基线扫描 |
| 10K 截断 | 未提及 | 如仍需扫描，移除截断或提高阈值至 100K |
| 缓存目录 | 未统计 | 增加 cache_dir 占用统计（独立项） |
| 缓存失效 | 未定义 | 同步完成 + 渡口迁移后自动刷新 |
| 前端 | 独立统计页面 | 列表增加"占用"列 + 可选详情页 |
| 实时性 | 扫描后缓存 | DB 聚合实时返回，无需缓存层 |

---

## Change 4: `api-rate-limit` — GitHub API 速率限制处理

### 遗漏的场景

1. **未区分两类速率限制**
   - **REST API**（`fetch_releases()` 在 `releases.rs:51-107`）：5000 req/hour（token 认证），`X-RateLimit-Remaining` 头适用
   - **Git 操作**（`git.rs:17` 的 `Command::new("git")`）：`clone_shallow` 和 `sparse_checkout_set` 走 git 协议，**不走 HTTP API**，但 GitHub 仍可能对 git 协议限流
   - 方案只提"HTTP 429 指数退避"和"解析 `X-RateLimit-Remaining`"，完全遗漏了 git clone/pull 的限流场景
   - `error.rs:49` 的 `from_git_stderr` 已检测 `"rate limit"` 关键字，说明 git 层面的限流是已知场景

2. **"超大仓库识别"的配额悖论**
   - 方案说"按文件数/commit 数阈值标记超大仓库"，但获取文件数和 commit 数需要调用 GitHub API（`/repos/{owner}/{repo}` 和 `/repos/{owner}/{repo}/commits`），**这本身也消耗配额**
   - 更合理的信号源：sync_tasks 表的 `files_added` 累计值（已有数据，零 API 消耗）

3. **退避重试在并发任务管理器中的行为未定义**
   - `task_manager.rs:193` 使用 `Semaphore::new(max_concurrent)`（测试确认 max=4）
   - 退避重试如果是"原地等待"（`tokio::time::sleep`），会占用 semaphore permit 长达数十秒，阻塞其他任务
   - 如果是"重新排队"，需要释放 permit 再重新 acquire，但调度器 60s 轮询可能来不及重新提交
   - 方案未说明选择哪种策略

4. **`fetch_releases()` 已部分处理 403 但不完整**
   - `releases.rs:75-85` 已检查 403 + `x-ratelimit-remaining == "0"` → 返回 `ApiRateLimit`
   - 但 **429 状态码完全未处理**（GitHub 对 API abuse 可能返回 429）
   - `download_asset()` (`releases.rs:240-281`) 完全没有速率限制检测
   - 方案应明确：在 `fetch_releases` 和 `download_asset` 两处都需要处理

5. **`X-RateLimit-Reset` 解析后的行动逻辑缺失**
   - 方案说"主动解析响应头"，但解析后做什么？
   - 合理行为：记录 `reset_time`，在调度器层面（`scheduler_loop.rs:43-93`）跳过该仓库的同步直到 reset 时间
   - 但方案未说明如何将速率限制状态传递给调度器

### 方向性偏差

1. **应优先"配额感知调度"而非"触发后重试"**
   - 方案核心是"429 → 退避重试"，这是**被动响应**
   - **正确方向**：在调度器层面（`scheduler_loop.rs:58-93`）检查全局剩余配额，接近耗尽时（如 < 100）暂停提交新同步任务
   - 被动重试的问题：4 个并发任务可能同时触发 429，退避后同时重试，形成 thundering herd

2. **"超大仓库降频"应基于历史数据而非 API 探测**
   - 方案说"按文件数/commit 数阈值标记"，但这是外部特征探测
   - **正确方向**：基于 sync_tasks 历史记录的 `files_added + files_modified` 趋势，自动识别"高变更量仓库"并降频
   - 这与 `adaptive-sync` change（P2）有重叠，应整合而非独立实现

### 过度设计

1. **"速率限制状态追踪"作为独立模块过重**
   - 方案提到"记录剩余配额，接近耗尽时降低调度频率"
   - 对于单用户镜像工具（max 4 并发），全局只需一个 `AtomicU32` 存储剩余配额 + 一个 `AtomicU64` 存储 reset 时间戳
   - 不需要独立的状态追踪模块

2. **指数退避 3 次重试可能不够**
   - GitHub rate limit window 是 1 小时。如果 429 触发时剩余配额为 0，需要等待最长 1 小时
   - 3 次指数退避（1s → 2s → 4s）总共 7 秒，远不够等待 rate limit reset
   - 应改为：解析 `X-RateLimit-Reset` 计算 wait 时间，直接 sleep 到 reset（或放弃当前任务，标记为 rate_limited）

### 建议调整

| 项 | 原方案 | 建议调整 |
|----|--------|----------|
| 核心策略 | 触发后重试 | 配额感知调度（调度前检查配额） |
| 429 处理 | 指数退避 3 次 | 解析 `X-RateLimit-Reset` → 精确等待或标记跳过 |
| 超大仓库识别 | API 探测文件数/commit 数 | 从 sync_tasks 历史聚合，零 API 消耗 |
| Git 操作限流 | 未提及 | `from_git_stderr` 已检测，增加重试逻辑 |
| 退避在并发中的行为 | 未定义 | 释放 permit + 标记 item 为 rate_limited，下次调度跳过 |
| 状态传递 | 未定义 | 全局 `AtomicU32` (remaining) + `AtomicU64` (reset_ts)，调度器读取 |
| 与 adaptive-sync 关系 | 独立 | 超大仓库降频逻辑应归入 adaptive-sync |

---

## 交叉分析：两个 Change 的关联点

1. **sync_tasks 表是共同数据源**
   - `storage-stats` 可从 sync_tasks 聚合文件数/大小
   - `api-rate-limit` 可从 sync_tasks 识别高变更量仓库
   - 建议：两个 change 共享一个 sync_tasks 聚合查询模块

2. **缓存目录是 storage-stats 的盲区但与 api-rate-limit 相关**
   - git cache 大小直接影响是否需要清理（`cache_ttl_days: 7` in `Settings`）
   - api-rate-limit 的"超大仓库降频"可减少 cache 重建频率
   - 建议：storage-stats 统计 cache 占用 → 触发 cache 清理 → 减少 git clone 次数 → 降低 API 调用

3. **调度器是共同修改点**
   - `scheduler_loop.rs:43-93` 的 `scheduler_tick` 需要同时支持：
     - storage-stats：同步完成后刷新统计缓存
     - api-rate-limit：提交前检查配额
   - 两个 change 不应各自修改调度器，应协调设计
