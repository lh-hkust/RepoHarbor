# 日志规范

本文档定义 RepoHarbor 的日志约定。所有代码（Rust 后端和 TypeScript 前端）必须遵循以下规则。

## 快速规则

1. **始终使用结构化字段** — `tracing::warn!(error = %e, task_id = %task_id, "消息")`，不要用 `tracing::warn!("消息: {}", e)`
2. **小写、过去时消息** — `"failed to update task status"`，不是 `"Failed to update task status"`
3. **模块前缀** — 每条消息以 `module_name:` 开头（如 `"scheduler: failed to list items"`）
4. **`error = %e` 格式化错误** — 始终用 Display 格式的结构化字段，不用 `{:?}` Debug 或内联 `{e}`
5. **包含实体 ID** — 任务上下文中的 error/warn 必须包含 `task_id` 和/或 `item_id` 作为结构化字段
6. **日志中不含敏感信息** — 日志前通过 `redact_credentials()` 过滤可能包含凭证的 URL 或错误

## 日志级别

| 级别 | 使用场景 |
|------|---------|
| `error!` | 操作失败，无法恢复，需要用户干预 |
| `warn!` | 操作失败但已处理；功能降级 |
| `info!` | 仅重要生命周期事件（服务启动/停止、任务开始/完成、数据迁移） |
| `debug!` | 诊断信息：调度周期、任务阶段转换、缓存查找 |
| `trace!` | 细粒度 I/O：文件读写、数据库查询参数、HTTP 请求详情 |

## 结构化字段约定

| 字段 | 格式 | 示例 |
|------|------|------|
| `error` | `error = %e` | `error = %db_err` |
| `task_id` | `task_id = %task_id` | |
| `item_id` | `item_id = %item_id` | |
| `dock_id` | `dock_id = %dock_id` | |
| `path` | `path = %path.display()` | |
| `duration_secs` | `duration_secs = %secs` | |

- 永远不要使用不带 `%` 或 `?` 的裸字段名
- 永远不要用 `err` 或 `e` 作为字段名 — 始终用 `error`
- 对于次要/清理错误，使用 `error = %cleanup_err`

## 消息措辞

- 首字母小写：`"failed to write manifest"` 不是 `"Failed to write manifest"`
- 错误用过去时：`"failed to X"`、`"X failed"`
- 简洁 — 让结构化字段携带数据
- 不要在消息文本中重复结构化字段的值
- 模块前缀：`snake_case:` — 如 `"task_manager: failed to update status"`、`"snapshot: timed out"`

## 模块前缀

| 模块 | 前缀 |
|------|------|
| `task_manager.rs` | `task_manager:` |
| `scheduler_loop.rs` | `scheduler:` |
| `snapshot.rs`（快照） | `snapshot:` |
| `snapshot.rs`（统计缓存） | `stats_cache:` |
| `scheduler_loop.rs`（孤儿清理） | `orphan_cleanup:` |
| `releases.rs` | `releases:` |
| `git.rs` | `git:` |
| `sync.rs` | `sync:` |
| `paths.rs` | `paths:` |
| `task_events.rs` | `sse:` |
| `platform_fixup.rs` | `platform_fixup:` |
| `main.rs` | （生命周期日志无需前缀，panic 用 `panic:`） |

## tokio::spawn 规则

- 每个运行业务逻辑的 `tokio::spawn` 必须处理 panic
- 模式：包装 spawned future 或监督 `JoinHandle`
- panic 时：用 `error!` 记录 `task_id`/`item_id`，将数据库状态标记为失败

## #[instrument] 规则

为跨多个可记录操作的关键 async 函数添加 `#[tracing::instrument]`：
- `submit_task`、`run_sync_worker`、`run_preview_worker`、`run_release_worker`
- `execute_sync_phases`、`execute_preview_phases`、`execute_release_phases`
- `collect_snapshot`、`collect_stats_cache`、`scheduler_tick`

将实体 ID 作为 instrument 字段：`#[instrument(skip(self), task_id, item_id)]`

## 错误上下文要求

每个失败路径的 `error!` 或 `warn!` 必须包含：
1. **正在尝试什么操作**（在消息中）
2. **哪个实体**（作为结构化字段：`task_id`、`item_id`、`dock_id`）
3. **出了什么问题**（作为 `error = %e`）
4. **相关输入**（URL、路径、分支 — 作为结构化字段，敏感信息需脱敏）

## 敏感数据

- 永远不要记录原始 token、密码、API key 或密钥
- URL 在记录前通过 `redact_credentials()` 过滤
- 避免记录会暴露用户主目录的完整文件系统路径
- Panic handler 必须通过 `redact_credentials()` 过滤

## 前端日志

- 使用 `logger` 工具（`frontend/src/utils/logger.ts`），不用原始 `console.*`
- `logger.error` 用于指示 bug 的意外错误
- `logger.warn` 用于可恢复的失败（localStorage、剪贴板、日期格式化）
- Logger 遵循构建模式：生产环境不输出，除非显式启用
- React Error Boundary 包裹 `<App />` 以捕获渲染错误
- 安装全局 `window.onerror` 和 `unhandledrejection` 处理器

## 日志基础设施

- `RUST_LOG` 环境变量控制日志级别（在 `.env.example` 中文档化）
- 默认：`RUST_LOG` 未设置时为 `repoharbor_server=info,tower_http=info`
- 始终尊重用户的 `RUST_LOG` — 不硬编码覆盖
- Panic hook 捕获 backtrace
- 启动横幅记录版本、数据目录和有效日志级别

## 局域网访问日志

局域网访问的所有结构化日志条目使用 `lan:` 模块前缀。

### 模块前缀

每个 LAN 日志条目使用 `lan:` 前缀，后接小写过去时描述：

```
lan: enabled lan listener
lan: revoked session
lan: rejected control plane request
```

### 秘密字段

以下字段**绝不**出现在日志中：

- **邀请码** — 只存摘要（SHA-256），明文永不记录。
- **`poll_token`** — 只存哈希，明文永不记录。
- **会话令牌** — 只存哈希，明文永不记录。
- **CSRF 令牌** — 永不记录。
- **证书私钥** — 永不记录，永不导出。
- **平台 token** — 永不记录。
- **LLM API 密钥** — 永不记录。
- **含凭据的 URL** — 记录前须经 `redact_credentials()` 处理。

### 远端请求审计

LAN 监听器上远端发起的非幂等请求记录：

- `session_id` — 会话标识（非凭据）。
- `peer_ip` — 对端 socket 地址。
- `method` — HTTP 方法。
- `path` — 请求路径（已清洗：剥离控制字符）。

### 生命周期与控制面审计

生命周期事件（生成邀请、批准、拒绝、撤销、全部撤销、启用、停用、重签、SAN 漂移、证书到期拒绝启动、运行时停止触发原因）以 `info!` 或 `warn!` 级别记录。控制面写操作和被拒绝的请求也记录。被拒绝的请求只记录方法与路径类别，不记录 `Origin` 或其他请求头值（只记录被拒绝这一事实）。

### 清洗

所有远端提供的字符串在写入日志前经过清洗（剥离控制字符和 `\r\n`），防止日志注入。审计函数（`sanitize_log_text`、`sanitize_path`、`sanitize_url`）由 `lan::audit` 模块提供，所有 LAN 代码路径必须使用。
