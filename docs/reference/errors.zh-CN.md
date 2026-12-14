# 错误类别与同步异常

## 错误类别

| 类别 | HTTP 状态码 | 说明 |
|----------|------------|-------------|
| `validation` | 400 | 无效输入或路径 |
| `not_found` | 404 | 资源未找到 |
| `forbidden` | 403 | 访问被禁止 |
| `conflict` | 409 | 冲突（如目标重复、同步进行中） |
| `auth` | 401 | 认证失败 |
| `network` | 502 | Git 网络错误 |
| `git_error` | 502 | Git 操作失败 |
| `api_rate_limit` | 429 | GitHub API 速率限制 |
| `quota` | 507 | 磁盘空间不足 |
| `server` | 500 | 内部服务器错误 |
| `database` | 500 | 数据库错误 |

## 同步异常

当 `detect_exceptions` 检测到问题时，预览响应会包含 `exceptions` 数组：

| 类型 | 说明 |
|------|-------------|
| `MassDeletion` | 删除比例超过总文件数的 50% |
| `LicenseTypeChange` | LICENSE 文件类型已变更（警告或严重级别） |
| `SourceUnavailable` | 源仓库不可达 |

如果存在异常，预览任务会以 `awaiting_confirmation` 落库（异常摘要记录在其 `error_message`/`error_category`）而非 `success`，并通过 `task_completed` SSE 事件推送详情。用户可以查看并决定是否继续执行。

`MassDeletion` 是预览之外的安全红线：任何会应用大量删除的全量同步——定时调度、手动执行或重试——都会以 `error_category: "mass_deletion"` 挂起为 `awaiting_confirmation`（不应用任何变更，error 级通知报告计数），只有显式确认（`POST /api/sync/execute` 携带 `force: true`）的执行才会应用删除。守卫仅对 mirror 条目生效——删除仅在 mirror 模式下传播到渡口，非 mirror 条目不检测——且决策未落定期间调度器暂停该条目：首个挂起行即唯一决策点，直到经确认（`force`）或取消落定。

## 409 冲突场景

- 对正在同步的项发起同步：`{ "error": "Sync in progress", "category": "conflict" }`
- 在 dock 迁移期间发起同步：`{ "error": "Dock migration in progress", "category": "conflict" }`

### 冲突错误码

冲突（409）响应携带机器可读的 `error_code`，标明成因的语义分类，客户端可据此精确分诊而无需解析消息文本。该字段为可选（旧版冲突响应可能缺失）；响应其余字段（含消息）零变化。

| 错误码 | 含义 |
|-------|------|
| `migration_failed` | 渡口处于终态 `migration_failed`（编辑/创建/加仓库/迁移守卫）——需先恢复 |
| `migrating` | 渡口正在迁移中；待其落定后重试 |
| `migration_in_progress` | 已有其他渡口迁移请求持有迁移锁 |
| `migration_state` | 渡口的迁移状态阻止该操作（如删除迁移中或迁移失败的渡口） |
| `not_migration_failed` | 恢复被拒：渡口不处于 `migration_failed` 状态 |
| `sync_running` | 有同步任务在运行（条目同步中、任务管理器拒绝、或有任务运行阻止编辑/删除/取消/清缓存/重置） |
| `path_conflict` | 添加该仓库会在渡口/条目间产生重复的解析路径 |
| `cross_dock` | 条目的解析路径与其他渡口的条目重叠 |
| `path_exists` | 搬文件模式的目标路径已存在且未显式同意 `overwrite` |
| `snapshot_in_progress` | 已有一次存储快照采集在进行中 |
| `server_shutting_down` | 服务器正在关机——生命周期操作（暂停/恢复）被拒绝 |
