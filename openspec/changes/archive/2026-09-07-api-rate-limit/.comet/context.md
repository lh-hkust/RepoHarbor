# Comet Design Handoff

- Change: api-rate-limit
- Phase: design
- Mode: compact
- Context hash: 4949ca0728e0bc4e4d04e7fde14c73212dfde9250fc54e13b89b5e0f959d0409

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/api-rate-limit/proposal.md

- Source: openspec/changes/api-rate-limit/proposal.md
- Lines: 1-42
- SHA256: 7e7cf14b732d7f8152676c02366f4923ec0cc29b5430a58b3c71d4a4c773835c

```md
## Why

当前 GitHub API 速率限制处理仅有**检测**，无**恢复**和**预防**：

- `fetch_releases` 收到 403 时检测到配额耗尽，但不重试、不退避、不调度
- 调度循环固定间隔轮询，提交同步任务时不检查 API 配额
- 多个并发 release 同步可能同时消耗 API 配额

交叉分析关键发现：
1. 仅在触发限流后报错是不够的，需要主动配额感知以预防限流
2. 识别大仓库时若依赖 API 探测，会与配额节约目标矛盾
3. 退避等待期间不应阻塞并发资源
4. REST API 限流与 git 操作限流特性不同，需区别对待

## What Changes

- 跟踪 GitHub API 速率限制状态（剩余配额、重置时间）
- 调度前检查配额，配额不足时跳过 API 消耗型任务
- 触发限流时自动退避重试，且退避期间不占用并发资源
- 利用本地同步历史数据识别大仓库，避免额外 API 调用
- 限流错误应携带配额恢复时间信息
- 提供配额状态查询能力

## Capabilities

### New Capabilities

- `api-quota-aware-scheduling`: 配额不足时暂停 API 消耗型同步任务
- `api-rate-limit-backoff`: 触发限流时自动退避并重试，不阻塞并发资源
- `rate-limit-status-query`: 配额状态查询——前端可查看当前 GitHub API 剩余配额和恢复时间

### Modified Capabilities

- `release-sync`: 增加限流退避重试能力，错误信息包含配额恢复时间
- `scheduler`: 增加配额门控能力

## Impact

- **代码**：涉及 release 同步、调度循环、任务管理、错误类型、统计路由、前端状态展示
- **依赖**：无预期新增
- **数据库**：无 schema 变更
- **API**：新增配额状态查询端点
- **测试**：需覆盖配额感知调度、限流退避重试、并发资源释放场景
```

## openspec/changes/api-rate-limit/design.md

- Source: openspec/changes/api-rate-limit/design.md
- Lines: 1-115
- SHA256: ad1a5c03e58dae0e66ef100ceb09b50584bfc0a5b756762133d2f76447caf466

[TRUNCATED]

```md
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

```

Full source: openspec/changes/api-rate-limit/design.md

## openspec/changes/api-rate-limit/tasks.md

- Source: openspec/changes/api-rate-limit/tasks.md
- Lines: 1-53
- SHA256: 4ff1d05a57e58156d564308c2c266fcd8e8aee5d974e01443959a0697d6fa4ac

```md
## 1. 配额状态核心模块

- [ ] 1.1 在 `crates/core/src/` 新建 `quota.rs`，定义 `QuotaState` 结构体（`remaining: Option<u32>`, `limit: Option<u32>`, `reset_at: Option<DateTime<Utc>>`, `updated_at: Option<DateTime<Utc>>`）和 `QuotaTracker`（`Arc<RwLock<QuotaState>>`），验证编译通过
- [ ] 1.2 实现 `QuotaTracker::update_from_headers(&self, headers: &HeaderMap)` 方法，解析 `x-ratelimit-limit`、`x-ratelimit-remaining`、`x-ratelimit-reset` headers 并更新状态，编写单元测试验证 header 解析逻辑
- [ ] 1.3 实现 `QuotaTracker::status(&self) -> QuotaStatus` 方法，返回配额状态快照（含 `reset_in_secs` 计算），验证过期数据返回 null
- [ ] 1.4 实现 `QuotaTracker::is_quota_low(&self, threshold: u32) -> bool` 方法，编写单元测试验证阈值判断逻辑
- [ ] 1.5 在 `AppState` 中添加 `quota_tracker: QuotaTracker` 字段，在 `AppState::new()` 中初始化，验证编译通过

## 2. 错误类型扩展

- [ ] 2.1 将 `SyncError::ApiRateLimit` 从无字段变体改为 `ApiRateLimit { reset_at: Option<DateTime<Utc>> }`，更新所有 match 分支和 `category()` 方法，验证编译通过
- [ ] 2.2 更新 `SyncError::from_git_stderr()` 中 rate limit 分支，构造 `ApiRateLimit { reset_at: None }`，验证现有测试通过
- [ ] 2.3 更新 `crates/server/src/routes/error.rs` 中 `ApiRateLimit` 的 HTTP 响应，在 error message 中包含恢复时间信息，验证编译通过

## 3. API 响应配额追踪

- [ ] 3.1 修改 `fetch_releases()` 函数签名，增加 `quota_tracker: QuotaTracker` 参数，在成功响应（200）和错误响应（403/429）中调用 `quota_tracker.update_from_headers()`，验证编译通过
- [ ] 3.2 修改 `download_asset()` 函数签名，增加 `quota_tracker: QuotaTracker` 参数，在响应中更新配额状态，验证编译通过
- [ ] 3.3 增加 HTTP 429 状态码处理逻辑：当收到 429 时解析 rate limit headers 并返回 `ApiRateLimit` 错误（而非忽略），编写测试验证

## 4. 限流退避重试机制

- [ ] 4.1 在 `task_manager.rs` 中定义 `TaskPhase` 枚举（`Executing`, `Backoff`），在 `RunningTask` 结构体中添加 `phase: TaskPhase` 字段，验证编译通过
- [ ] 4.2 实现 `InMemoryTaskManager::enter_backoff()` 方法：释放 Semaphore permit，设置 `TaskPhase::Backoff`，注册 `tokio::spawn` 定时器在 `reset_at` 后重新获取 permit 并恢复执行，验证编译通过
- [ ] 4.3 在 `run_release_worker()` 和 `run_release_preview_worker()` 中集成退避逻辑：捕获 `ApiRateLimit` 错误后调用 `enter_backoff()` 而非直接返回失败，验证编译通过
- [ ] 4.4 实现退避重试计数器（最多 3 次），超过限制后返回 `ApiRateLimit` 错误，编写测试验证重试次数限制
- [ ] 4.5 在 SSE `TaskEvent::PhaseChange` 中添加 `phase` 字段（`executing`/`backoff`），前端可区分正常执行和退避等待状态

## 5. 调度器配额门控

- [ ] 5.1 在 `scheduler_tick()` 中提交任务前检查 `quota_tracker.is_quota_low(threshold)`，配额不足时跳过 API 消耗型任务（release 类型和首次 clone），验证编译通过
- [ ] 5.2 在跳过日志中记录配额恢复时间信息（"配额不足，跳过同步项 X，预计 N 分钟后恢复"），验证日志输出
- [ ] 5.3 在 settings 中添加 `api_quota_threshold` 配置项（默认 5），通过 `PUT /api/settings` 可修改，验证配置读写

## 6. 配额状态查询 API

- [ ] 6.1 在 `crates/server/src/routes/` 新建 `quota.rs`，实现 `GET /api/github/quota` 端点，返回 `QuotaStatus` JSON，验证编译通过
- [ ] 6.2 实现"配额数据过期时触发轻量 API 调用刷新"逻辑：当 `reset_at` 已过去时，发起一次 `HEAD https://api.github.com/rate_limit` 请求获取最新配额，验证刷新逻辑
- [ ] 6.3 在 `AppState` 路由中注册 quota 路由，验证端点可访问
- [ ] 6.4 编写集成测试验证 `GET /api/github/quota` 返回正确格式

## 7. 前端配额状态展示

- [ ] 7.1 在 `frontend/src/api.ts` 中添加 `getGithubQuota()` API 调用函数，验证 TypeScript 编译通过
- [ ] 7.2 在 `frontend/src/domain.ts` 中添加 `GithubQuota` 类型定义（`remaining`, `limit`, `reset_at`, `reset_in_secs`），验证 TypeScript 编译通过
- [ ] 7.3 在 `SettingsView.tsx` 设置页面添加"GitHub API 配额"展示区域：显示剩余/上限（如 "45/60"）、恢复倒计时、配额不足警告样式、未知状态提示和刷新按钮，验证 UI 渲染正常
- [ ] 7.4 在 `TaskHistoryView.tsx` 的 `api_rate_limit` 错误展示中添加恢复时间信息，验证显示正确

## 8. 集成验证

- [ ] 8.1 验证完整流程：模拟 403 限流 → 自动退避 → 释放 permit → 其他任务执行 → 重试成功，验证端到端行为
- [ ] 8.2 验证调度器门控：配额不足时跳过 API 任务 → 配额恢复后正常提交，验证调度行为
- [ ] 8.3 验证前端展示：设置页面显示配额状态 → 配额不足时警告样式 → 手动刷新，验证 UI 交互
- [ ] 8.4 回归测试：运行 `cargo test` 全量测试，确保无破坏性变更
```

## openspec/changes/api-rate-limit/specs/api-quota-aware-scheduling/spec.md

- Source: openspec/changes/api-rate-limit/specs/api-quota-aware-scheduling/spec.md
- Lines: 1-61
- SHA256: 6b92a6f979e7aa0c61f4d6ba9a80230453141cbaefe47dc7806a64115cda8780

```md
## Purpose

在 GitHub API 配额不足时主动暂停 API 消耗型同步任务，避免触发限流错误，提升调度效率和用户体验。

## ADDED Requirements

### Requirement: Quota-aware task gating

调度器 SHALL 在提交 API 消耗型同步任务前检查当前 GitHub API 配额状态。当剩余配额低于阈值时，调度器 SHALL 跳过该任务，不提交到 TaskManager。

#### Scenario: Quota sufficient allows task submission

- **WHEN** 调度器 tick 触发
- **AND** 某同步项的 `should_sync_now()` 返回 true
- **AND** 当前 GitHub API 剩余配额 >= 配额阈值（默认 5）
- **THEN** 调度器正常提交该同步项的任务

#### Scenario: Quota low skips release sync

- **WHEN** 调度器 tick 触发
- **AND** 某 release 类型同步项的 `should_sync_now()` 返回 true
- **AND** 当前 GitHub API 剩余配额 < 配额阈值
- **THEN** 调度器跳过该同步项，不提交任务
- **AND** 在日志中记录跳过原因（配额不足）

#### Scenario: Quota low skips repo sync that needs API

- **WHEN** 调度器 tick 触发
- **AND** 某同步项需要 GitHub API 调用（如首次 clone 需要探测仓库）
- **AND** 当前 GitHub API 剩余配额 < 配额阈值
- **THEN** 调度器跳过该同步项

#### Scenario: Quota low allows non-API sync

- **WHEN** 调度器 tick 触发
- **AND** 某同步项的同步操作不消耗 GitHub API 配额（如已有本地缓存的 git pull）
- **AND** 当前 GitHub API 剩余配额 < 配额阈值
- **THEN** 调度器正常提交该同步项的任务

### Requirement: Quota threshold configuration

系统 SHALL 支持配置配额阈值，当剩余配额低于该值时触发配额门控。默认阈值为 5。

#### Scenario: Default threshold

- **WHEN** 系统启动且未配置配额阈值
- **THEN** 配额阈值为 5

#### Scenario: Custom threshold via settings

- **WHEN** 用户通过 `PUT /api/settings` 设置 `api_quota_threshold` 为 10
- **THEN** 调度器在剩余配额 < 10 时跳过 API 消耗型任务

### Requirement: Quota recovery time awareness

调度器 SHALL 在配额不足时记录配额恢复时间，并在日志中提示预计恢复时刻。

#### Scenario: Log recovery time on skip

- **WHEN** 调度器因配额不足跳过任务
- **AND** 配额状态中包含 `reset_at` 时间戳
- **THEN** 日志记录"配额不足，跳过同步项 X，预计 N 分钟后恢复"
```

## openspec/changes/api-rate-limit/specs/api-rate-limit-backoff/spec.md

- Source: openspec/changes/api-rate-limit/specs/api-rate-limit-backoff/spec.md
- Lines: 1-97
- SHA256: e9fff76b55603da788d4b2bb909639b64c3f739e1b1d8c6de3e8798372d9a05c

[TRUNCATED]

```md
## Purpose

在 GitHub API 触发限流时自动退避并重试，退避期间释放并发资源（Semaphore permit），不阻塞其他任务执行。

## ADDED Requirements

### Requirement: Automatic backoff on rate limit

系统 SHALL 在 GitHub API 返回 403（配额耗尽）或 429 状态码时自动启动退避重试流程，而非立即返回错误。

#### Scenario: 403 with rate limit triggers backoff

- **WHEN** `fetch_releases()` 收到 HTTP 403 响应
- **AND** `x-ratelimit-remaining` 为 "0"
- **THEN** 系统启动退避重试流程
- **AND** 从 `x-ratelimit-reset` header 解析配额恢复时间

#### Scenario: 429 triggers backoff

- **WHEN** GitHub API 返回 HTTP 429（Too Many Requests）
- **THEN** 系统启动退避重试流程
- **AND** 从 `x-ratelimit-reset` header 解析配额恢复时间

#### Scenario: 403 without rate limit treated as auth error

- **WHEN** `fetch_releases()` 收到 HTTP 403 响应
- **AND** `x-ratelimit-remaining` 不为 "0"
- **THEN** 系统返回 `SyncError::Auth` 错误，不启动退避

### Requirement: Semaphore release during backoff

系统 SHALL 在退避等待期间释放 Semaphore permit，允许其他任务使用并发资源。

#### Scenario: Release permit on backoff start

- **WHEN** 任务执行中触发限流退避
- **THEN** 系统释放该任务持有的 Semaphore permit
- **AND** 任务状态保持为 `running`（但标记为 `backoff`）

#### Scenario: Re-acquire permit after backoff

- **WHEN** 退避等待结束
- **THEN** 系统重新获取 Semaphore permit
- **AND** 继续执行重试的 API 调用

#### Scenario: Other tasks proceed during backoff

- **WHEN** 任务 A 进入限流退避并释放 permit
- **AND** 任务 B 正在等待 Semaphore permit
- **THEN** 任务 B 获取到 permit 并开始执行

### Requirement: Backoff timing based on reset header

系统 SHALL 使用 `x-ratelimit-reset` header 计算退避等待时间，而非固定退避间隔。

#### Scenario: Wait until reset time

- **WHEN** 限流响应包含 `x-ratelimit-reset` header
- **THEN** 系统等待至 `reset_at` 时间点后再重试
- **AND** 在 `reset_at` 前额外等待 1 秒作为安全余量

#### Scenario: No reset header uses exponential backoff

- **WHEN** 限流响应不包含 `x-ratelimit-reset` header
- **THEN** 系统使用指数退避策略（初始 30 秒，最大 5 分钟）
- **AND** 最多重试 3 次

### Requirement: Backoff retry limit

系统 SHALL 限制退避重试次数，超过限制后返回限流错误。

#### Scenario: Retry succeeds within limit

- **WHEN** 退避重试在第 N 次（N <= 3）成功
- **THEN** 任务正常完成，返回成功结果

#### Scenario: Retry exhausted

- **WHEN** 退避重试已执行 3 次仍收到限流响应
- **THEN** 系统返回 `SyncError::ApiRateLimit` 错误

```

Full source: openspec/changes/api-rate-limit/specs/api-rate-limit-backoff/spec.md

## openspec/changes/api-rate-limit/specs/rate-limit-status-query/spec.md

- Source: openspec/changes/api-rate-limit/specs/rate-limit-status-query/spec.md
- Lines: 1-75
- SHA256: 26746b6a4b3bd54e9d9ca72420bf713b59357117b672aa999f9385a1c5c6742f

```md
## Purpose

提供 GitHub API 配额状态查询能力，让前端和调度器可以实时了解当前 API 剩余配额和恢复时间。

## ADDED Requirements

### Requirement: Quota status API endpoint

系统 SHALL 提供 `GET /api/github/quota` 端点，返回当前 GitHub API 配额状态。

#### Scenario: Query quota status

- **WHEN** 客户端发送 `GET /api/github/quota`
- **THEN** 系统返回 `{ "remaining": N, "limit": M, "reset_at": "2026-09-05T12:00:00Z", "reset_in_secs": N }`
- **AND** `remaining` 为当前剩余配额数
- **AND** `limit` 为配额上限
- **AND** `reset_at` 为配额恢复时间（UTC ISO 8601）
- **AND** `reset_in_secs` 为距离恢复的秒数

#### Scenario: No quota data available

- **WHEN** 客户端发送 `GET /api/github/quota`
- **AND** 系统尚未从任何 GitHub API 响应中获取配额信息
- **THEN** 系统返回 `{ "remaining": null, "limit": null, "reset_at": null, "reset_in_secs": null }`

#### Scenario: Quota data stale

- **WHEN** 客户端发送 `GET /api/github/quota`
- **AND** 配额数据已过期（`reset_at` 已过去）
- **THEN** 系统返回 `{ "remaining": null, "limit": null, "reset_at": null, "reset_in_secs": null }`
- **AND** 同时触发一次轻量 API 调用刷新配额状态

### Requirement: Proactive quota tracking

系统 SHALL 在每次 GitHub API 响应（无论成功或失败）中解析 rate limit headers，更新全局配额状态。

#### Scenario: Parse headers on successful response

- **WHEN** `fetch_releases()` 收到 HTTP 200 响应
- **THEN** 系统解析 `x-ratelimit-limit`、`x-ratelimit-remaining`、`x-ratelimit-reset` headers
- **AND** 更新全局配额状态

#### Scenario: Parse headers on error response

- **WHEN** `fetch_releases()` 收到 HTTP 403 或 429 响应
- **THEN** 系统解析 rate limit headers 并更新全局配额状态
- **AND** 即使请求失败也更新配额信息

#### Scenario: Missing headers handled gracefully

- **WHEN** GitHub API 响应不包含 rate limit headers
- **THEN** 系统保持当前配额状态不变
- **AND** 不报错

### Requirement: Frontend quota status display

前端 SHALL 在设置页面或状态栏显示当前 GitHub API 配额状态。

#### Scenario: Display quota in settings

- **WHEN** 用户打开设置页面
- **THEN** 设置页面显示"GitHub API 配额"区域
- **AND** 显示剩余配额数/配额上限（如 "45/60"）
- **AND** 显示配额恢复倒计时

#### Scenario: Quota low warning

- **WHEN** 剩余配额低于阈值
- **THEN** 配额显示区域使用警告样式（黄色或红色）
- **AND** 显示"配额不足"提示

#### Scenario: Quota unknown state

- **WHEN** 配额数据不可用
- **THEN** 显示"配额状态未知"文本
- **AND** 提供手动刷新按钮
```

## openspec/changes/api-rate-limit/specs/scheduler/spec.md

- Source: openspec/changes/api-rate-limit/specs/scheduler/spec.md
- Lines: 1-33
- SHA256: b166b93fb9f80632c2e0f56222a010c8e09601adb4024385268b016285aaf26d

```md
## MODIFIED Requirements

### Requirement: Scheduler loop

The scheduler SHALL submit sync tasks through the TaskManager instead of directly calling execute_sync_for_item, sharing the Semaphore with manual sync. 调度器 SHALL 在提交任务前检查 GitHub API 配额状态，配额不足时跳过 API 消耗型任务。

#### Scenario: Scheduler submits via TaskManager
- **WHEN** the scheduler's 60s interval fires
- **AND** an item's `should_sync_now()` returns true
- **AND** the item's `current_state` is `idle`
- **THEN** scheduler calls `task_manager.submit(item_id, source: Scheduler)`
- **AND** the task competes for Semaphore permits with manual syncs

#### Scenario: Scheduler skips running items
- **WHEN** the scheduler finds an item with `current_state` not `idle`
- **THEN** scheduler skips the item and continues to the next

#### Scenario: Scheduler respects available permits
- **WHEN** the scheduler loop iterates items
- **THEN** scheduler submits at most `semaphore.available_permits()` tasks per loop
- **AND** excess items are deferred to the next interval

#### Scenario: Scheduler skips API tasks when quota low
- **WHEN** 调度器 tick 触发
- **AND** 某同步项需要 GitHub API 调用
- **AND** 当前 GitHub API 剩余配额 < `api_quota_threshold` 设置值
- **THEN** 调度器跳过该同步项
- **AND** 在日志中记录跳过原因和预计恢复时间

#### Scenario: Scheduler submits non-API tasks regardless of quota
- **WHEN** 调度器 tick 触发
- **AND** 某同步项的同步操作不消耗 GitHub API 配额
- **AND** 当前 GitHub API 剩余配额 < `api_quota_threshold` 设置值
- **THEN** 调度器正常提交该同步项的任务
```

## openspec/changes/api-rate-limit/specs/sync-engine/spec.md

- Source: openspec/changes/api-rate-limit/specs/sync-engine/spec.md
- Lines: 1-46
- SHA256: d126b36023f9cbfb0f4f1717c5b52f487a487212892f4ff5cf9f647928eef90e

```md
## MODIFIED Requirements

### Requirement: Exception detection - source unavailable

系统 SHALL 在源仓库不可访问时暂停同步并返回分类错误。当错误原因为 GitHub API 限流时，系统 SHALL 在错误信息中包含配额恢复时间。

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

#### Scenario: API rate limit with recovery time
- **WHEN** GitHub API 返回 403（配额耗尽）或 429
- **AND** 退避重试次数已耗尽
- **THEN** 系统返回错误，category 为 api_rate_limit
- **AND** 错误信息包含 `reset_at` 时间戳和恢复倒计时
- **AND** 不执行任何文件变更

### Requirement: API rate limit backoff and retry

系统 SHALL 在 GitHub API 触发限流时自动退避重试，退避期间释放并发资源。

#### Scenario: Auto-backoff on rate limit hit
- **WHEN** release 同步过程中 `fetch_releases()` 收到 403（配额耗尽）或 429
- **THEN** 系统释放当前任务持有的 Semaphore permit
- **AND** 等待至 `x-ratelimit-reset` 时间点后重试
- **AND** 重试时重新获取 Semaphore permit

#### Scenario: Other tasks proceed during backoff
- **WHEN** 任务 A 进入限流退避并释放 permit
- **AND** 任务 B 正在等待 Semaphore permit
- **THEN** 任务 B 获取到 permit 并开始执行

#### Scenario: Backoff retry exhausted
- **WHEN** 退避重试已执行 3 次仍收到限流响应
- **THEN** 系统返回 `SyncError::ApiRateLimit` 错误
- **AND** 错误信息包含配额恢复时间
```
