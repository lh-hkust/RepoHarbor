# 提案：死设置接线修复

## 概述

将 8 个已解析但从未被运行时使用的配置项接线生效。每个设置已有 `AppSettings` 字段、CLI 参数和配置文件键——但管线在 `main.rs` / `state.rs` / `task_manager.rs` / `sync.rs` 处中断，从未到达执行路径。

## 动机

用户可以在 `config.toml` 或通过 CLI 参数设置这些值，但服务端静默忽略它们。这是一个正确性缺陷——设置看起来生效但实际毫无效果。

## 受影响设置

| # | 设置 | 配置键 | CLI 参数 | 当前死代码位置 |
|---|---------|-----------|----------|-----------------------------|
| 1 | 调度器间隔 | `scheduler_interval_secs` | `--scheduler-interval-secs` | `main.rs:134` 硬编码 `60` |
| 2 | Git 可执行路径 | `git_path` | `--git-path` | `sync.rs:22,37` 硬编码 `None` |
| 3 | 最大并发同步数 | `max_concurrent_syncs` | `--max-concurrent-syncs` | `state.rs:162,336` 硬编码 `4` |
| 4 | 缓存 TTL 天数 | `cache_ttl_days` | `--cache-ttl-days` | `task_manager.rs` 无过期逻辑 |
| 5 | 暂停超时小时 | `pause_timeout_hours` | `--pause-timeout-hours` | `task_manager.rs` 无恢复逻辑 |
| 6 | 同步超时分钟 | `sync_timeout_minutes` | `--sync-timeout-minutes` | `task_manager.rs` 无超时 |
| 7 | 最大重试次数 | `max_retry_attempts` | `--max-retry-attempts` | `task_manager.rs:1265,1454` 硬编码 `3` |
| 8 | 磁盘空间阈值 | `disk_space_threshold_gb` | `--disk-space-threshold-gb` | `task_manager.rs:790` 硬编码 `1` |

## 范围

- **纳入范围**：用 `AppSettings` 字段替换硬编码值；补齐缺失逻辑（缓存过期、暂停超时、同步超时、磁盘空间检查）。
- **排除范围**：新增设置、UI 变更、配置迁移、超出基本边界检查的设置验证。

## 设计方向

- 提取纯辅助函数封装每个决策点（如 `resolve_tick_secs`、`is_cache_expired`），使逻辑无需运行服务即可测试。
- 复用现有 `with_backoff_retry` 重试逻辑，而非构建并行机制。
- 将 `git.rs` 从 `std::process::Command` 迁移到 `tokio::process::Command` 以支持异步超时。
- 引入 `PrepareSourceParams` 结构体避免参数膨胀。
- 在 `SyncItemRepository` trait 新增 `find_paused_before(hours, now)` 方法用于暂停超时恢复。
