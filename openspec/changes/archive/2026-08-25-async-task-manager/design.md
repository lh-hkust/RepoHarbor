## Context

当前同步架构是同步阻塞的，存在 6 个核心问题：HTTP handler 阻塞、无并发控制、无进度推送、无取消能力、`Command::output()` 阻塞 Tokio 线程、内存峰值过高。详细设计文档见 `docs/superpowers/specs/2026-08-25-async-task-manager-design.md`，包含 16 条决策记录和定量分析。

## Goals / Non-Goals

**Goals:**
- 异步任务管理：提交即返回 202 + task_id，后台执行
- 实时进度推送：SSE 推送 phase + counts
- 任务取消：软取消（CancellationToken + 阶段边界检查）
- 并发控制：Semaphore(4) + per-item 互斥（current_state 检查）
- 调度器重写：通过 TaskManager 提交，与手动同步共享 Semaphore
- 启动时孤儿任务清理
- 8 个关键 bug 修复（见 design spec Section 11）
- 前瞻性抽象：TaskManager trait、sql_dialect.rs

**Non-Goals:**
- 多进程 TaskManager（DbBackedTaskManager）
- LISTEN/NOTIFY 或 Redis pub/sub
- sqlx::AnyPool 或 RepositoryFactory
- 按数据库分目录的 migration
- 批量同步 UI

## Decisions

### D1: In-memory TaskManager + SSE（Approach B）
选择内存 TaskManager + SSE，平衡实时进度与低开销。单进程匹配 SQLite。替代方案：poll-only（无 phase detail）、DB-backed queue（overkill）。

### D2: broadcast::Sender 用于 SSE 进度
多订阅者，256-capacity channel 足够 ≤100 items。替代方案：watch::Sender（单订阅者）、mpsc（消费者独占）。

### D3: Semaphore(4) 默认并发
保守安全值；100 items @ 1h 频率 31 分钟完成。4→8 仅提升 ~1.8×（源码）/~1.3×（混合），8→16 <1.2×。

### D4: Semaphore 与 DB 连接池解耦
Semaphore 控制 CPU/网络/磁盘；DB pool 控制 DB 连接。不同瓶颈，不应耦合。

### D5: Phase+counts 仅在内存
避免 DB 写放大（3 writes/task vs 30+）。Phase 变化是临时状态。

### D6: spawn_blocking() 用于 git/磁盘操作
防止阻塞 Tokio worker 线程。git clone 5-60s 不能阻塞运行时。

### D7: 流式文件比较和下载
`files_equal()` 改 64KB 分块流式比较（内存从 2×file → 128KB）。`download_asset()` 改 `resp.chunk()` 流式写文件（内存从 1×asset → 64KB）。

### D8: TaskManager trait + InMemoryTaskManager
零成本抽象，未来可替换为 DbBackedTaskManager 而不改 API。

### D9: sql_dialect.rs
集中管理 SQL 方言差异（占位符、日期函数、upsert），使 PG/MySQL 迁移减少 50% 痛苦。

### D10-D16: 见设计文档 Section 2
- D10: 不引入 DB advisory locks / LISTEN/NOTIFY
- D11: 持久化 running 状态 + 孤儿清理
- D12: 保留 2-step preview→execute
- D13: Execute 复用 preview cache
- D14: 调度器通过 TaskManager 提交
- D15: 启用 SQLite WAL 模式
- D16: DB pool max_connections=4

## Risks / Trade-offs

- [内存状态丢失 on crash] → DB 记录存活，重启时标记 interrupted
- [SSE 增加代码复杂度] → moderate，但 phase+counts 是用户需求
- [单进程限制] → 匹配 SQLite 单写者模型，未来迁移 PG 时再引入多进程
- [preview cache 30min 过期] → 用户可能需要重新 preview，但比 5min 更宽松
- [Semaphore(4) 可能不足] → 可配置，通过 settings 调整
