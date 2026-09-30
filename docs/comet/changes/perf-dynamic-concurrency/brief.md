# Outcome

RepoHarbor 的同步引擎成为"静默后台"工具：源码同步与 Release 同步各自独立调度互不阻塞，系统负载被动态感知以保护前台工作，git 进程以低优先级运行，文件比较跳过未修改内容。用户感知到的是同步不干扰而非同步很快。

# Scope

实现 VOC 分析报告（`docs/internal/analysis/2026-09-30-git-performance-voc-analysis.md`）中采纳和延后的全部 P0-P2 需求（共 11 项）。拒绝的方向（更换 Git 实现、集成第三方 Git Client）不在范围内。

## Source coverage

覆盖边界：§5.2 路线图中 P0（#1-3）、P1（#4-8）、P2（#9-11）全部条目，以及 §5.1 决策矩阵中采纳和延后的方向。§5.1 中拒绝的方向为 non-goal。

| 来源条目与位置 | 读取状态 | 需要保留的内容 | Spec 位置 | 验收 ID | 覆盖状态 | 理由 |
| --- | --- | --- | --- | --- | --- | --- |
| S1: §5.2 P0#1 分离源码/Release 信号量 | complete | 拆分单一 Semaphore 为 git_semaphore 和 release_semaphore，两类任务独立调度 | specs/sync-performance-optimization/spec.md §分离信号量 | A9 | covered | 当前有效需求 |
| S2: §3.2 单一信号量模型问题（资源维度混淆、互相阻塞） | complete | 源码同步消耗 CPU+IO，Release 同步消耗网络+IO，共享信号量导致互相阻塞 | specs/sync-performance-optimization/spec.md §分离信号量 | A9 | covered | S1 的上下文 |
| S3: §4.3 分离信号量影响范围（task_manager.rs, scheduler_loop.rs, state.rs, settings.rs） | complete | 变更文件和规模 | specs/sync-performance-optimization/spec.md §分离信号量 | A9 | covered | S1 的实现约束 |
| S4: §5.2 P0#2 文件比较 mtime 快速路径 | complete | files_equal() 先比较 mtime+size，相同则跳过逐字节内容比较 | specs/sync-performance-optimization/spec.md §文件比较优化 | A10 | covered | 当前有效需求 |
| S5: §3.1 文件比较策略（sync.rs:116-168，逐文件全量读取比较） | complete | 当前 O(n) 全量扫描未利用 mtime/size 快速跳过 | specs/sync-performance-optimization/spec.md §文件比较优化 | A10 | covered | S4 的上下文 |
| S6: §5.2 P0#3 available_permits 准确化 | complete | 返回 max - running_count 而非 semaphore.available_permits()，避免调度器过提交 | specs/sync-performance-optimization/spec.md §available_permits 准确化 | A11 | covered | 当前有效需求 |
| S7: §3.2 信号量获取时机（在 with_backoff_retry 循环内获取，非 submit 时获取） | complete | submit 时不获取信号量，worker 内获取；available_permits 不反映已提交但未获取的任务 | specs/sync-performance-optimization/spec.md §available_permits 准确化 | A11 | covered | S6 的上下文 |
| S8: §5.2 P1#4 动态并发调节（系统负载） | complete | sysinfo 采集 CPU/内存，滞回控制降低和恢复并发 | specs/sync-performance-optimization/spec.md §动态并发调节 | A1 | covered | 当前有效需求 |
| S9: §3.2 动态并发调节策略（CPU > 80% 降低，< 60% 恢复；内存 > 85% 降低） | complete | 阈值和滞回方法 | specs/sync-performance-optimization/spec.md §动态并发调节 | A1 | covered | S8 的实现细节 |
| S10: §5.2 P1#5 预留槽位（手动 > 调度） | complete | 手动同步有预留容量，不被调度器占满阻塞 | specs/sync-performance-optimization/spec.md §预留槽位 | A2 | covered | 当前有效需求 |
| S11: §3.2 优先级改进 — 预留槽位（1-2 个） | complete | 预留 1 个槽位给手动操作；不实现抢占 | specs/sync-performance-optimization/spec.md §预留槽位 | A2 | covered | S10 的实现细节 |
| S12: §5.2 P1#6 Release 资产并行下载 | complete | 单个 Release 同步任务内并行下载资产，有界并发 | specs/sync-performance-optimization/spec.md §Release 并行下载 | A3 | covered | 当前有效需求 |
| S13: §3.1 Release 下载串行（releases.rs:227-300，串行下载） | complete | 当前串行下载为瓶颈，用并行化 | specs/sync-performance-optimization/spec.md §Release 并行下载 | A3 | covered | S12 的上下文 |
| S14: §5.2 P1#7 进程优先级降低 | complete | git 子进程以降低的优先级运行：Windows SetPriorityClass，Linux nice/ionice | specs/sync-performance-optimization/spec.md §进程优先级 | A4 | covered | 当前有效需求 |
| S15: §5.2 P1#8 前台活动感知 | complete | API 中间件记录最后请求时间；30 秒内有活动时降低后台并发 | specs/sync-performance-optimization/spec.md §前台活动感知 | A5 | covered | 当前有效需求 |
| S16: §3.2 前台活动（30 秒活动 → 50% 并发） | complete | 阈值和降低比例 | specs/sync-performance-optimization/spec.md §前台活动感知 | A5 | covered | S15 的实现细节 |
| S17: §5.2 P2#9 Git 进度流式输出 | complete | git clone 进度捕获并通过 SSE 事件流式输出到前端 | specs/sync-performance-optimization/spec.md §Git 进度流式输出 | A6 | covered | 当前有效需求 |
| S18: §5.2 P2#10 GitBackend trait 抽象 | complete | 提取 git 操作 trait，现有 CLI 实现重构到 trait 后 | specs/sync-performance-optimization/spec.md §GitBackend trait | A7 | covered | 延后项，当前实现 |
| S19: §4.2 价值评估 — GitBackend trait（P2，架构准备） | complete | 架构灵活性，为未来扩展留空间 | specs/sync-performance-optimization/spec.md §GitBackend trait | A7 | covered | S18 的上下文 |
| S20: §5.2 P2#11 按仓库路径去重并行 | complete | 同一仓库不同路径可以安全并行同步 | specs/sync-performance-optimization/spec.md §按仓库路径去重并行 | A8 | covered | 当前有效需求 |
| S21: §5.1 决策矩阵 — 拒绝：更换 Git 实现（libgit2/gix） | complete | 拒绝：违背低资源定位，sparse-checkout 兼容性风险，ROI 低 | — | — | non-goal | VOC 明确拒绝 |
| S22: §5.1 决策矩阵 — 拒绝：集成第三方 Git Client | complete | 拒绝：违背无依赖设计，增加分发复杂度 | — | — | non-goal | VOC 明确拒绝 |
| S23: §3.1 资源消耗模型（15-25MB RSS 目标 vs 4 并发 git 子进程） | complete | 内存目标与并发的矛盾；动态调节解决此矛盾 | specs/sync-performance-optimization/spec.md §动态并发调节 | A1 | covered | S8 的上下文 |
| S24: §3.2 预览任务消耗同步槽位 | complete | Preview/ReleasePreview 也走信号量，预览任务占用同步槽位 | specs/sync-performance-optimization/spec.md §分离信号量 | A9 | covered | 分离信号量时需处理预览任务归属 |
| S25: §3.1 文件复制串行化（sync.rs:224-269，std::fs::copy 逐文件串行复制） | complete | VOC 识别为 ⭐⭐⭐ 瓶颈但 P0-P2 路线图未采纳 | — | — | non-goal | 本期不优化文件复制并行化 |
| S26: §3.2 信号量不可动态调整（Semaphore::new 启动时固定） | complete | 动态调节通过 effective_max_concurrency() 实现而非调整 Semaphore 大小 | specs/sync-performance-optimization/spec.md §动态并发调节 | A1 | covered | 动态调节机制说明 |

# Non-goals

- 更换 Git 实现为 libgit2 或 gitoxide（VOC 拒绝：ROI 低，兼容性风险）
- 集成第三方 Git Client（VOC 拒绝：违背无依赖设计）
- 抢占正在运行的 git clone / HTTP 下载（VOC 指出无法安全暂停；替代方案为预留槽位 A2 和动态并发降低 A1）
- 改变 `git clone --depth 1 --sparse` 的网络传输策略（已最优）
- 文件复制的并行化（`sync.rs` 中的 `std::fs::copy` 串行复制，VOC 识别为瓶颈但 P0-P2 未采纳）
- PID 控制器或自适应并发算法（使用简单阈值 + 滞回控制，非 PID）
- 用户可配置的负载阈值（阈值为编译时常量，本次迭代不可由用户配置）

# Acceptance examples

Scenario: 源码同步与 Release 同步使用独立信号量互不阻塞
- 源码同步任务使用 git_semaphore，Release 同步任务使用 release_semaphore
- 4 个 Release 大文件下载占满 release_semaphore 时，源码同步仍可通过 git_semaphore 执行
- 新增 max_concurrent_release_syncs 配置项（默认 2，范围 1-20），与 max_concurrent_syncs 独立
- 预览任务归属：submit_preview 走 git_semaphore，submit_release_preview 走 release_semaphore
- running HashMap 通过 RunningTask 中的 semaphore_kind 字段区分任务所属信号量
- max_concurrent_release_syncs 配置项可设置、可持久化、可解析，范围校验拒绝 0 和负数

Scenario: 文件比较使用 mtime 快速路径跳过未修改文件
- files_equal() 先比较文件 size，再比较 mtime
- size 和 mtime 都相同则判定文件相等，跳过逐字节内容比较
- size 或 mtime 不同时回退到现有的逐字节内容比较
- mtime 获取失败（modified() 返回 Err）时回退到内容比较（视为 mtime 不同）
- 首次同步（目标文件不存在）时直接判定为不同，不尝试 mtime 比较
- 大仓库同步时显著减少不必要的 I/O
- mtime 快速路径存在已知限制：touch 篡改可使内容不同但 mtime+size 相同的文件被误判为相等，此风险可接受

Scenario: available_permits 返回准确的可用容量
- available_permits() 返回 effective_max - git_running_count
- available_release_permits() 返回 max_concurrent_release_syncs - release_running_count
- git_running_count 和 release_running_count 从 running HashMap 按 semaphore_kind 过滤获取
- 调度器基于准确容量提交任务，不会过提交
- 手动提交的任务也被计入 running_count
- submit 后、acquire 前的窗口导致保守提交（少提交一个），此行为可接受
- backoff 期间（permit 已释放但任务仍在 running 中）导致保守，此行为可接受
- available_permits() 返回值语义从信号量可用数改为有效容量减去运行数，属行为变更，调用方需同步更新

Scenario: 系统高 CPU 负载时自动降低同步并发
- 系统 CPU 使用率超过 80% 时，任务管理器降低后台同步任务的有效并发
- CPU 使用率降至 60% 以下时，并发恢复到配置的最大值
- 内存使用率超过 85% 时也触发并发降低
- 调节使用滞回控制（不在阈值边界振荡）
- 系统高负载（A1）和前台活动（A5）同时触发时，effective_max_concurrency() 返回两者调节后的最小值
- LoadMonitor 后台线程崩溃或数据过期（> 60 秒未更新）时，回退到配置最大值
- 启动后前 10 秒（首次采样完成前）使用配置最大值
- LoadMonitor 通过 trait 接口注入，单元测试可 mock

Scenario: 手动同步不被调度器阻塞
- 调度器填满除一个许可外的所有槽位时，手动同步请求仍能成功
- 调度器为手动操作预留至少 1 个槽位
- 手动同步优先级高于调度同步
- 当 effective_max <= reserved_slots 时，reserved 降为 effective_max - 1（确保调度器至少有 1 个槽位，当 effective_max >= 1 时）
- 预留槽位在 submit 时检查：手动任务检查 effective_max 全量，调度任务检查 effective_max - reserved
- 任务取消时，正在等待信号量的任务也能被中断（tokio::select! 包裹 acquire）

Scenario: Release 资产并行下载
- 同步包含多个资产的 Release 时，资产并行下载（最多 3 个并发）
- 总下载时间相比串行下载减少
- 单个资产下载失败不取消其他进行中的下载；失败资产收集后报告
- 校验和不匹配时，KeepExisting / SkipMismatched 行为按资产生效，不影响其他并行下载
- 下载结果在并行完成后串行合并到 manifest（避免并发写入 &mut）
- 失败下载的资产 key 仍加入 downloaded 集合，防止旧版本被 clean_old_releases 清理
- 并行下载开始前检查 sum(asset.size) 是否小于 available_disk_space

Scenario: git 子进程以低优先级运行
- Windows 上 git.exe 进程优先级为 BELOW_NORMAL
- Linux 上 git 进程 nice 值为 +10
- git 操作不抢占前台 CPU
- 子进程自动继承优先级（Windows creation_flags 和 Linux nice 均如此）
- set_low_priority 失败时记 warn 日志，继续执行（best-effort）
- 进程优先级降低可能延长同步时间，建议超时设置考虑此因素
- 此验收项需要平台特定手动验证（cargo test 仅验证函数不 panic）

Scenario: 前台活动降低后台并发
- 收到 API 请求时更新最后活动时间戳
- 30 秒内有活动时，后台同步并发降低到配置最大值的 50%
- 活动停止后 30 秒静默期恢复并发
- SSE 流端点和健康检查端点不更新活动时间
- last_activity_at 初始化为 0，启动后正确判定为无活动
- 系统时钟回拨时使用 saturating_sub 处理，将 0 delta 视为"活跃"
- 持续前台活动导致并发始终 50% 是设计意图（保护前台）

Scenario: git clone 进度流式输出到前端
- git clone 期间从 stderr 捕获进度输出
- 进度事件通过 SSE 广播到已连接的前端客户端
- 前端显示 clone 进度百分比
- 事件节流为每任务每秒最多 1 个，避免 SSE 通道洪泛
- 非进度 stderr 行（警告、错误信息）在 clone 完成后用于错误消息构造
- 极小仓库无进度输出时不产生误导性 0% 事件
- 无 SSE 客户端时进度事件被丢弃（broadcast channel 无接收者），节流已限制浪费
- 此验收项需要前后端双重验证

Scenario: GitBackend trait 抽象
- trait GitBackend 定义 git 操作（clone, sparse_checkout 等）
- trait 方法签名匹配实际代码：clone_shallow 包含 token 和 platform 参数，sparse_checkout_set 接受 &str，log_commit_date 为同步方法
- 现有 CLI 实现重构为实现该 trait 的 CliGitBackend
- CliGitBackend 持有 git_path 配置，无运行时状态
- 未来后端可不修改同步逻辑即可添加

Scenario: 同一仓库不同路径并行同步
- 两个指向同一仓库但不同 sparse-checkout 路径的同步项可并行执行
- 不存在对同一仓库的人为串行化
- 同一仓库不同分支也可并行（不同 item_id，不同缓存目录）

# Constraints and invariants

- 15-25MB RSS 内存目标（主进程，不含短暂的 git 子进程）；加入 sysinfo LoadMonitor 后需验证空闲 RSS 不超过 25MB
- sysinfo 为纯 Rust crate，不增加二进制体积；core crate 需新增 `sysinfo = { workspace = true }` 依赖
- 不抢占正在运行的操作（git clone / HTTP 下载无法安全暂停）
- 现有 API 兼容性维持 — REST 端点无破坏性变更
- 现有 SSE 事件格式维持 — 新事件使用同一 broadcaster
- 跨平台：Windows 和 Linux 都需支持进程优先级设置
- max_concurrent_syncs 保持为配置上限；动态调节只在此值以下降低
- 设置变更对新任务生效，不对运行中的任务生效；信号量大小在创建时固定，设置变更需重启服务生效（动态调节通过 effective_max_concurrency() 而非调整 Semaphore 大小实现）
- available_permits() 返回值语义变更（从信号量可用数改为有效容量减去运行数），属行为变更，调用方（scheduler_loop）需同步更新
- Linux nice 命令前缀方式无需新依赖；如使用 pre_exec + libc::setpriority 则需确认 libc 是否已是依赖
- Release 并行下载使用 tokio::task::JoinSet（已有依赖），不引入 futures::stream
- 进程优先级设置为 best-effort（失败时 warn 日志，继续执行）
- EventBroadcaster 进度事件为 best-effort（通道满时可丢弃）

# Decisions

- D1: 分离信号量：git_semaphore 控制 max_concurrent_syncs（默认 4），release_semaphore 控制 max_concurrent_release_syncs（默认 2）。submit_preview 走 git_semaphore，submit_release_preview 走 release_semaphore（Release 预览消耗网络带宽，与 Release 同步同类）。Agent 决策。
- D2: running HashMap 区分任务类型：RunningTask 新增 semaphore_kind 字段标识所属信号量。available_permits() 按 semaphore_kind 过滤计算 git_running_count，新增 available_release_permits() 计算 release_running_count。Agent 决策。
- D3: 文件比较 mtime 快速路径：先比较 size（已有），再比较 mtime；两者都相同则跳过内容比较。mtime 获取失败时回退到内容比较。touch 篡改风险可接受。Agent 决策。
- D4: available_permits 准确化：返回 effective_max - running_count（按信号量类型过滤）。submit→acquire 窗口和 backoff 期间的保守行为可接受。Agent 决策。
- D5: 预留槽位实现：在 submit 时检查信号量可用性——手动任务检查 effective_max 全量，调度任务检查 effective_max - reserved。当 effective_max <= reserved 时，reserved 降为 max(0, effective_max - 1)。取消等待信号量的任务用 tokio::select! 包裹 acquire。Agent 决策。
- D6: 滞回阈值：CPU > 80% 降低，< 60% 恢复；内存 > 85% 降低，< 70% 恢复。来自 VOC §3.2。Agent 决策。
- D7: LoadMonitor 崩溃回退：数据过期（> 60 秒未更新）或线程不可用时，effective_max_concurrency() 回退到配置最大值。启动后首次采样完成前使用配置最大值。LoadMonitor 通过 trait 注入以支持 mock 测试。Agent 决策。
- D8: Release 并行下载：最多 3 个并发资产下载，使用 tokio::task::JoinSet。下载结果在并行完成后串行合并到 manifest。失败资产 key 仍加入 downloaded 集合。并行开始前检查总资产大小 vs 可用磁盘空间。Agent 决策。
- D9: 进程优先级：Windows = BELOW_NORMAL_PRIORITY_CLASS via creation_flags；Linux = nice -n 10 命令前缀（零依赖）。best-effort，失败时 warn 日志。Agent 决策。
- D10: 前台活动窗口：30 秒活动 → 50% 并发。来自 VOC §3.2。使用 saturating_sub 处理时钟回拨。中间件通过 axum::extract::State 提取 AppState（非 rate_limit 的全局静态模式）。Agent 决策。
- D11: git 进度：捕获 stderr 逐行读取，解析进度行，非进度行收集用于错误消息。通过现有 EventBroadcaster 广播，每任务每秒最多 1 个事件。Agent 决策。
- D12: GitBackend trait 签名匹配实际代码：clone_shallow 包含 token 和 platform 参数，sparse_checkout_set 接受 &str，log_commit_date 为同步方法。CliGitBackend 持有 git_path 配置。Agent 决策。
- D13: 按仓库路径去重：如存在同仓库锁则移除；依赖 per-item item_id 去重。Agent 决策。
- D14: 动态并发使用 sysinfo crate（工作区已有 v0.32，core crate 需新增依赖）。Agent 决策。
- D15: max_concurrent_release_syncs 新增配置项，存储在 settings 表，默认值 2，范围 1-20。Agent 决策。
- D16: effective_max_concurrency() 纳入 TaskManager trait，调度器通过 Arc<dyn TaskManager> 调用。Agent 决策。
- D17: 构造函数参数膨胀：InMemoryTaskManager::new() 已有 11 个参数，新增 release_semaphore、LoadMonitor、last_activity_at 后达 14 个。引入 TaskManagerConfig 结构体合并并发相关参数。Agent 决策。
- D18: A1（系统负载）和 A5（前台活动）同时触发时，effective_max_concurrency() 返回两者调节后的最小值。Agent 决策。
- D19: available_permits() 和 available_release_permits() 纳入 TaskManager trait。保留旧 available_permits() 语义变更，不新增方法名。Agent 决策。

# Open questions

无阻塞问题。所有决策均为 VOC 报告建议范围内的实现选择，经三个并行 subagent 审视后确认可行性。审视发现的 4 个严重问题和 12 个中等问题已在 Decisions 中给出解决方案。

# Verification expectations

- `cargo build --release -p repoharbor-server` 编译无错误
- `cargo build -p repoharbor-core` core crate 独立编译通过
- `cargo test --workspace` 通过所有现有和新测试（含 mock LoadMonitor 单元测试）
- `cargo clippy -- -D warnings` 通过
- `cargo fmt --check` 通过
- 新单元测试：分离信号量逻辑、文件比较 mtime 快速路径（含 mtime 失败回退）、available_permits/available_release_permits 准确性、负载监测滞回（mock）、预留槽位逻辑（含 effective_max<=reserved 边界）、Release 并行下载（含 manifest 合并）、进程优先级函数不 panic、max_concurrent_release_syncs 配置项设置/校验
- 现有测试继续通过（无回归）
- 前端构建和测试：`cd frontend && npm ci && npm run build && npm test`（如 SSE 事件处理需要变更）
- 手动验证项：A4（进程优先级，需平台特定验证子进程实际优先级）、A6（SSE 广播到前端，需前后端双重验证）
- 内存验证：主进程空闲 RSS（不含 git 子进程）不超过 25MB
