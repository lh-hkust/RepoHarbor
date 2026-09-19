---
comet_change: settings-dead-fix
role: technical-design
canonical_spec: openspec
---

# 设计规格：死设置接线修复

**日期**：2026-09-19
**变更**：settings-dead-fix
**状态**：已批准

## 1. 问题陈述

RepoHarbor 有 8 个运行时设置从 `config.toml` 和 CLI 参数解析到 `AppSettings`，但从未被运行时使用。每个设置在硬编码值处存在死代码路径，替换了配置值。这是一个正确性缺陷——用户可以配置这些值，但服务端静默忽略。

## 2. 受影响设置

| # | 设置 | 配置键 | 死代码位置 | 硬编码值 |
|---|---------|-----------|---------------------|-----------------|
| 1 | 调度器间隔 | `scheduler_interval_secs` | `main.rs:134` | `60` |
| 2 | Git 可执行路径 | `git_path` | `sync.rs:22,37` | `None` |
| 3 | 最大并发同步数 | `max_concurrent_syncs` | `state.rs:162,336` | `4` |
| 4 | 缓存 TTL 天数 | `cache_ttl_days` | `task_manager.rs` | （无逻辑） |
| 5 | 暂停超时小时 | `pause_timeout_hours` | `task_manager.rs` | （无逻辑） |
| 6 | 同步超时分钟 | `sync_timeout_minutes` | `task_manager.rs` | （无超时） |
| 7 | 最大重试次数 | `max_retry_attempts` | `task_manager.rs:1265,1454` | `3` |
| 8 | 磁盘空间阈值 | `disk_space_threshold_gb` | `task_manager.rs:790` | `1` |

## 3. 设计决策

### 3.1 git.rs 全异步迁移

**决策**：将 `git.rs` 从 `std::process::Command` 迁移到 `tokio::process::Command`。

**理由**：同步超时功能（S6）需要杀死长时间运行的 git 进程的能力。`tokio::time::timeout` + `child.kill()` 提供此能力。`std::process::Command` 会阻塞异步运行时。部分迁移会导致不一致的 API 接口。

**影响**：`git.rs` 中所有方法变为 `async`。`sync.rs` 和 `task_manager.rs` 中的调用者需要 `.await`（调用函数已是 async，已经这样做）。

### 3.2 PrepareSourceParams 结构体

**决策**：引入 `PrepareSourceParams<'a>` 结构体替换 `prepare_source()` 的 8 个位置参数。

```rust
pub struct PrepareSourceParams<'a> {
    pub git_binary: &'a OsStr,
    pub repo_url: &'a str,
    pub dest_dir: &'a Path,
    pub sync_timeout_minutes: u64,
}
```

**理由**：该函数已有过多参数。添加 `sync_timeout_minutes` 作为第 9 个位置参数将不可维护。

### 3.3 纯函数提取

**决策**：提取 7 个纯函数用于可测试性。

| 函数 | 输入 | 输出 |
|----------|-------|--------|
| `resolve_tick_secs` | `&AppSettings` | `u64` |
| `resolve_max_concurrent` | `usize` | `usize` |
| `resolve_max_retries` | `&AppSettings` | `u32` |
| `is_cache_expired` | `DateTime<Utc>, u64, DateTime<Utc>` | `bool` |
| `is_retryable_error` | `&GitError` | `bool` |
| `backoff_duration` | `u32` | `Duration` |
| `should_retry` | `&GitError, u32, u32` | `bool` |

**理由**：纯函数无需 mock 即可单元测试，无需运行服务，无需数据库。它们封装决策逻辑，使调用点成为简单的一行代码。

### 3.4 复用 with_backoff_retry

**决策**：扩展现有 `with_backoff_retry` 方法而非构建并行重试机制。

**理由**：`with_backoff_retry` 已存在于 `task_manager.rs:1176` 并在两处调用。它已接受 `max_retries` 参数。只需传入 `resolve_max_retries(&settings)` 而非硬编码 `3`。

### 3.5 find_paused_before 接受外部 now

**决策**：`find_paused_before(hours: u64, now: DateTime<Utc>)` 接受 `now` 作为参数。

**理由**：时间敏感逻辑必须接受外部 `now` 以实现确定性测试。在函数内部使用 `Utc::now()` 使测试无法不进行时间穿越。

### 3.6 spawn_blocking 包裹缓存清理

**决策**：用 `tokio::task::spawn_blocking` 包裹文件 I/O（移除过期缓存目录）。

**理由**：文件系统操作（特别是目录删除）可能阻塞较长时间。在异步运行时的线程池上运行会降低所有其他异步任务的性能。

### 3.7 零值回退语义

**决策**：当设置为 `0` 时，回退到合理默认值而非应用字面零值。

| 设置 | 零值回退 |
|---------|---------------|
| `scheduler_interval_secs` | `60` |
| `max_concurrent_syncs` | `4` |
| `max_retry_attempts` | `3` |
| `disk_space_threshold_gb` | `1` |
| `cache_ttl_days` | 永不过期（特殊） |
| `pause_timeout_hours` | 禁用（特殊） |
| `sync_timeout_minutes` | 无超时（特殊） |

**理由**：`0` 是从配置中省略设置时的默认值。将 `0` 视为"使用硬编码默认值"保持向后兼容。

## 4. 重试策略

### 可重试错误
- `GitError::Timeout` — 可重试（瞬态网络条件）
- `GitError::NetworkFailure` — 可重试（瞬态）
- `GitError::AuthFailure` — 不可重试（重试无益）
- `GitError::NotFound` — 不可重试（永久）
- 其他错误 — 默认不可重试

### 退避时间表
| 尝试 | 延迟 |
|---------|-------|
| 0（首次） | 0s（立即） |
| 1 | 2s |
| 2 | 4s |
| 3 | 8s |
| 公式 | `2^attempt` 秒 |

### 信号量重新获取
退避期间，在睡眠前释放信号量许可，在睡眠后重新获取。避免在退避期间持有并发槽位，允许其他同步项继续。

## 5. 测试策略

所有纯函数无需 mock 即可单元测试：
- 每个函数有 2-3 个测试用例覆盖正常、边界和零值场景
- `find_paused_before` 通过 trait mock 测试
- 集成通过 `cargo test` 和手动配置验证

## 6. 排除范围

- 新增设置（无新配置键）
- UI 变更（前端不受影响）
- 配置迁移（现有配置文件原样工作）
- 超出基本零值回退的设置验证
- 动态配置重载（需要重启）
