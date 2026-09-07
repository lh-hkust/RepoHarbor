---
archived-with: 2026-09-07-api-rate-limit
status: final
---
# API Rate Limit 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 为 GitHub API 调用增加配额感知、限流退避重试和配额状态查询能力

**Architecture:** 全局 QuotaTracker 追踪 API 配额状态，调度器在配额不足时跳过 API 消耗型任务，限流时通过 TaskPhase::Backoff 释放 Semaphore permit 并自动退避重试，新增 GET /api/github/quota 端点供前端查询

**Tech Stack:** Rust (Axum 0.7, reqwest 0.12, SeaORM 2.0, tokio, chrono), React 18 + TypeScript

## Global Constraints

- 产物语言：zh-CN（OpenSpec 结构性标题和 SHALL/MUST 关键词保持英文）
- 配额追踪基于实际 API 响应 headers，不硬编码上限值
- SyncError::ApiRateLimit 携带 reset_at: Option<DateTime<Utc>>
- 退避期间释放 Semaphore permit，最多重试 3 次
- 调度器门控不影响手动同步
- api_quota_threshold 默认 5，通过 settings 管理
- 不引入新外部依赖
- 不修改数据库 schema

---

### Task 1: QuotaState 与 QuotaTracker 核心模块

**Files:**
- Create: `crates/core/src/quota.rs`
- Modify: `crates/core/src/lib.rs` (添加 mod quota)
- Test: `crates/core/tests/quota_test.rs`

**Interfaces:**
- Produces: `QuotaState` struct, `QuotaTracker` struct (Clone), `QuotaStatus` struct
- Produces: `QuotaTracker::new()`, `update_from_headers(&self, headers: &HeaderMap)`, `status(&self) -> QuotaStatus`, `is_quota_low(&self, threshold: u32) -> bool`, `refresh_if_stale(&self, client: &reqwest::Client) -> Result<()>`

- [x] **Step 1: 创建 quota.rs 定义 QuotaState 和 QuotaTracker**

在 `crates/core/src/quota.rs` 中定义：

```rust
use chrono::{DateTime, Utc, TimeZone};
use reqwest::header::HeaderMap;
use serde::Serialize;
use std::sync::{Arc, RwLock};

#[derive(Debug, Clone, Default)]
pub struct QuotaState {
    pub remaining: Option<u32>,
    pub limit: Option<u32>,
    pub reset_at: Option<DateTime<Utc>>,
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct QuotaStatus {
    pub remaining: Option<u32>,
    pub limit: Option<u32>,
    pub reset_at: Option<String>,
    pub reset_in_secs: Option<i64>,
}

#[derive(Clone)]
pub struct QuotaTracker {
    state: Arc<RwLock<QuotaState>>,
}

impl QuotaTracker {
    pub fn new() -> Self {
        Self {
            state: Arc::new(RwLock::new(QuotaState::default())),
        }
    }

    pub fn update_from_headers(&self, headers: &HeaderMap) {
        let remaining = headers
            .get("x-ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u32>().ok());

        let limit = headers
            .get("x-ratelimit-limit")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u32>().ok());

        let reset_at = headers
            .get("x-ratelimit-reset")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<i64>().ok())
            .map(|ts| Utc.timestamp_opt(ts, 0).single().unwrap_or_default());

        if remaining.is_some() || limit.is_some() || reset_at.is_some() {
            let mut state = self.state.write().unwrap();
            if remaining.is_some() { state.remaining = remaining; }
            if limit.is_some() { state.limit = limit; }
            if reset_at.is_some() { state.reset_at = reset_at; }
            state.updated_at = Some(Utc::now());
        }
    }

    pub fn status(&self) -> QuotaStatus {
        let state = self.state.read().unwrap();
        let now = Utc::now();
        let (reset_at_str, reset_in_secs) = match state.reset_at {
            Some(ra) if ra > now => {
                (Some(ra.to_rfc3339()), Some((ra - now).num_seconds()))
            }
            _ => (None, None),
        };
        let (remaining, limit) = if reset_in_secs.is_some() || state.reset_at.is_none() {
            (state.remaining, state.limit)
        } else {
            (None, None)
        };
        QuotaStatus {
            remaining,
            limit,
            reset_at: reset_at_str,
            reset_in_secs,
        }
    }

    pub fn is_quota_low(&self, threshold: u32) -> bool {
        let state = self.state.read().unwrap();
        match state.remaining {
            Some(r) => r < threshold,
            None => false,
        }
    }

    pub fn get_reset_at(&self) -> Option<DateTime<Utc>> {
        let state = self.state.read().unwrap();
        state.reset_at
    }
}
```

在 `crates/core/src/lib.rs` 添加 `pub mod quota;`。

- [x] **Step 2: 编写 QuotaTracker 单元测试**

在 `crates/core/tests/quota_test.rs` 中编写：

```rust
use repoharbor_core::quota::QuotaTracker;
use reqwest::header::HeaderMap;

#[test]
fn test_update_from_headers_parses_all_fields() {
    let tracker = QuotaTracker::new();
    let mut headers = HeaderMap::new();
    headers.insert("x-ratelimit-remaining", "45".parse().unwrap());
    headers.insert("x-ratelimit-limit", "60".parse().unwrap());
    headers.insert("x-ratelimit-reset", "1772524800".parse().unwrap());

    tracker.update_from_headers(&headers);
    let status = tracker.status();

    assert_eq!(status.remaining, Some(45));
    assert_eq!(status.limit, Some(60));
}

#[test]
fn test_update_from_headers_missing_fields_keeps_state() {
    let tracker = QuotaTracker::new();
    let headers = HeaderMap::new();
    tracker.update_from_headers(&headers);
    let status = tracker.status();
    assert_eq!(status.remaining, None);
}

#[test]
fn test_is_quota_low_below_threshold() {
    let tracker = QuotaTracker::new();
    let mut headers = HeaderMap::new();
    headers.insert("x-ratelimit-remaining", "3".parse().unwrap());
    headers.insert("x-ratelimit-limit", "60".parse().unwrap());
    tracker.update_from_headers(&headers);
    assert!(tracker.is_quota_low(5));
}

#[test]
fn test_is_quota_low_above_threshold() {
    let tracker = QuotaTracker::new();
    let mut headers = HeaderMap::new();
    headers.insert("x-ratelimit-remaining", "45".parse().unwrap());
    headers.insert("x-ratelimit-limit", "60".parse().unwrap());
    tracker.update_from_headers(&headers);
    assert!(!tracker.is_quota_low(5));
}

#[test]
fn test_is_quota_low_none_returns_false() {
    let tracker = QuotaTracker::new();
    assert!(!tracker.is_quota_low(5));
}
```

- [x] **Step 3: 运行测试验证**

Run: `cargo test -p repoharbor-core quota_test`
Expected: 5 tests PASS

- [x] **Step 4: Commit**

```bash
git add crates/core/src/quota.rs crates/core/src/lib.rs crates/core/tests/quota_test.rs
git commit -m "feat: add QuotaTracker module for GitHub API rate limit tracking"
```

### Task 2: SyncError 扩展携带 reset_at

**Files:**
- Modify: `crates/core/src/error.rs`
- Modify: `crates/core/tests/error_test.rs`
- Modify: `crates/server/src/routes/error.rs`

**Interfaces:**
- Consumes: `chrono::DateTime<Utc>` from Task 1
- Produces: `SyncError::ApiRateLimit { reset_at: Option<DateTime<Utc>> }`

- [x] **Step 1: 修改 SyncError::ApiRateLimit 变体**

在 `crates/core/src/error.rs` 中，将：
```rust
#[error("API rate limit exceeded")]
ApiRateLimit,
```
改为：
```rust
#[error("API rate limit exceeded{}", reset_at.map(|t| format!(", resets at {}", t.to_rfc3339())).unwrap_or_default())]
ApiRateLimit {
    reset_at: Option<DateTime<Utc>>,
},
```

更新 `category()` 方法中的 `Self::ApiRateLimit => "api_rate_limit"` 为 `Self::ApiRateLimit { .. } => "api_rate_limit"`。

更新 `from_git_stderr()` 中 rate limit 分支为 `Self::ApiRateLimit { reset_at: None }`。

- [x] **Step 2: 更新所有 match 分支**

搜索所有 `SyncError::ApiRateLimit` 的 match 分支，更新为 `SyncError::ApiRateLimit { reset_at }` 或 `SyncError::ApiRateLimit { .. }`。关键位置：
- `crates/core/src/error.rs` — category(), from_git_stderr()
- `crates/core/src/releases.rs` — fetch_releases() 中的 403 处理
- `crates/server/src/routes/error.rs` — HTTP 状态映射

- [x] **Step 3: 更新 API 错误响应**

在 `crates/server/src/routes/error.rs` 中，`ApiRateLimit` 的错误响应应包含恢复时间：

```rust
SyncError::ApiRateLimit { reset_at } => {
    let msg = match reset_at {
        Some(t) => format!("API rate limit exceeded, resets at {} (in {})", t.to_rfc3339(), format_duration(t - Utc::now())),
        None => "API rate limit exceeded, reset time unknown".to_string(),
    };
    (StatusCode::TOO_MANY_REQUESTS, Json(ErrorResponse { error: msg, category: "api_rate_limit".to_string() }))
}
```

- [x] **Step 4: 更新现有测试**

在 `crates/core/tests/error_test.rs` 中，更新 `api_rate_limit_category()` 测试中的 `SyncError::ApiRateLimit` 为 `SyncError::ApiRateLimit { reset_at: None }`。

- [x] **Step 5: 运行测试验证**

Run: `cargo test -p repoharbor-core error`
Expected: All error tests PASS

- [x] **Step 6: Commit**

```bash
git add crates/core/src/error.rs crates/core/tests/error_test.rs crates/server/src/routes/error.rs
git commit -m "feat: extend SyncError::ApiRateLimit with reset_at timestamp"
```

### Task 3: API 响应配额追踪集成

**Files:**
- Modify: `crates/core/src/releases.rs`
- Modify: `crates/core/src/task_manager.rs` (传递 quota_tracker)

**Interfaces:**
- Consumes: `QuotaTracker` from Task 1, `SyncError::ApiRateLimit { reset_at }` from Task 2
- Produces: fetch_releases() 和 download_asset() 的 quota_tracker 集成

- [x] **Step 1: 修改 fetch_releases() 签名和实现**

在 `crates/core/src/releases.rs` 中：

1. 增加 `quota_tracker: QuotaTracker` 参数
2. 在成功响应（200）后调用 `quota_tracker.update_from_headers(resp.headers())`
3. 在 403/429 错误响应中更新配额并从 headers 解析 reset_at
4. 增加 HTTP 429 处理

```rust
pub async fn fetch_releases(
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    quota_tracker: QuotaTracker,
) -> Result<Vec<GitHubRelease>, SyncError> {
    // ... 现有 client 构建逻辑 ...

    let resp = client.send(req).await.map_err(|e| SyncError::Network(e.to_string()))?;
    let status = resp.status();

    // 成功响应：更新配额
    if status.is_success() {
        quota_tracker.update_from_headers(resp.headers());
        // ... 现有解析逻辑 ...
    }

    // 429 处理
    if status.as_u16() == 429 {
        quota_tracker.update_from_headers(resp.headers());
        let reset_at = parse_reset_at_from_headers(resp.headers());
        return Err(SyncError::ApiRateLimit { reset_at });
    }

    // 403 处理（修改现有逻辑）
    if status.as_u16() == 403 {
        quota_tracker.update_from_headers(resp.headers());
        let remaining = resp.headers().get("x-ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("0");
        if remaining == "0" {
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
        return Err(SyncError::Auth(format!("GitHub API 403: {}", owner)));
    }

    // ... 其余现有逻辑 ...
}

fn parse_reset_at_from_headers(headers: &HeaderMap) -> Option<DateTime<Utc>> {
    headers.get("x-ratelimit-reset")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<i64>().ok())
        .map(|ts| Utc.timestamp_opt(ts, 0).single().unwrap_or_default())
}
```

- [x] **Step 2: 修改 download_asset() 签名和实现**

类似地增加 `quota_tracker` 参数，在响应中更新配额状态。

- [x] **Step 3: 更新所有调用点**

搜索所有 `fetch_releases()` 和 `download_asset()` 的调用点，传入 `quota_tracker`。关键位置：
- `crates/core/src/releases.rs` — plan_release_sync(), sync_releases()
- `crates/core/src/task_manager.rs` — run_release_preview_worker(), run_release_worker()

- [x] **Step 4: 运行编译验证**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 5: Commit**

```bash
git add crates/core/src/releases.rs crates/core/src/task_manager.rs
git commit -m "feat: integrate QuotaTracker into fetch_releases and download_asset"
```

### Task 4: TaskPhase::Backoff 退避重试机制

**Files:**
- Modify: `crates/core/src/task_manager.rs`

**Interfaces:**
- Consumes: `QuotaTracker` from Task 1, `SyncError::ApiRateLimit { reset_at }` from Task 2
- Produces: `TaskPhase` enum, backoff/retry logic in worker functions

- [x] **Step 1: 定义 TaskPhase 枚举并扩展 RunningTask**

在 `crates/core/src/task_manager.rs` 中：

```rust
#[derive(Debug, Clone, PartialEq)]
pub enum TaskPhase {
    Executing,
    Backoff,
}
```

在 `RunningTask` 结构体中添加：
```rust
pub phase: TaskPhase,
pub backoff_retry_count: u32,
```

- [x] **Step 2: 实现 enter_backoff() 逻辑**

在 release worker 中捕获 `SyncError::ApiRateLimit { reset_at }` 后：

1. 检查 `backoff_retry_count < 3`
2. 计算等待时间：优先使用 `reset_at - now + 1s`，无 reset_at 时用指数退避（30s * 2^retry_count）
3. 释放 Semaphore permit
4. 设置 `TaskPhase::Backoff`
5. 发送 SSE PhaseChange { phase: "backoff" }
6. `tokio::time::sleep(wait_time).await`
7. 重新获取 Semaphore permit
8. 设置 `TaskPhase::Executing`
9. 发送 SSE PhaseChange { phase: "executing" }
10. 递增 `backoff_retry_count`，重试 API 调用

- [x] **Step 3: 在 SSE TaskEvent 中添加 phase 字段**

在 `TaskEvent::PhaseChange` 中添加 `phase: String` 字段。

- [x] **Step 4: 运行编译验证**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 5: Commit**

```bash
git add crates/core/src/task_manager.rs
git commit -m "feat: implement TaskPhase::Backoff with Semaphore permit release during rate limit wait"
```

### Task 5: 调度器配额门控

**Files:**
- Modify: `crates/server/src/scheduler_loop.rs`
- Modify: `crates/server/src/state.rs` (添加 api_quota_threshold 设置)

**Interfaces:**
- Consumes: `QuotaTracker::is_quota_low()` from Task 1

- [x] **Step 1: 在 scheduler_tick() 中添加配额门控**

在 `crates/server/src/scheduler_loop.rs` 的 `scheduler_tick()` 函数中，在提交任务前检查配额：

```rust
let quota_threshold = state.settings.api_quota_threshold.unwrap_or(5);
let quota_low = state.quota_tracker.is_quota_low(quota_threshold);

for item in items {
    // ... 现有 should_sync_now, is_item_running 检查 ...

    if quota_low && consumes_github_api(&item) {
        let status = state.quota_tracker.status();
        tracing::info!(
            item_id = %item.id,
            remaining = ?status.remaining,
            "Skipping API-consuming task due to low GitHub API quota"
        );
        continue;
    }

    // ... 提交任务 ...
}
```

- [x] **Step 2: 实现 consumes_github_api() 判断函数**

```rust
fn consumes_github_api(item: &SyncItem) -> bool {
    match item.item_type.as_str() {
        "release" => true,
        _ => item.last_synced_at.is_none(),
    }
}
```

- [x] **Step 3: 添加 api_quota_threshold 设置支持**

在 settings 读取逻辑中添加 `api_quota_threshold` 字段处理。

- [x] **Step 4: 运行编译验证**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 5: Commit**

```bash
git add crates/server/src/scheduler_loop.rs crates/server/src/state.rs
git commit -m "feat: add quota-aware scheduling gate in scheduler tick"
```

### Task 6: GET /api/github/quota 端点

**Files:**
- Create: `crates/server/src/routes/quota.rs`
- Modify: `crates/server/src/routes/mod.rs`

**Interfaces:**
- Consumes: `QuotaTracker::status()` from Task 1, `QuotaTracker::refresh_if_stale()` from Task 1

- [x] **Step 1: 创建 quota 路由模块**

在 `crates/server/src/routes/quota.rs` 中：

```rust
use axum::{extract::State, Json};
use crate::state::AppState;
use repoharbor_core::quota::QuotaStatus;

pub async fn get_quota(
    State(state): State<std::sync::Arc<AppState>>,
) -> Json<QuotaStatus> {
    let status = state.quota_tracker.status();
    if status.remaining.is_none() && status.reset_at.is_none() {
        if let Ok(client) = reqwest::Client::builder().timeout(std::time::Duration::from_secs(10)).build() {
            let _ = state.quota_tracker.refresh_if_stale(&client).await;
            return Json(state.quota_tracker.status());
        }
    }
    Json(status)
}
```

实现 `refresh_if_stale()`：发 `HEAD https://api.github.com/rate_limit` 请求，解析响应 headers。

- [x] **Step 2: 注册路由**

在 `crates/server/src/routes/mod.rs` 中添加 `pub mod quota;` 并在路由器中注册：

```rust
.route("/api/github/quota", get(quota::get_quota))
```

- [x] **Step 3: 运行编译验证**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/quota.rs crates/server/src/routes/mod.rs
git commit -m "feat: add GET /api/github/quota endpoint"
```

### Task 7: 前端配额状态展示

**Files:**
- Modify: `frontend/src/api.ts`
- Modify: `frontend/src/domain.ts`
- Modify: `frontend/src/components/SettingsView.tsx`
- Modify: `frontend/src/components/TaskHistoryView.tsx`

**Interfaces:**
- Consumes: `GET /api/github/quota` from Task 6

- [x] **Step 1: 添加 API 调用和类型定义**

在 `frontend/src/api.ts` 中添加：
```typescript
getGithubQuota: () => req<GithubQuota>('/api/github/quota'),
```

在 `frontend/src/domain.ts` 中添加：
```typescript
export interface GithubQuota {
  remaining: number | null;
  limit: number | null;
  reset_at: string | null;
  reset_in_secs: number | null;
}
```

- [x] **Step 2: 在设置页面添加配额展示区域**

在 `SettingsView.tsx` 中添加"GitHub API 配额"区域：
- 显示 remaining/limit（如 "45/60"）
- 显示恢复倒计时
- 配额不足时警告样式
- 无数据时显示"配额状态未知"和刷新按钮
- 每 60 秒轮询刷新

- [x] **Step 3: 更新任务历史错误展示**

在 `TaskHistoryView.tsx` 中，当 `error_category === 'api_rate_limit'` 时，在错误消息后追加恢复时间信息。

- [x] **Step 4: 运行前端构建验证**

Run: `cd frontend && npm run build`
Expected: 构建通过

- [x] **Step 5: Commit**

```bash
git add frontend/src/api.ts frontend/src/domain.ts frontend/src/components/SettingsView.tsx frontend/src/components/TaskHistoryView.tsx
git commit -m "feat: add GitHub API quota display in settings page and task history"
```

### Task 8: 集成验证与回归测试

**Files:**
- Test: 全项目

**Interfaces:**
- Consumes: 所有前序 Task 的产出

- [x] **Step 1: 运行 Rust 全量测试**

Run: `cargo test`
Expected: 所有测试通过

- [x] **Step 2: 运行前端构建**

Run: `cd frontend && npm run build`
Expected: 构建通过

- [x] **Step 3: 手动验证关键流程**

1. 启动服务，访问设置页面，确认配额展示区域可见
2. 触发 release 同步，确认配额追踪生效
3. 模拟限流场景（可暂时降低阈值），确认调度器跳过 API 任务
4. 确认 SSE PhaseChange 事件包含 phase 字段

- [x] **Step 4: Commit**

```bash
git commit --allow-empty -m "test: integration verification for api-rate-limit change"
```
