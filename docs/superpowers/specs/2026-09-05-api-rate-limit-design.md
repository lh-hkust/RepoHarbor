---
comet_change: api-rate-limit
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-07-api-rate-limit
status: final
---

# API Rate Limit - 深度技术设计

## 1. 架构概览

```
┌─────────────────────────────────────────────────────────┐
│                      AppState                            │
│  ┌──────────────────────────────────────────────────┐   │
│  │           QuotaTracker (Arc<RwLock<QuotaState>>)  │   │
│  │  remaining | limit | reset_at | updated_at        │   │
│  └──────────┬────────────────────┬──────────────────┘   │
│             │                    │                       │
│    ┌────────▼────────┐  ┌───────▼────────┐              │
│    │  fetch_releases  │  │ download_asset │              │
│    │  (update quota)  │  │ (update quota) │              │
│    └────────┬─────────┘  └───────┬────────┘              │
│             │                    │                       │
│  ┌──────────▼────────────────────▼──────────────────┐   │
│  │         InMemoryTaskManager                       │   │
│  │  ┌─────────────┐  ┌──────────────────────┐       │   │
│  │  │  Semaphore   │  │ RunningTask.phase    │       │   │
│  │  │  (4 permits) │  │ Executing | Backoff  │       │   │
│  │  └─────────────┘  └──────────────────────┘       │   │
│  └──────────────────────────────────────────────────┘   │
│             │                                            │
│  ┌──────────▼────────────────────────────────────────┐  │
│  │  scheduler_tick()                                  │  │
│  │  if quota_tracker.is_quota_low(threshold)          │  │
│  │    skip API-consuming tasks                        │  │
│  └───────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────┘
```

## 2. QuotaState 与 QuotaTracker

### 2.1 数据结构

```rust
// crates/core/src/quota.rs

pub struct QuotaState {
    pub remaining: Option<u32>,
    pub limit: Option<u32>,
    pub reset_at: Option<DateTime<Utc>>,
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Clone)]
pub struct QuotaTracker {
    state: Arc<RwLock<QuotaState>>,
}
```

### 2.2 核心方法

- `update_from_headers(&self, headers: &HeaderMap)` — 解析 `x-ratelimit-limit`、`x-ratelimit-remaining`、`x-ratelimit-reset`，更新状态
- `status(&self) -> QuotaStatus` — 返回快照，计算 `reset_in_secs`，过期数据返回 null
- `is_quota_low(&self, threshold: u32) -> bool` — 判断 `remaining < threshold`
- `refresh_if_stale(&self, client: &reqwest::Client) -> Result<()>` — 过期时发 `HEAD https://api.github.com/rate_limit` 刷新

### 2.3 Header 解析

GitHub rate limit headers：
- `x-ratelimit-limit`: 配额上限（未认证 60，认证 5000）
- `x-ratelimit-remaining`: 剩余配额
- `x-ratelimit-reset`: 配额恢复的 UTC 时间戳（秒级 Unix timestamp）

解析逻辑：对每个 header 做 `parse::<u32>()` / `parse::<i64>()` 转换，失败时保持原值不变。`x-ratelimit-reset` 转为 `DateTime<Utc>`。

### 2.4 AppState 集成

在 `crates/server/src/state.rs` 的 `AppState::new()` 中初始化 `QuotaTracker::new()`，通过 `Arc<AppState>` 传递到所有需要的位置。

## 3. 错误类型扩展

### 3.1 SyncError 变更

```rust
// crates/core/src/error.rs

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    // ... 现有变体 ...
    #[error("API rate limit exceeded, resets at {reset_at:?}")]
    ApiRateLimit {
        reset_at: Option<DateTime<Utc>>,
    },
    // ...
}
```

### 3.2 影响范围

- `category()` 方法：仍返回 `"api_rate_limit"`
- `from_git_stderr()`: 构造 `ApiRateLimit { reset_at: None }`
- `fetch_releases()`: 从 headers 解析 `reset_at`，构造 `ApiRateLimit { reset_at: Some(...) }`
- API 路由层：错误响应 message 中包含恢复时间

### 3.3 API 错误响应格式

```json
{
  "error": "API rate limit exceeded, resets at 2026-09-05T12:00:00Z (in 45m 30s)",
  "category": "api_rate_limit"
}
```

## 4. API 响应配额追踪

### 4.1 fetch_releases() 修改

函数签名增加 `quota_tracker: QuotaTracker`：

```rust
pub async fn fetch_releases(
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    quota_tracker: QuotaTracker,  // 新增
) -> Result<Vec<GitHubRelease>, SyncError>
```

在成功响应和错误响应中均调用 `quota_tracker.update_from_headers(resp.headers())`。

### 4.2 download_asset() 修改

同样增加 `quota_tracker` 参数，在响应中更新配额状态。

### 4.3 HTTP 429 处理

当前仅处理 403，需增加 429 处理：

```rust
if status.as_u16() == 429 || (status.as_u16() == 403 && remaining == "0") {
    quota_tracker.update_from_headers(resp.headers());
    let reset_at = parse_reset_at_from_headers(resp.headers());
    return Err(SyncError::ApiRateLimit { reset_at });
}
```

## 5. 限流退避重试机制

### 5.1 TaskPhase 枚举

```rust
// crates/core/src/task_manager.rs

#[derive(Debug, Clone, PartialEq)]
pub enum TaskPhase {
    Executing,
    Backoff,
}
```

### 5.2 RunningTask 扩展

```rust
pub struct RunningTask {
    pub item_id: String,
    pub task_id: String,
    pub cancel_token: CancellationToken,
    pub phase: TaskPhase,               // 新增
    pub backoff_retry_count: u32,       // 新增
    pub permit: Option<SemaphorePermit<'static>>,  // 修改：Option 以支持释放
}
```

### 5.3 enter_backoff() 流程

```
1. 从 RunningTask 取出 permit（take() → None）
2. permit drop → Semaphore permit 释放
3. 设置 RunningTask.phase = TaskPhase::Backoff
4. 发送 SSE PhaseChange { phase: "backoff" }
5. 计算 wait_time = reset_at - now + 1s（或指数退避）
6. tokio::spawn(async move {
     tokio::time::sleep(wait_time).await;
     // 重新获取 permit
     let permit = semaphore.acquire().await;
     // 更新 RunningTask
     running_task.permit = Some(permit);
     running_task.phase = TaskPhase::Executing;
     running_task.backoff_retry_count += 1;
     // 发送 SSE PhaseChange { phase: "executing" }
     // 重试 API 调用
   })
```

### 5.4 重试限制

- 最多 3 次退避重试
- 超过限制后返回 `SyncError::ApiRateLimit { reset_at }`
- 重试计数器在任务完成后重置

### 5.5 退避时间计算

优先使用 `x-ratelimit-reset`：
```
wait_time = max(0, reset_at - now) + 1s
```

无 reset header 时使用指数退避：
```
attempt 1: 30s
attempt 2: 60s
attempt 3: 120s
max: 300s (5 minutes)
```

## 6. 调度器配额门控

### 6.1 scheduler_tick() 修改

```rust
// crates/server/src/scheduler_loop.rs

async fn scheduler_tick(state: &AppState) {
    let quota_threshold = state.settings.api_quota_threshold.unwrap_or(5);
    let quota_low = state.quota_tracker.is_quota_low(quota_threshold);

    for item in items {
        // 现有检查：should_sync_now, is_item_running, available_permits

        // 新增：配额门控
        if quota_low && consumes_github_api(&item) {
            tracing::info!(
                item_id = %item.id,
                remaining = ?state.quota_tracker.status().remaining,
                "Skipping API-consuming task due to low quota"
            );
            continue;
        }

        // 提交任务
    }
}
```

### 6.2 API 消耗判断

```rust
fn consumes_github_api(item: &SyncItem) -> bool {
    match item.item_type.as_str() {
        "release" => true,           // release 同步总是需要 API
        _ => {
            // repo 类型：首次 clone 需要 API，已有本地缓存则不需要
            // 简化处理：如果目标目录不存在或为空，认为需要 API
            item.current_state == "never_synced"
        }
    }
}
```

### 6.3 api_quota_threshold 设置

在 `settings` 表中添加 `api_quota_threshold` 键，默认值 5。通过 `PUT /api/settings` 可修改。

## 7. 配额状态查询 API

### 7.1 端点定义

`GET /api/github/quota`

响应格式：
```json
{
  "remaining": 45,
  "limit": 60,
  "reset_at": "2026-09-05T12:00:00Z",
  "reset_in_secs": 2700
}
```

无数据时：
```json
{
  "remaining": null,
  "limit": null,
  "reset_at": null,
  "reset_in_secs": null
}
```

### 7.2 过期刷新

当 `reset_at` 已过去时，发起 `HEAD https://api.github.com/rate_limit` 请求刷新配额。此请求本身消耗 1 个配额，但可获取最新状态。

### 7.3 路由注册

在 `crates/server/src/routes/mod.rs` 中注册 quota 路由模块。

## 8. 前端实现

### 8.1 API 层

```typescript
// frontend/src/api.ts
getGithubQuota: () => req<GithubQuota>('/api/github/quota'),
```

### 8.2 类型定义

```typescript
// frontend/src/domain.ts
export interface GithubQuota {
  remaining: number | null;
  limit: number | null;
  reset_at: string | null;
  reset_in_secs: number | null;
}
```

### 8.3 设置页面配额展示

在 `SettingsView.tsx` 中添加"GitHub API 配额"区域：
- 显示 `remaining/limit`（如 "45/60"）
- 显示恢复倒计时（如 "配额将在 45 分钟后恢复"）
- 配额不足时使用警告样式（`color: var(--warning)`）
- 无数据时显示"配额状态未知"和刷新按钮
- 使用 `useEffect` + `setInterval` 每 60 秒轮询刷新

### 8.4 任务历史错误展示

在 `TaskHistoryView.tsx` 中，当 `error_category === 'api_rate_limit'` 时，在错误消息后追加恢复时间信息。

## 9. SSE PhaseChange 扩展

### 9.1 后端

`TaskEvent::PhaseChange` 增加 `phase` 字段：

```rust
pub struct PhaseChange {
    pub task_id: String,
    pub item_id: String,
    pub phase: String,  // "executing" | "backoff"
    pub message: Option<String>,
}
```

### 9.2 前端

`RepositoryView.tsx` 中，当收到 `PhaseChange { phase: "backoff" }` 时，显示"等待配额恢复"而非"同步中"。

## 10. 测试计划

### 10.1 单元测试

| 测试目标 | 测试内容 |
|---------|---------|
| `QuotaTracker::update_from_headers` | 解析有效 headers、缺失 headers、格式错误 headers |
| `QuotaTracker::is_quota_low` | remaining < threshold、remaining >= threshold、None |
| `QuotaTracker::status` | 正常状态、过期状态、空状态 |
| `SyncError::ApiRateLimit` | 有 reset_at、无 reset_at 的 Display 输出 |

### 10.2 集成测试

| 测试目标 | 测试内容 |
|---------|---------|
| 限流退避重试 | mock 403 → 退避 → mock 200 → 成功 |
| 退避重试耗尽 | mock 连续 4 次 403 → 返回 ApiRateLimit 错误 |
| 退避期间 permit 释放 | 任务 A 退避 → 任务 B 获取 permit 执行 |
| 调度器配额门控 | quota_low → 跳过 release 任务 → quota_ok → 提交 |
| GET /api/github/quota | 返回正确格式、无数据时返回 null |

### 10.3 回归测试

`cargo test` 全量通过，确保不破坏现有功能。
