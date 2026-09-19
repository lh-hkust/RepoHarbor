# 任务清单：死设置接线修复

## T1：调度器间隔

- [ ] T1.1：在 `main.rs` 添加 `resolve_tick_secs(settings: &AppSettings) -> u64` 纯函数
- [ ] T1.2：将 `main.rs:134` 处硬编码 `Duration::from_secs(60)` 替换为 `resolve_tick_secs(&settings)`
- [ ] T1.3：添加单元测试：`resolve_tick_secs` 在值 > 0 时返回 `settings.scheduler_interval_secs`，为 0 时回退到 60

## T2：Git 可执行路径

- [ ] T2.1：为 `GitCommand` 结构体添加 `git_path: Option<PathBuf>` 字段
- [ ] T2.2：更新 `GitCommand::new(git_path: Option<PathBuf>)` 以存储路径
- [ ] T2.3：更新 `sync.rs:22,37` 传递 `settings.git_path` 给 `GitCommand::new`
- [ ] T2.4：添加单元测试：`GitCommand::new(Some(path))` 使用指定路径；`None` 回退到 `"git"`

## T3：最大并发同步数

- [ ] T3.1：添加 `resolve_max_concurrent(max: usize) -> usize` 纯函数
- [ ] T3.2：将 `state.rs:162,336` 处硬编码 `4` 替换为 `resolve_max_concurrent(settings.max_concurrent_syncs)`
- [ ] T3.3：添加单元测试：`resolve_max_concurrent(0)` 返回 4；`resolve_max_concurrent(8)` 返回 8

## T4：缓存 TTL

- [ ] T4.1：添加 `is_cache_expired(paused_at: DateTime<Utc>, ttl_days: u64, now: DateTime<Utc>) -> bool` 纯函数
- [ ] T4.2：在 `execute_sync_phases` 缓存清理段调用 `is_cache_expired`
- [ ] T4.3：用 `spawn_blocking` 包裹文件 I/O 避免阻塞异步运行时
- [ ] T4.4：添加单元测试：`is_cache_expired` 在超期时返回 true，未超期时返回 false

## T5：暂停超时

- [ ] T5.1：在 `SyncItemRepository` trait 添加 `find_paused_before(hours: u64, now: DateTime<Utc>)` 方法
- [ ] T5.2：在 `InMemoryTaskManager` 和 `DbTaskManager` 实现 `find_paused_before`
- [ ] T5.3：在调度器 tick 中调用 `find_paused_before` 自动恢复暂停项
- [ ] T5.4：添加单元测试：超期暂停项被返回；近期暂停项不被返回

## T6：同步超时

- [ ] T6.1：将 `git.rs` 从 `std::process::Command` 迁移到 `tokio::process::Command`
- [ ] T6.2：用 `tokio::time::timeout` 包裹 `prepare_source` / `fetch` / `pull`，使用 `settings.sync_timeout_minutes`
- [ ] T6.3：超时时通过 `child.kill()` 杀死子进程
- [ ] T6.4：引入 `PrepareSourceParams` 结构体替换 8 个位置参数
- [ ] T6.5：添加单元测试：命令超过时长时触发超时

## T7：最大重试次数

- [ ] T7.1：添加 `resolve_max_retries(settings: &AppSettings) -> u32` 纯函数
- [ ] T7.2：将 `task_manager.rs:1265,1454` 处硬编码 `3` 替换为 `resolve_max_retries(&settings)`
- [ ] T7.3：添加单元测试：`resolve_max_retries(0)` 返回 3；`resolve_max_retries(5)` 返回 5

## T8：磁盘空间阈值

- [ ] T8.1：将 `task_manager.rs:790` 处硬编码 `1` 替换为 `settings.disk_space_threshold_gb`
- [ ] T8.2：API 调用失败时优雅处理（记录警告、跳过检查、继续同步）
- [ ] T8.3：添加单元测试：阈值为 0 时回退到 1；阈值为 5 时检查 5 GB

## T9：集成

- [ ] T9.1：验证全部 8 项设置从 `config.toml` → `AppSettings` → 运行时的完整链路
- [ ] T9.2：运行 `cargo fmt && cargo clippy -- -D warnings`
- [ ] T9.3：运行 `cargo test`
- [ ] T9.4：运行 `cd frontend && npm run build`（如前端有变更）
