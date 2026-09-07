## 1. 配额状态核心模块

- [x] 1.1 在 `crates/core/src/` 新建 `quota.rs`，定义 `QuotaState` 结构体（`remaining: Option<u32>`, `limit: Option<u32>`, `reset_at: Option<DateTime<Utc>>`, `updated_at: Option<DateTime<Utc>>`）和 `QuotaTracker`（`Arc<RwLock<QuotaState>>`），验证编译通过
- [x] 1.2 实现 `QuotaTracker::update_from_headers(&self, headers: &HeaderMap)` 方法，解析 `x-ratelimit-limit`、`x-ratelimit-remaining`、`x-ratelimit-reset` headers 并更新状态，编写单元测试验证 header 解析逻辑
- [x] 1.3 实现 `QuotaTracker::status(&self) -> QuotaStatus` 方法，返回配额状态快照（含 `reset_in_secs` 计算），验证过期数据返回 null
- [x] 1.4 实现 `QuotaTracker::is_quota_low(&self, threshold: u32) -> bool` 方法，编写单元测试验证阈值判断逻辑
- [x] 1.5 在 `AppState` 中添加 `quota_tracker: QuotaTracker` 字段，在 `AppState::new()` 中初始化，验证编译通过

## 2. 错误类型扩展

- [x] 2.1 将 `SyncError::ApiRateLimit` 从无字段变体改为 `ApiRateLimit { reset_at: Option<DateTime<Utc>> }`，更新所有 match 分支和 `category()` 方法，验证编译通过
- [x] 2.2 更新 `SyncError::from_git_stderr()` 中 rate limit 分支，构造 `ApiRateLimit { reset_at: None }`，验证现有测试通过
- [x] 2.3 更新 `crates/server/src/routes/error.rs` 中 `ApiRateLimit` 的 HTTP 响应，在 error message 中包含恢复时间信息，验证编译通过

## 3. API 响应配额追踪

- [x] 3.1 修改 `fetch_releases()` 函数签名，增加 `quota_tracker: QuotaTracker` 参数，在成功响应（200）和错误响应（403/429）中调用 `quota_tracker.update_from_headers()`，验证编译通过
- [x] 3.2 修改 `download_asset()` 函数签名，增加 `quota_tracker: QuotaTracker` 参数，在响应中更新配额状态，验证编译通过
- [x] 3.3 增加 HTTP 429 状态码处理逻辑：当收到 429 时解析 rate limit headers 并返回 `ApiRateLimit` 错误（而非忽略），编写测试验证

## 4. 限流退避重试机制

- [x] 4.1 在 `task_manager.rs` 中定义 `TaskPhase` 枚举（`Executing`, `Backoff`），在 `RunningTask` 结构体中添加 `phase: TaskPhase` 字段，验证编译通过
- [x] 4.2 实现 `InMemoryTaskManager::enter_backoff()` 方法：释放 Semaphore permit，设置 `TaskPhase::Backoff`，注册 `tokio::spawn` 定时器在 `reset_at` 后重新获取 permit 并恢复执行，验证编译通过
- [x] 4.3 在 `run_release_worker()` 和 `run_release_preview_worker()` 中集成退避逻辑：捕获 `ApiRateLimit` 错误后调用 `enter_backoff()` 而非直接返回失败，验证编译通过
- [x] 4.4 实现退避重试计数器（最多 3 次），超过限制后返回 `ApiRateLimit` 错误，编写测试验证重试次数限制
- [x] 4.5 在 SSE `TaskEvent::PhaseChange` 中添加 `phase` 字段（`executing`/`backoff`），前端可区分正常执行和退避等待状态

## 5. 调度器配额门控

- [x] 5.1 在 `scheduler_tick()` 中提交任务前检查 `quota_tracker.is_quota_low(threshold)`，配额不足时跳过 API 消耗型任务（release 类型和首次 clone），验证编译通过
- [x] 5.2 在跳过日志中记录配额恢复时间信息（"配额不足，跳过同步项 X，预计 N 分钟后恢复"），验证日志输出
- [x] 5.3 在 settings 中添加 `api_quota_threshold` 配置项（默认 5），通过 `PUT /api/settings` 可修改，验证配置读写

## 6. 配额状态查询 API

- [x] 6.1 在 `crates/server/src/routes/` 新建 `quota.rs`，实现 `GET /api/github/quota` 端点，返回 `QuotaStatus` JSON，验证编译通过
- [x] 6.2 实现"配额数据过期时触发轻量 API 调用刷新"逻辑：当 `reset_at` 已过去时，发起一次 `HEAD https://api.github.com/rate_limit` 请求获取最新配额，验证刷新逻辑
- [x] 6.3 在 `AppState` 路由中注册 quota 路由，验证端点可访问
- [x] 6.4 编写集成测试验证 `GET /api/github/quota` 返回正确格式

## 7. 前端配额状态展示

- [x] 7.1 在 `frontend/src/api.ts` 中添加 `getGithubQuota()` API 调用函数，验证 TypeScript 编译通过
- [x] 7.2 在 `frontend/src/domain.ts` 中添加 `GithubQuota` 类型定义（`remaining`, `limit`, `reset_at`, `reset_in_secs`），验证 TypeScript 编译通过
- [x] 7.3 在 `SettingsView.tsx` 设置页面添加"GitHub API 配额"展示区域：显示剩余/上限（如 "45/60"）、恢复倒计时、配额不足警告样式、未知状态提示和刷新按钮，验证 UI 渲染正常
- [x] 7.4 在 `TaskHistoryView.tsx` 的 `api_rate_limit` 错误展示中添加恢复时间信息，验证显示正确

## 8. 集成验证

- [x] 8.1 验证完整流程：模拟 403 限流 → 自动退避 → 释放 permit → 其他任务执行 → 重试成功，验证端到端行为
- [x] 8.2 验证调度器门控：配额不足时跳过 API 任务 → 配额恢复后正常提交，验证调度行为
- [x] 8.3 验证前端展示：设置页面显示配额状态 → 配额不足时警告样式 → 手动刷新，验证 UI 交互
- [x] 8.4 回归测试：运行 `cargo test` 全量测试，确保无破坏性变更