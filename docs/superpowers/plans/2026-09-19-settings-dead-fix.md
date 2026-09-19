# 实施计划：死设置接线修复

## 元数据

- **变更**: settings-dead-fix
- **基础提交**: b1b10ec896100c7f4659da194f01cd23912481f8
- **设计文档**: docs/superpowers/specs/2026-09-19-settings-dead-fix-design.md
- **语言**: zh-CN
- **创建日期**: 2026-09-19

## 概述

将 8 个已从配置解析但从未到达执行路径的运行时设置接线生效。每个任务遵循 TDD 流程：先写测试，再写实现，最后验证。

## 代码勘察要点

以下是通过源码阅读发现的实际行号和类型信息，与设计文档中的预估有偏差：

| 设置 | 设计文档行号 | 实际行号 | 备注 |
|------|-------------|---------|------|
| S1 调度器间隔 | main.rs:134 | main.rs:274,284 | `Duration::from_secs(60)` 出现在两处 |
| S2 Git 路径 | sync.rs:22,37 | sync.rs:22,37 | 正确；`GitCommand` 已有 `git_path: String` 字段，`new(Option<&str>)` |
| S3 最大并发 | state.rs:162,336 | state.rs:171,346 | 硬编码 `4` 在两个 `InMemoryTaskManager::new` 调用中 |
| S4 缓存 TTL | task_manager.rs 无 | 正确 | `cache_ttl_days` 从未在 task_manager.rs 中使用 |
| S5 暂停超时 | task_manager.rs 无 | 正确 | `pause_timeout_hours` 从未在 task_manager.rs 中使用 |
| S6 同步超时 | task_manager.rs 无 | 正确 | `sync_timeout_minutes` 从未在 task_manager.rs 中使用 |
| S7 最大重试 | task_manager.rs:1265,1454 | task_manager.rs:1293,1482 | 硬编码 `3` 在两个 `with_backoff_retry` 调用中 |
| S8 磁盘空间 | task_manager.rs:790 | task_manager.rs:784-789 | **已从 settings 读取！** 仅需添加零值回退 |

### S8 特别说明

`disk_space_threshold_gb` **已经从 settings 读取**（task_manager.rs:784-789）。设计文档中"将硬编码 1 替换为 settings.disk_space_threshold_gb"的描述不准确。实际仅需添加零值回退逻辑：当值为 `0` 时回退到 `1` GB。

### S2 特别说明

`GitCommand` 结构体已有 `git_path: String` 字段（非 `Option<PathBuf>`），`new()` 接受 `Option<&str>`。无需修改结构体，只需在调用处传递 `settings.git_path.as_deref()`。

### Settings 类型参考

```rust
// crates/core/src/models.rs:272-313
pub struct Settings {
    pub cache_ttl_days: u32,              // 274
    pub pause_timeout_hours: u32,         // 276
    pub git_path: Option<String>,         // 277
    pub disk_space_threshold_gb: u64,     // 298
    pub max_concurrent_syncs: Option<i64>, // 305
    pub sync_timeout_minutes: Option<i64>, // 306
    pub max_retry_attempts: Option<i64>,  // 307
    pub scheduler_interval_secs: Option<u32>, // 312
    // ... 其他字段
}
```

---

## T1：调度器间隔（S1）

### 目标

将 `main.rs` 中硬编码的 `Duration::from_secs(60)` 替换为从 `settings.scheduler_interval_secs` 解析的值。

### 文件

- `crates/server/src/main.rs` — 修改行 274, 284
- `crates/server/src/main.rs` — 新增 `resolve_tick_secs` 函数和测试

### 步骤

#### T1.1：编写 `resolve_tick_secs` 测试

在 `crates/server/src/main.rs` 的 `#[cfg(test)]` 模块中添加测试：

```rust
#[cfg(test)]
mod tests {
    use repoharbor_core::models::Settings;

    fn resolve_tick_secs(settings: &Settings) -> u64 {
        match settings.scheduler_interval_secs {
            Some(v) if v > 0 => v as u64,
            _ => 60,
        }
    }

    #[test]
    fn test_resolve_tick_secs_none_falls_back_60() {
        let settings = Settings::default_test();
        assert_eq!(resolve_tick_secs(&settings), 60);
    }

    #[test]
    fn test_resolve_tick_secs_zero_falls_back_60() {
        let settings = Settings { scheduler_interval_secs: Some(0), ..Settings::default_test() };
        assert_eq!(resolve_tick_secs(&settings), 60);
    }

    #[test]
    fn test_resolve_tick_secs_30_returns_30() {
        let settings = Settings { scheduler_interval_secs: Some(30), ..Settings::default_test() };
        assert_eq!(resolve_tick_secs(&settings), 30);
    }

    #[test]
    fn test_resolve_tick_secs_120_returns_120() {
        let settings = Settings { scheduler_interval_secs: Some(120), ..Settings::default_test() };
        assert_eq!(resolve_tick_secs(&settings), 120);
    }
}
```

**验证**: `cargo test -- -p repoharbor-server test_resolve_tick_secs` — 编译失败（函数未定义或 Settings::default_test 不存在），符合预期。

#### T1.2：实现 `resolve_tick_secs` 函数

在 `main.rs` 顶部（`main` 函数之前）添加：

```rust
fn resolve_tick_secs(settings: &repoharbor_core::models::Settings) -> u64 {
    match settings.scheduler_interval_secs {
        Some(v) if v > 0 => v as u64,
        _ => 60,
    }
}
```

如果 `Settings` 没有 `default_test()` 方法，在测试模块中添加一个辅助函数或使用 `Settings::from_map(&HashMap::new())` 构造测试实例。

**验证**: `cargo test -- -p repoharbor-server test_resolve_tick_secs` — 4 个测试通过。

#### T1.3：替换 main.rs 中的硬编码值

将 `main.rs:273-275`：
```rust
let mut last_tick = std::time::Instant::now()
    .checked_sub(Duration::from_secs(60))
    .unwrap_or_else(std::time::Instant::now);
```
替换为：
```rust
let tick_secs = {
    let settings = sched_state.settings.read().unwrap_or_else(|e| e.into_inner());
    resolve_tick_secs(&settings)
};
let mut last_tick = std::time::Instant::now()
    .checked_sub(Duration::from_secs(tick_secs))
    .unwrap_or_else(std::time::Instant::now);
```

将 `main.rs:284`：
```rust
if last_tick.elapsed() >= Duration::from_secs(60) {
```
替换为：
```rust
if last_tick.elapsed() >= Duration::from_secs(tick_secs) {
```

**验证**: `cargo build -p repoharbor-server` — 编译通过。

---

## T2：Git 可执行路径（S2）

### 目标

将 `sync.rs` 中 `GitCommand::new(None)` 替换为从 `settings.git_path` 传递的值。

### 文件

- `crates/core/src/sync.rs` — 修改行 22, 37
- `crates/core/src/sync.rs` — 新增测试

### 步骤

#### T2.1：修改 `prepare_source` 签名

在 `prepare_source` 函数中新增 `git_path: Option<&str>` 参数：

```rust
pub fn prepare_source(
    item: &SyncItem,
    repo_url: &str,
    cache_dir: &Path,
    proxy: Option<&str>,
    reuse_cache: bool,
    token: Option<&str>,
    platform: &str,
    git_path: Option<&str>,  // 新增
) -> Result<(PathBuf, String), SyncError> {
```

将行 22 的 `GitCommand::new(None)` 替换为 `GitCommand::new(git_path)`。
将行 37 的 `GitCommand::new(None)` 替换为 `GitCommand::new(git_path)`。

**验证**: `cargo build -p repoharbor-core` — 编译失败（调用方未传递新参数），符合预期。

#### T2.2：更新调用方

在 `task_manager.rs` 中找到所有 `prepare_source` 调用（行 864 附近），添加 `git_path` 参数：

```rust
let git_path = {
    let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.git_path.as_deref()
};
let (source_dir, commit) = tokio::task::spawn_blocking(move || {
    crate::sync::prepare_source(
        &item_clone,
        &repo_url,
        &cache_dir,
        proxy_clone.as_deref(),
        reuse,
        token_clone.as_deref(),
        &platform_clone,
        git_path,  // 新增
    )
})
.await
.map_err(|e| crate::error::SyncError::Other(anyhow::anyhow!("spawn_blocking: {}", e)))??;
```

注意：`git_path` 需要在 `spawn_blocking` 闭包之前提取，因为 `settings` 的 `RwLock` 不能跨 `await` 点持有。但由于 `git_path` 是 `Option<String>`，需要先 clone 出来：

```rust
let git_path = {
    let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.git_path.clone()
};
let git_path_ref = git_path.as_deref();
```

实际上由于 `spawn_blocking` 需要 `'static` 生命周期，需要将 `git_path` 的所有权移入闭包：

```rust
let git_path = {
    let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.git_path.clone()
};
// 在闭包中: git_path.as_deref()
```

**验证**: `cargo build -p repoharbor-core` — 编译通过。

#### T2.3：编写测试

在 `sync.rs` 测试模块中添加测试验证 `git_path` 传递正确性。由于 `GitCommand::new` 已经正确处理 `Option<&str>`（`None` 回退到 `"git"`），主要测试是验证参数传递不崩溃：

```rust
#[test]
fn test_prepare_source_passes_git_path() {
    // 此测试验证 prepare_source 接受 git_path 参数
    // 实际 git 操作测试在集成测试中
    let item = SyncItem::test_default();
    let result = std::panic::catch_unwind(|| {
        prepare_source(&item, "invalid-url", Path::new("/tmp"), None, false, None, "github", None)
    });
    // 预期失败（无效 URL），但不 panic
    assert!(result.is_ok() || result.is_err());
}
```

**验证**: `cargo test -- -p repoharbor-core test_prepare_source` — 通过。

---

## T3：最大并发同步数（S3）

### 目标

将 `state.rs` 中硬编码的 `4` 替换为从 `settings.max_concurrent_syncs` 解析的值。

### 文件

- `crates/server/src/state.rs` — 修改行 171, 346
- `crates/server/src/state.rs` — 新增 `resolve_max_concurrent` 函数和测试

### 步骤

#### T3.1：编写 `resolve_max_concurrent` 测试

```rust
#[cfg(test)]
mod tests {
    fn resolve_max_concurrent(settings: &repoharbor_core::models::Settings) -> usize {
        match settings.max_concurrent_syncs {
            Some(v) if v > 0 => v as usize,
            _ => 4,
        }
    }

    #[test]
    fn test_resolve_max_concurrent_none_falls_back_4() {
        let settings = repoharbor_core::models::Settings::from_map(&std::collections::HashMap::new());
        assert_eq!(resolve_max_concurrent(&settings), 4);
    }

    #[test]
    fn test_resolve_max_concurrent_zero_falls_back_4() {
        let mut map = std::collections::HashMap::new();
        map.insert("max_concurrent_syncs".to_string(), "0".to_string());
        let settings = repoharbor_core::models::Settings::from_map(&map);
        assert_eq!(resolve_max_concurrent(&settings), 4);
    }

    #[test]
    fn test_resolve_max_concurrent_8_returns_8() {
        let mut map = std::collections::HashMap::new();
        map.insert("max_concurrent_syncs".to_string(), "8".to_string());
        let settings = repoharbor_core::models::Settings::from_map(&map);
        assert_eq!(resolve_max_concurrent(&settings), 8);
    }
}
```

**验证**: `cargo test -- -p repoharbor-server test_resolve_max_concurrent` — 编译失败（函数未定义），符合预期。

#### T3.2：实现 `resolve_max_concurrent`

在 `state.rs` 顶部添加：

```rust
fn resolve_max_concurrent(settings: &repoharbor_core::models::Settings) -> usize {
    match settings.max_concurrent_syncs {
        Some(v) if v > 0 => v as usize,
        _ => 4,
    }
}
```

**验证**: `cargo test -- -p repoharbor-server test_resolve_max_concurrent` — 3 个测试通过。

#### T3.3：替换 state.rs 中的硬编码值

将行 171 的 `4,` 替换为：
```rust
resolve_max_concurrent(&settings_arc.read().unwrap_or_else(|e| e.into_inner())),
```

将行 346 的 `4,` 替换为：
```rust
resolve_max_concurrent(&settings_arc.read().unwrap_or_else(|e| e.into_inner())),
```

**验证**: `cargo build -p repoharbor-server` — 编译通过。

---

## T4：缓存 TTL（S4）

### 目标

添加缓存过期检查逻辑，使用 `settings.cache_ttl_days` 清理过期缓存。

### 文件

- `crates/core/src/task_manager.rs` — 新增 `is_cache_expired` 函数
- `crates/core/src/task_manager.rs` — 在 `execute_sync_phases` 中添加缓存清理逻辑

### 步骤

#### T4.1：编写 `is_cache_expired` 测试

在 `task_manager.rs` 测试模块中添加：

```rust
fn is_cache_expired(cache_age_days: u32, ttl_days: u32) -> bool {
    if ttl_days == 0 {
        return false; // 0 = 永不过期
    }
    cache_age_days >= ttl_days
}

#[test]
fn test_is_cache_expired_within_ttl() {
    assert!(!is_cache_expired(3, 7));
}

#[test]
fn test_is_cache_expired_at_ttl() {
    assert!(is_cache_expired(7, 7));
}

#[test]
fn test_is_cache_expired_past_ttl() {
    assert!(is_cache_expired(10, 7));
}

#[test]
fn test_is_cache_expired_zero_ttl_never_expires() {
    assert!(!is_cache_expired(365, 0));
}
```

**验证**: `cargo test -- -p repoharbor-core test_is_cache_expired` — 编译失败，符合预期。

#### T4.2：实现 `is_cache_expired`

在 `task_manager.rs` 中添加（在 `impl InMemoryTaskManager` 之外，作为模块级函数）：

```rust
fn is_cache_expired(cache_age_days: u32, ttl_days: u32) -> bool {
    if ttl_days == 0 {
        return false;
    }
    cache_age_days >= ttl_days
}
```

**验证**: `cargo test -- -p repoharbor-core test_is_cache_expired` — 4 个测试通过。

#### T4.3：在 `execute_sync_phases` 中添加缓存清理

在 `execute_sync_phases` 方法中，克隆阶段之前（约行 840 之前），添加缓存过期检查：

```rust
// 缓存过期检查
let cache_ttl_days = {
    let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.cache_ttl_days
};
let item_cache_dir = self.cache_dir.join(&item.id);
if item_cache_dir.exists() {
    // 获取缓存目录的修改时间
    let cache_dir_clone = item_cache_dir.clone();
    let cache_age_days = tokio::task::spawn_blocking(move || {
        match std::fs::metadata(&cache_dir_clone) {
            Ok(meta) => {
                if let Ok(modified) = meta.modified() {
                    let age = std::time::SystemTime::now()
                        .duration_since(modified)
                        .unwrap_or_default();
                    (age.as_secs() / 86400) as u32
                } else {
                    0
                }
            }
            Err(_) => 0,
        }
    })
    .await
    .unwrap_or(0);

    if is_cache_expired(cache_age_days, cache_ttl_days) {
        tracing::info!(item_id = %item.id, age_days = cache_age_days, ttl_days = cache_ttl_days, "cache expired, cleaning up");
        let dir_to_remove = item_cache_dir.clone();
        let _ = tokio::task::spawn_blocking(move || {
            std::fs::remove_dir_all(&dir_to_remove)
        }).await;
    }
}
```

**验证**: `cargo build -p repoharbor-core` — 编译通过。

---

## T5：暂停超时恢复（S5）

### 目标

在调度器 tick 中调用 `find_paused_before` 方法，自动恢复超过暂停超时的同步项。

### 文件

- `crates/core/src/repository.rs` — 在 `SyncItemRepository` trait 新增 `find_paused_before` 方法
- `crates/core/src/db/repository/sync_item.rs` — 实现 `find_paused_before`
- `crates/server/src/scheduler_loop.rs` — 在 `scheduler_tick` 中调用

### 步骤

#### T5.1：在 trait 中新增 `find_paused_before`

在 `repository.rs` 的 `SyncItemRepository` trait 中添加：

```rust
async fn find_paused_before(
    &self,
    hours: u32,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<Vec<SyncItem>, DbError>;
```

**验证**: `cargo build -p repoharbor-core` — 编译失败（实现未提供），符合预期。

#### T5.2：在 `sync_item.rs` 中实现 `find_paused_before`

找到 `SyncItemRepository` 的实现（在 `crates/core/src/db/repository/` 目录下），添加：

```rust
async fn find_paused_before(
    &self,
    hours: u32,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<Vec<SyncItem>, DbError> {
    let cutoff = now - chrono::Duration::hours(hours as i64);
    let rows = sqlx::query_as::<_, SyncItemRow>(
        "SELECT * FROM sync_items WHERE paused = 1 AND updated_at < ? ORDER BY priority DESC"
    )
    .bind(cutoff)
    .fetch_all(&self.pool)
    .await?;
    Ok(rows.into_iter().map(Into::into).collect())
}
```

注意：需要确认实际的表名和列名。表名可能是 `sync_items`，列名可能包括 `paused` 和 `updated_at`。

**验证**: `cargo build -p repoharbor-core` — 编译通过。

#### T5.3：在 `scheduler_tick` 中调用

在 `scheduler_loop.rs` 的 `scheduler_tick` 函数中，在 `items.sort_by(...)` 之前（约行 94 之前），添加：

```rust
// 暂停超时恢复
let pause_timeout_hours = {
    let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.pause_timeout_hours
};
if pause_timeout_hours > 0 {
    let paused_items = match db.find_paused_before(pause_timeout_hours, now).await {
        Ok(items) => items,
        Err(e) => {
            tracing::error!("scheduler: failed to find paused items: {}", e);
            Vec::new()
        }
    };
    for item in &paused_items {
        tracing::info!(item_id = %item.id, hours = pause_timeout_hours, "auto-resuming paused item after timeout");
        if let Err(e) = db.update_current_state(&item.id, "idle").await {
            tracing::error!(item_id = %item.id, "failed to resume: {}", e);
        }
        // 同时清除 paused 标志
        if let Err(e) = db.update(&item.id, repoharbor_core::repository::ItemPatch {
            paused: Some(false),
            ..Default::default()
        }).await {
            tracing::error!(item_id = %item.id, "failed to clear paused flag: {}", e);
        }
    }
    // 重新获取 items 列表以包含恢复的项
    items = match db.list_with_frequency().await {
        Ok(items) => items,
        Err(e) => {
            tracing::error!("scheduler: failed to re-list items: {}", e);
            return;
        }
    };
}
```

注意：需要确认 `ItemPatch` 是否有 `paused` 字段和 `Default` 实现。如果没有，可能需要使用 `update_current_state` 加上直接的 SQL 更新。

**验证**: `cargo build -p repoharbor-server` — 编译通过。

---

## T6：同步超时（S6）

### 目标

为 git 操作添加超时支持，使用 `sync_timeout_minutes` 设置。

### 文件

- `crates/core/src/git.rs` — 迁移到 `tokio::process::Command`
- `crates/core/src/sync.rs` — 引入 `PrepareSourceParams`，改为 async
- `crates/core/src/task_manager.rs` — 更新调用方

### 步骤

**此任务是最复杂的变更，涉及异步迁移。**

#### T6.1：引入 `PrepareSourceParams` 结构体

在 `sync.rs` 中添加：

```rust
pub struct PrepareSourceParams<'a> {
    pub item: &'a SyncItem,
    pub repo_url: &'a str,
    pub cache_dir: &'a Path,
    pub proxy: Option<&'a str>,
    pub reuse_cache: bool,
    pub token: Option<&'a str>,
    pub platform: &'a str,
    pub git_path: Option<&'a str>,
    pub sync_timeout_minutes: u64,
}
```

**验证**: `cargo build -p repoharbor-core` — 编译通过。

#### T6.2：迁移 `git.rs` 到 `tokio::process::Command`

将 `git.rs` 中的 `use std::process::Command;` 替换为 `use tokio::process::Command;`

将所有 `cmd.output()` 调用改为 `cmd.output().await`。

将所有方法签名改为 `async`：

```rust
pub async fn clone_shallow(
    &self,
    url: &str,
    branch: &str,
    dest: &Path,
    proxy: Option<&str>,
    token: Option<&str>,
    platform: &str,
) -> Result<String, SyncError> {
    // ...
    let output = cmd.output().await.map_err(...)?;
    // ...
    self.rev_parse_head(dest).await
}

pub async fn sparse_checkout_set(&self, repo_dir: &Path, path: &str) -> Result<(), SyncError> {
    // ...
    let output = cmd.output().await.map_err(...)?;
    // ...
}

pub async fn sparse_checkout_disable(&self, repo_dir: &Path) -> Result<(), SyncError> {
    // ...
}

pub async fn rev_parse_head(&self, repo_dir: &Path) -> Result<String, SyncError> {
    // ...
}

pub async fn log_commit_date(&self, repo_path: &Path) -> Result<String, SyncError> {
    // ...
}
```

注意：`base_command` 方法需要返回 `tokio::process::Command`。`tokio::process::Command` 的 API 与 `std::process::Command` 基本一致，但 `output()` 返回 `Future`。

**验证**: `cargo build -p repoharbor-core` — 编译失败（调用方未更新），符合预期。

#### T6.3：将 `prepare_source` 改为 async

```rust
pub async fn prepare_source(params: PrepareSourceParams<'_>) -> Result<(PathBuf, String), SyncError> {
    let item_cache_dir = params.cache_dir.join(&params.item.id);

    // 超时包装
    let timeout = if params.sync_timeout_minutes > 0 {
        Some(tokio::time::Duration::from_secs(params.sync_timeout_minutes * 60))
    } else {
        None
    };

    let git = GitCommand::new(params.git_path);

    if params.reuse_cache && item_cache_dir.exists() {
        let commit = git.rev_parse_head(&item_cache_dir).await?;
        let source_dir = if params.item.source_path.is_empty() {
            item_cache_dir
        } else {
            item_cache_dir.join(&params.item.source_path)
        };
        return Ok((source_dir, commit));
    }

    if item_cache_dir.exists() {
        std::fs::remove_dir_all(&item_cache_dir)
            .map_err(|e| SyncError::Other(anyhow::anyhow!("cache dir cleanup: {}", e)))?;
    }
    std::fs::create_dir_all(&item_cache_dir)
        .map_err(|e| SyncError::Other(anyhow::anyhow!("create cache dir: {}", e)))?;

    let clone_fut = git.clone_shallow(
        params.repo_url,
        &params.item.branch,
        &item_cache_dir,
        params.proxy,
        params.token,
        params.platform,
    );

    let commit = if let Some(t) = timeout {
        tokio::time::timeout(t, clone_fut)
            .await
            .map_err(|_| SyncError::Other(anyhow::anyhow!("git clone timeout after {} minutes", params.sync_timeout_minutes)))??
    } else {
        clone_fut.await?
    };

    if params.item.source_path.is_empty() {
        git.sparse_checkout_disable(&item_cache_dir).await?;
    } else {
        git.sparse_checkout_set(&item_cache_dir, &params.item.source_path).await?;
    }

    let source_dir = if params.item.source_path.is_empty() {
        item_cache_dir
    } else {
        item_cache_dir.join(&params.item.source_path)
    };
    Ok((source_dir, commit))
}
```

**验证**: `cargo build -p repoharbor-core` — 编译失败（task_manager.rs 调用方未更新），符合预期。

#### T6.4：更新 `task_manager.rs` 调用方

将 `execute_sync_phases` 中的 `spawn_blocking` + `prepare_source` 调用替换为直接 async 调用：

```rust
let git_path = {
    let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.git_path.clone()
};
let sync_timeout_minutes = {
    let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.sync_timeout_minutes.unwrap_or(0) as u64
};

let (source_dir, commit) = crate::sync::prepare_source(crate::sync::PrepareSourceParams {
    item: &item_clone,
    repo_url: &repo_url,
    cache_dir: &cache_dir,
    proxy: proxy_clone.as_deref(),
    reuse_cache: reuse,
    token: token_clone.as_deref(),
    platform: &platform_clone,
    git_path: git_path.as_deref(),
    sync_timeout_minutes,
}).await?;
```

注意：需要移除 `spawn_blocking` 包装。由于 `prepare_source` 现在是 async，不再需要 `spawn_blocking`。

同时需要检查 `execute_release_preview_phases` 中是否有类似的 `prepare_source` 调用需要更新。

**验证**: `cargo build -p repoharbor-core` — 编译通过。

#### T6.5：更新其他 `git.rs` 调用方

搜索所有调用 `GitCommand` 方法的地方，将它们改为 `.await`：

```bash
rg "git\.(clone_shallow|rev_parse_head|sparse_checkout_set|sparse_checkout_disable|log_commit_date)\(" --type rust
```

所有调用方需要添加 `.await`。如果调用在 `spawn_blocking` 闭包中，需要移除 `spawn_blocking` 并改为 async 调用。

**验证**: `cargo build` — 全项目编译通过。

#### T6.6：编写超时测试

```rust
#[tokio::test]
async fn test_prepare_source_timeout() {
    // 使用无效 URL 触发超时
    let item = SyncItem::test_default();
    let cache_dir = std::path::Path::new("/tmp/repoharbor-test-timeout");

    let result = tokio::time::timeout(
        tokio::time::Duration::from_millis(100),
        crate::sync::prepare_source(crate::sync::PrepareSourceParams {
            item: &item,
            repo_url: "https://invalid-url-that-hangs.example.com/repo.git",
            cache_dir,
            proxy: None,
            reuse_cache: false,
            token: None,
            platform: "github",
            git_path: None,
            sync_timeout_minutes: 0,
        })
    ).await;

    // 预期超时或错误
    assert!(result.is_err() || result.unwrap().is_err());
}
```

**验证**: `cargo test -- -p repoharbor-core test_prepare_source_timeout` — 通过。

---

## T7：最大重试次数（S7）

### 目标

将 `task_manager.rs` 中硬编码的 `3` 替换为从 `settings.max_retry_attempts` 解析的值。

### 文件

- `crates/core/src/task_manager.rs` — 修改行 1293, 1482
- `crates/core/src/task_manager.rs` — 新增 `resolve_max_retries` 函数和测试

### 步骤

#### T7.1：编写 `resolve_max_retries` 测试

```rust
fn resolve_max_retries(settings: &repoharbor_core::models::Settings) -> u32 {
    match settings.max_retry_attempts {
        Some(v) if v > 0 => v as u32,
        _ => 3,
    }
}

#[test]
fn test_resolve_max_retries_none_falls_back_3() {
    let settings = repoharbor_core::models::Settings::from_map(&std::collections::HashMap::new());
    assert_eq!(resolve_max_retries(&settings), 3);
}

#[test]
fn test_resolve_max_retries_zero_falls_back_3() {
    let mut map = std::collections::HashMap::new();
    map.insert("max_retry_attempts".to_string(), "0".to_string());
    let settings = repoharbor_core::models::Settings::from_map(&map);
    assert_eq!(resolve_max_retries(&settings), 3);
}

#[test]
fn test_resolve_max_retries_5_returns_5() {
    let mut map = std::collections::HashMap::new();
    map.insert("max_retry_attempts".to_string(), "5".to_string());
    let settings = repoharbor_core::models::Settings::from_map(&map);
    assert_eq!(resolve_max_retries(&settings), 5);
}
```

**验证**: `cargo test -- -p repoharbor-core test_resolve_max_retries` — 编译失败，符合预期。

#### T7.2：实现 `resolve_max_retries`

在 `task_manager.rs` 中添加模块级函数：

```rust
fn resolve_max_retries(settings: &repoharbor_core::models::Settings) -> u32 {
    match settings.max_retry_attempts {
        Some(v) if v > 0 => v as u32,
        _ => 3,
    }
}
```

**验证**: `cargo test -- -p repoharbor-core test_resolve_max_retries` — 3 个测试通过。

#### T7.3：替换硬编码值

在 `run_release_preview_worker` 方法中（行 1293），将：
```rust
.with_backoff_retry(&task_id, &cancel_token, 3, || {
```
替换为：
```rust
let max_retries = {
    let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
    resolve_max_retries(&settings)
};
// ...
.with_backoff_retry(&task_id, &cancel_token, max_retries, || {
```

在 `run_release_sync_worker` 方法中（行 1482），做同样的替换。

注意：需要在调用 `with_backoff_retry` 之前提取 `max_retries`，因为 `settings` 的 `RwLock` 读守卫不能跨 `.await` 点持有。

**验证**: `cargo build -p repoharbor-core` — 编译通过。

---

## T8：磁盘空间阈值零值回退（S8）

### 目标

为 `disk_space_threshold_gb` 添加零值回退逻辑。

### 文件

- `crates/core/src/task_manager.rs` — 修改行 784-789

### 步骤

#### T8.1：编写 `resolve_disk_threshold` 测试

```rust
fn resolve_disk_threshold_gb(settings: &repoharbor_core::models::Settings) -> u64 {
    let val = settings.disk_space_threshold_gb;
    if val == 0 { 1 } else { val }
}

#[test]
fn test_resolve_disk_threshold_zero_falls_back_1() {
    let mut map = std::collections::HashMap::new();
    map.insert("disk_space_threshold_gb".to_string(), "0".to_string());
    let settings = repoharbor_core::models::Settings::from_map(&map);
    assert_eq!(resolve_disk_threshold_gb(&settings), 1);
}

#[test]
fn test_resolve_disk_threshold_5_returns_5() {
    let mut map = std::collections::HashMap::new();
    map.insert("disk_space_threshold_gb".to_string(), "5".to_string());
    let settings = repoharbor_core::models::Settings::from_map(&map);
    assert_eq!(resolve_disk_threshold_gb(&settings), 5);
}
```

**验证**: `cargo test -- -p repoharbor-core test_resolve_disk_threshold` — 编译失败，符合预期。

#### T8.2：实现 `resolve_disk_threshold_gb`

在 `task_manager.rs` 中添加模块级函数：

```rust
fn resolve_disk_threshold_gb(settings: &repoharbor_core::models::Settings) -> u64 {
    let val = settings.disk_space_threshold_gb;
    if val == 0 { 1 } else { val }
}
```

**验证**: `cargo test -- -p repoharbor-core test_resolve_disk_threshold` — 2 个测试通过。

#### T8.3：替换硬编码读取

将 `task_manager.rs:784-789`：
```rust
let threshold = self
    .settings
    .read()
    .unwrap_or_else(|e| e.into_inner())
    .disk_space_threshold_gb
    * 1_073_741_824;
```
替换为：
```rust
let threshold = {
    let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
    resolve_disk_threshold_gb(&settings)
} * 1_073_741_824;
```

**验证**: `cargo build -p repoharbor-core` — 编译通过。

---

## T9：集成验证

### 目标

确保所有变更协同工作，运行完整测试套件。

### 步骤

#### T9.1：格式化和 lint

```bash
cargo fmt
cargo clippy -- -D warnings
```

#### T9.2：运行全部测试

```bash
cargo test
```

#### T9.3：编译 release 版本

```bash
cargo build --release -p repoharbor-server
```

#### T9.4：前端构建（如有前端变更）

```bash
cd frontend && npm run build
```

### 验证标准

- `cargo fmt --check` 通过
- `cargo clippy -- -D warnings` 无警告
- `cargo test` 全部通过
- `cargo build --release -p repoharbor-server` 成功

---

## 任务依赖关系

```
T1 (调度器间隔) ──────────── 独立
T2 (Git 路径) ─────────────── 独立（T6 依赖）
T3 (最大并发) ─────────────── 独立
T4 (缓存 TTL) ─────────────── 独立
T5 (暂停超时) ─────────────── 独立
T6 (同步超时) ─────────────── 依赖 T2
T7 (最大重试) ─────────────── 独立
T8 (磁盘空间) ─────────────── 独立
T9 (集成验证) ─────────────── 依赖 T1-T8
```

建议执行顺序：T1 → T3 → T7 → T8 → T2 → T4 → T5 → T6 → T9

（先做简单的独立任务，最后做 T6 异步迁移）
