## Context

当前 GitHub API 限流处理仅有检测无恢复：`fetch_releases()` 收到 403 时检测到配额耗尽返回 `SyncError::ApiRateLimit`，但不重试、不退避、不调度。调度循环固定间隔轮询，提交同步任务时不检查 API 配额。多个并发 release 同步可能同时消耗 API 配额。

关键约束：
- 当前所有 GitHub API 调用均为未认证（60 请求/小时，按 IP 限流）
- git 的 GitHub 认证（SSH key/HTTPS credential）与 REST API 认证是独立体系，当前 `fetch_releases()` 不感知 git 凭证
- 配额追踪基于实际 API 响应 headers，不硬编码上限值——未来支持 Token 认证后 `x-ratelimit-limit` 自动返回 5000，无需修改配额追踪逻辑
- 使用 `reqwest` HTTP 客户端
- 并发控制通过 `Arc<Semaphore>`（默认 4 permits）
- 任务状态通过 `InMemoryTaskManager` 管理
- 前端通过 SSE 接收任务进度事件

参见 proposal.md - Why 了解动机。

## Goals / Non-Goals

**Goals:**
- 实现全局 GitHub API 配额状态追踪，每次 API 响应后更新
- 调度器在配额不足时主动跳过 API 消耗型任务
- 限流时自动退避重试，退避期间释放 Semaphore permit
- 提供 `GET /api/github/quota` 端点供前端查询配额状态
- 前端展示配额状态和恢复倒计时

**Non-Goals:**
- 不增加 GitHub Token 认证支持（独立能力，不在本 change 范围）
- 不修改 git 操作的限流处理（git 操作走 SSH/HTTPS 协议，与 REST API 限流特性不同）
- 不修改数据库 schema
- 不引入新外部依赖
- 不实现跨 GitHub 账号的配额隔离（当前仅匿名配额）

## Decisions

### D1: 全局配额状态使用 `Arc<RwLock<QuotaState>>` 共享

**选择**：使用 `Arc<RwLock<QuotaState>>` 作为全局配额状态的共享机制，通过 `AppState` 传递。

**理由**：
- 配额状态是全局唯一的（当前仅匿名配额），不需要按仓库或用户隔离
- 读多写少（前端轮询读，API 响应写），`RwLock` 适合此场景
- 与现有 `AppState` 模式一致（如 `scheduler_enabled` 使用 `Arc<AtomicBool>`）

**备选方案**：
- `Mutex<QuotaState>`：简单但读性能不如 `RwLock`
- `tokio::sync::watch`：适合广播但需要订阅模式，前端轮询更简单
- 数据库存储：过度设计，配额状态是瞬态数据

### D2: 退避期间释放 Semaphore permit 的「暂停-恢复」机制

**选择**：在 `InMemoryTaskManager` 中引入 `TaskPhase::Backoff` 状态，退避时释放 permit 并注册一个 `tokio::spawn` 定时器在恢复时间到达后重新获取 permit 并继续执行。

**理由**：
- 释放 permit 是核心需求——退避等待可能长达 1 小时，不释放会严重浪费并发资源
- 使用 `tokio::spawn` 定时器而非阻塞等待，不占用 tokio worker 线程
- 任务状态保持 `running`，但通过 `TaskPhase::Backoff` 区分正常执行和退避等待

**备选方案**：
- 将任务标记为 `pending` 并重新排队：丢失任务上下文，且可能被调度器误判为已完成
- 使用 `tokio::time::sleep` 在 worker 内等待：不释放 permit，违背核心需求
- 引入独立的「等待队列」：增加复杂度，且与现有 Semaphore 模式冲突

### D3: 配额门控在调度器层面实现

**选择**：在 `scheduler_tick()` 中提交任务前检查配额状态，而非在 `TaskManager::submit()` 中拒绝。

**理由**：
- 配额门控是调度策略，属于调度器职责
- `TaskManager` 是通用任务管理器，不应耦合 GitHub API 特定逻辑
- 手动触发的同步不应被配额门控阻止（用户明确意图），只有调度器触发的才需要门控

**备选方案**：
- 在 `TaskManager::submit()` 中检查配额：会阻止手动同步，不合理
- 在 API 路由层拒绝请求：过早，且调度器不经过路由层

### D4: 配额阈值通过 settings 管理

**选择**：使用现有 `settings` 表存储 `api_quota_threshold`，默认值 5。

**理由**：
- 与现有设置管理模式一致（`scheduler_enabled`、`default_proxy` 等）
- 用户可通过 `PUT /api/settings` 动态调整
- 无需数据库 schema 变更（settings 表是 key-value 结构）

### D5: `SyncError::ApiRateLimit` 扩展携带 `reset_at` 字段

**选择**：将 `ApiRateLimit` 变体从无字段改为 `ApiRateLimit { reset_at: Option<DateTime<Utc>> }`。

**理由**：
- 前端和调度器需要恢复时间信息来展示和决策
- `Option` 兼容无法获取 `reset_at` 的场景
- 不改变错误 category 映射（仍为 `"api_rate_limit"`），向后兼容

**备选方案**：
- 新增独立的 `ApiRateLimitWithReset` 变体：增加枚举复杂度，且语义相同
- 在错误 message 字符串中编码时间信息：不可靠，解析困难

### D6: 前端配额展示放在设置页面

**选择**：在设置页面添加"GitHub API 配额"区域，而非全局状态栏。

**理由**：
- 配额信息是低频关注内容，不需要占据常驻 UI 空间
- 设置页面已有系统状态展示（调度器状态），配额状态自然归入
- 减少前端改动范围

**备选方案**：
- 顶部状态栏常驻展示：占据宝贵 UI 空间，配额变化不频繁
- 独立的"系统状态"页面：当前项目无此页面，过度设计

## Risks / Trade-offs

- **[Risk] 匿名配额 60 请求/小时可能仍然不够用** → 本 change 优化的是配额利用效率，不增加配额上限。后续可通过支持 GitHub Token 认证（5000 请求/小时）解决，但不在本 change 范围
- **[Risk] 退避期间任务状态 `running` 可能误导前端** → 通过 SSE 事件中的 `phase` 字段区分 `executing` 和 `backoff`，前端可展示"等待配额恢复"而非"同步中"
- **[Risk] `x-ratelimit-reset` 时区处理** → GitHub 返回 UTC 时间戳，使用 `chrono::DateTime<Utc>` 统一处理，前端负责本地化显示
- **[Trade-off] 配额状态是内存态，重启后丢失** → 可接受，配额状态是瞬态数据，重启后首次 API 调用会重新获取
- **[Trade-off] 不区分不同 GitHub 仓库的配额消耗** → 匿名配额是全局共享的，无需按仓库区分