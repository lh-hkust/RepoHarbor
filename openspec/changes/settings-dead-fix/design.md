# 设计方案：死设置接线修复

## 概述

将 8 个已从配置解析但从未到达执行路径的运行时设置接线生效。每个设置已有 `AppSettings` 字段、CLI 参数和配置文件键——但管线在 `main.rs`、`state.rs`、`task_manager.rs`、`sync.rs` 和 `git.rs` 中的硬编码值处中断。

## 架构原则

1. **纯函数提取**：将决策逻辑提取为接受 `AppSettings` 并返回值的纯函数。使逻辑无需运行服务即可测试。
2. **复用现有基础设施**：扩展现有 `with_backoff_retry` 而非构建并行重试机制。
3. **异步优先**：将 `git.rs` 从 `std::process::Command` 迁移到 `tokio::process::Command` 以支持超时。
4. **测试注入**：在时间敏感函数中接受 `now: DateTime<Utc>` 作为参数以实现确定性测试。

## 逐项设计

### S1：调度器间隔（`scheduler_interval_secs`）

**现状**：`main.rs:134` — `tokio::time::interval(Duration::from_secs(60))`

**设计**：
```rust
fn resolve_tick_secs(settings: &AppSettings) -> u64 {
    if settings.scheduler_interval_secs > 0 {
        settings.scheduler_interval_secs
    } else {
        60
    }
}
```

将 `Duration::from_secs(60)` 替换为 `Duration::from_secs(resolve_tick_secs(&settings))`。

**重启语义**：修改此值需要重启服务。新间隔在 `tokio::time::interval` 重建时生效——而非在旧间隔的下一个 tick。这是可接受的，因为调度器循环是服务的心跳；重启是预期的部署单元。

**回退**：当 `scheduler_interval_secs` 为 `0`（未设置）时，回退到 `60` 秒。

### S2：Git 可执行路径（`git_path`）

**现状**：`sync.rs:22,37` — `GitCommand::new(None)`

**设计**：
```rust
pub struct GitCommand {
    git_path: Option<PathBuf>,
}

impl GitCommand {
    pub fn new(git_path: Option<PathBuf>) -> Self {
        Self { git_path }
    }

    fn git_binary(&self) -> &OsStr {
        self.git_path
            .as_deref()
            .unwrap_or_else(|| OsStr::new("git"))
    }
}
```

更新 `sync.rs` 传递 `settings.git_path` 给 `GitCommand::new`。

### S3：最大并发同步数（`max_concurrent_syncs`）

**现状**：`state.rs:162,336` — `InMemoryTaskManager::new(4, ...)`

**设计**：
```rust
fn resolve_max_concurrent(max: usize) -> usize {
    if max > 0 { max } else { 4 }
}
```

将硬编码 `4` 替换为 `resolve_max_concurrent(settings.max_concurrent_syncs)`。

### S4：缓存 TTL（`cache_ttl_days`）

**现状**：`task_manager.rs` 无缓存过期逻辑。

**设计**：
```rust
fn is_cache_expired(paused_at: DateTime<Utc>, ttl_days: u64, now: DateTime<Utc>) -> bool {
    if ttl_days == 0 {
        return false; // 0 = 永不过期
    }
    let expiry = paused_at + Duration::days(ttl_days as i64);
    now >= expiry
}
```

在 `execute_sync_phases` 缓存清理段调用此函数。用 `tokio::task::spawn_blocking` 包裹文件 I/O（移除过期缓存目录）避免阻塞异步运行时。

**边界情况**：当 `ttl_days` 为 `0` 时，缓存永不过期（保持当前行为）。当 `paused_at` 缺失/NULL 时，视为已过期（清理）。

### S5：暂停超时（`pause_timeout_hours`）

**现状**：无暂停项自动恢复逻辑。

**设计**：
在 `SyncItemRepository` trait 添加 `find_paused_before(hours: u64, now: DateTime<Utc>)`：
```rust
async fn find_paused_before(&self, hours: u64, now: DateTime<Utc>) -> Vec<String>;
```

在调度器 tick 中：
1. 调用 `find_paused_before(settings.pause_timeout_hours, Utc::now())`
2. 对每个返回项恢复同步（设置状态为 `queued`，清除 `paused_at`）
3. 记录日志："自动恢复项 {id}，暂停超时 {hours} 小时"

**边界情况**：当 `pause_timeout_hours` 为 `0` 时，禁用自动恢复。`find_paused_before(0, now)` 返回空 vec。

### S6：同步超时（`sync_timeout_minutes`）

**现状**：`git.rs` 中无 git 操作超时。

**设计**：
将 `git.rs` 从 `std::process::Command` 迁移到 `tokio::process::Command`：
```rust
use tokio::process::Command;

pub async fn prepare_source(params: &PrepareSourceParams) -> Result<(), GitError> {
    let mut child = Command::new(&params.git_binary)
        .arg("clone")
        ...
        .spawn()?;

    let result = tokio::time::timeout(
        Duration::from_mins(params.sync_timeout_minutes),
        child.wait()
    ).await;

    match result {
        Ok(Ok(status)) => { ... }
        Ok(Err(e)) => { ... }
        Err(_) => {
            child.kill().await.ok();
            return Err(GitError::Timeout);
        }
    }
}
```

引入 `PrepareSourceParams` 结构体避免参数膨胀：
```rust
pub struct PrepareSourceParams<'a> {
    pub git_binary: &'a OsStr,
    pub repo_url: &'a str,
    pub dest_dir: &'a Path,
    pub sync_timeout_minutes: u64,
}
```

**回退**：当 `sync_timeout_minutes` 为 `0` 时，不应用超时（无限等待）。

### S7：最大重试次数（`max_retry_attempts`）

**现状**：`task_manager.rs:1265,1454` — `with_backoff_retry(..., 3)`

**设计**：
```rust
fn resolve_max_retries(settings: &AppSettings) -> u32 {
    if settings.max_retry_attempts > 0 {
        settings.max_retry_attempts
    } else {
        3
    }
}
```

将硬编码 `3` 替换为 `resolve_max_retries(&settings)`。

扩展 `with_backoff_retry` 接受 `max_retries: u32` 参数（已有——只需传入解析值）。

### S8：磁盘空间阈值（`disk_space_threshold_gb`）

**现状**：`task_manager.rs:790` — `if repo.platform == "github" { ... 1 ... }`

**设计**：
将硬编码 `1` 替换为 `settings.disk_space_threshold_gb`。

**API 失败回退**：如果磁盘空间 API 调用失败，记录警告并跳过检查（继续同步）。不应因监控 API 失败阻塞同步。

**边界情况**：当 `disk_space_threshold_gb` 为 `0` 时，回退到 `1` GB 最小阈值。

## 重试策略详情

### 可重试错误

定义 `is_retryable_error(e: &GitError) -> bool`：
- `GitError::Timeout` — 可重试（瞬态）
- `GitError::NetworkFailure` — 可重试（瞬态）
- `GitError::AuthFailure` — 不可重试（重试无益）
- `GitError::NotFound` — 不可重试（永久）
- 其他 — 默认不可重试

### 退避时长

定义 `backoff_duration(attempt: u32) -> Duration`：
- 第 0 次：0s（立即）
- 第 1 次：2s
- 第 2 次：4s
- 第 3 次：8s
- 公式：`Duration::from_secs(2u64.pow(attempt))`

### 信号量重新获取

重试时，在退避睡眠前释放信号量许可，在睡眠后重新获取。这避免在退避期间持有并发槽位，允许其他同步项继续。

```rust
// 重试循环伪代码
for attempt in 0..max_retries {
    let _permit = semaphore.acquire().await?;
    match operation().await {
        Ok(v) => return Ok(v),
        Err(e) if is_retryable_error(&e) && attempt < max_retries - 1 => {
            drop(_permit); // 退避期间释放槽位
            tokio::time::sleep(backoff_duration(attempt)).await;
            continue; // 下次迭代重新获取
        }
        Err(e) => return Err(e),
    }
}
```

## 可测试性

所有纯函数无需 mock 即可单元测试：
- `resolve_tick_secs`
- `resolve_max_concurrent`
- `is_cache_expired`
- `resolve_max_retries`
- `is_retryable_error`
- `backoff_duration`
- `should_retry`（组合 `is_retryable_error` + 尝试次数）

`find_paused_before` 通过 `SyncItemRepository` trait mock 测试。

## 改造点（需修改的代码位置）

| 文件 | 行号 | 变更 |
|------|------|------|
| `crates/server/src/main.rs` | 134 | 将硬编码 `60` 替换为 `resolve_tick_secs` |
| `crates/core/src/sync.rs` | 22, 37 | 传递 `settings.git_path` 给 `GitCommand::new` |
| `crates/server/src/state.rs` | 162, 336 | 将硬编码 `4` 替换为 `resolve_max_concurrent` |
| `crates/core/src/git.rs` | 3+ | 迁移到 `tokio::process::Command`，添加超时 |
| `crates/core/src/task_manager.rs` | 790 | 将硬编码 `1` 替换为 `settings.disk_space_threshold_gb` |
| `crates/core/src/task_manager.rs` | 1265, 1454 | 将硬编码 `3` 替换为 `resolve_max_retries` |
| `crates/core/src/task_manager.rs` | 704+ (execute_sync_phases) | 添加缓存过期检查 + spawn_blocking |
| `crates/core/src/task_manager.rs` | 调度器 tick | 添加 `find_paused_before` 调用用于自动恢复 |

## 测试调用点

| 函数 | 测试文件 | 测试用例 |
|----------|-----------|------------|
| `resolve_tick_secs` | `main.rs` 测试 | 0→60, 30→30, 120→120 |
| `resolve_max_concurrent` | `state.rs` 测试 | 0→4, 8→8 |
| `is_cache_expired` | `task_manager.rs` 测试 | 已过期, 未过期, 0=永不 |
| `resolve_max_retries` | `task_manager.rs` 测试 | 0→3, 5→5 |
| `is_retryable_error` | `git.rs` 测试 | timeout=是, auth=否 |
| `backoff_duration` | `git.rs` 测试 | 0→0s, 1→2s, 2→4s |
| `find_paused_before` | `task_manager.rs` 测试 | 空, 有暂停项, 0小时=空 |
