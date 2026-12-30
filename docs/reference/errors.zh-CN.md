# 错误类别与同步异常

## 错误类别

| 类别 | HTTP 状态码 | 说明 |
|----------|------------|-------------|
| `validation` | 400 | 无效输入或路径 |
| `not_found` | 404 | 资源未找到 |
| `auth` | 401, 403 | 认证失败或访问被禁止 |
| `conflict` | 409 | 冲突（如目标重复、同步进行中、操作繁忙） |
| `network` | 502 | 连接上游平台时网络错误 |
| `rate_limit` | 429 | API 速率限制 |
| `timeout` | 504 | 请求超时 |
| `quota` | 507 | 磁盘空间不足 |
| `server` | 500, 502 | 内部服务器错误或意外的上游响应 |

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

### 账号错误码

平台账号接口（见[平台账号](api.zh-CN.md#平台账号)）对来自平台的失败使用与冲突响应相同的 `error_code` 字段——此前只有 409 响应携带错误码。错误响应的其余字段（`error`、`error_category`、`status`）与其它接口相同。

并非这些接口的每个失败都带错误码。账号不存在时返回 `404`，类别为 `not_found`。在请求到达平台之前就被服务端拒绝的请求不带 `error_code`：添加账号时 `token` 缺失或为空白（400，类别 `validation`，带 `field` 与 `reason`）、请求体不是 JSON 对象或无法解析（400）、请求未使用 JSON 内容类型（415）、请求体超过大小上限（413）、查询参数格式不正确（400，框架的纯文本响应）。

| 错误码 | HTTP | `error_category` | 含义 | `error` |
|-------|------|------------------|------|---------|
| `account_platform_unsupported` | 400 | `validation` | 请求中的平台没有账号实现 | `Account support is not available for platform '{platform}'` |
| `account_invalid_list_kind` | 400 | `validation` | 路径或 `list` 查询参数中的列表种类既不是 `starred` 也不是 `watched` | `Invalid list kind '{kind}'` |
| `account_invalid_token` | 401 | `auth` | 平台拒绝了访问令牌 | `The platform rejected the access token` |
| `account_insufficient_permissions` | 403 | `auth` | 令牌无权读取 star 列表或 watch 列表 | `The access token is missing required permissions` |
| `account_rate_limited` | 429 | `rate_limit` | 平台对请求做了限流 | `API rate limit exceeded, resets at {rfc3339} (in {n} seconds)`；没有重置时间时为 `API rate limit exceeded, reset time unknown` |
| `account_upstream_unavailable` | 502 | `network` | 无法连接平台，或平台返回了服务端错误 | `Could not reach the platform` |
| `account_timeout` | 504 | `timeout` | 单次请求平台超时，或列表同步的 60 秒预算耗尽 | `The platform did not respond in time` |
| `account_unexpected_response` | 502 | `server` | 平台返回了上表各行之外的状态码 | `Unexpected response from the platform (HTTP {status})` |
| `account_busy` | 409 | `conflict` | 另一个账号操作（添加、校验、同步或删除）在本次请求等待 10 秒后仍在运行；本次请求未执行任何操作 | `Another account operation is still running, please retry shortly` |

示例——平台拒绝了已保存账号的令牌：

```json
{ "error": "The platform rejected the access token", "error_category": "auth", "status": 401, "error_code": "account_invalid_token" }
```

## 船队错误码

船队接口（资源名 `collections`，见[船队 (Collections)](api.zh-CN.md#船队-collections)）对其失败使用与冲突响应相同的 `error_code` 字段：404 三码、409 一码、400 三码（设计 §4.4）。错误在调用仓储变更前由 handler 预校验判定，因此错误码是精确的——消息仅供人工阅读。

并非这些接口的每个失败都带错误码：名称 trim 后超出 1..64 字符返回 400，类别 `validation`，携带 `field`/`reason` 对 `name` / `must be 1..64 characters after trimming, got {n}`，不带 `error_code`；畸形请求体得到框架的纯文本拒绝。

| 错误码 | HTTP | `error_category` | 含义 | `error` |
|-------|------|------------------|------|---------|
| `collection_not_found` | 404 | `not_found` | 路径指定的船队不存在 | `Collection {id} not found` |
| `collection_parent_not_found` | 404 | `not_found` | 创建或移动指定的父船队不存在 | `Parent collection {id} not found` |
| `repo_not_found` | 404 | `not_found` | 批量成员操作指定的仓库不存在；整批拒绝且无残留 | `Repository {id} not found` |
| `collection_name_conflict` | 409 | `conflict` | 同级名称不区分大小写重复 | `Collection name "{name}" already exists at this level` |
| `collection_cycle` | 400 | `validation` | 指定的新父为该船队自身或其后代 | `The new parent would create a cycle in the collection tree` |
| `collection_depth_exceeded` | 400 | `validation` | 该变更会使树深超过上限 10（根为 0） | `Collection depth would exceed the maximum of 10 levels` |
| `collection_batch_limit` | 400 | `validation` | 批量成员操作超过 100 个仓库 id | `A batch membership change accepts at most 100 repository ids` |

示例——创建时同名冲突：

```json
{ "error": "Collection name \"Firmware\" already exists at this level", "error_category": "conflict", "status": 409, "error_code": "collection_name_conflict" }
```

## 局域网访问错误码

局域网访问使用一组封闭的错误码。每个错误响应的响应体为 `{"error":"<code>"}`，并附带对应的 HTTP 状态码。

| 错误码 | HTTP | 含义 |
|--------|------|------|
| `unauthenticated` | 401 | 无有效会话，或会话已过期、已撤销或绑定到其他 authority。LAN 监听器上无有效会话访问非公开路径时也返回此码。 |
| `pairing_rejected` | 401 | 邀请码不存在、已兑换、已过期或已作废，或 `poll_token` 缺失、无效或已使用。统一响应体，不区分原因。 |
| `forbidden` | 403 | 控制面在 LAN 上被访问，或 `Host`/`Origin`/`Sec-Fetch-Site`/CSRF 校验失败，或控制面准入三件套不满足。 |
| `invalid_request` | 401 | 请求体非法：未知字段、设备名为空或超长、邀请码非规范 base32。 |
| `invalid_lan_config` | 400 | LAN 配置违反校验规则。不报告具体规则。 |
| `not_found` | 404 | 控制面资源不存在：邀请、配对请求或会话 ID 未知或已消失。 |
| `lan_disabled` | 409 | LAN 未启用时调用了控制面动作。 |
| `lan_unavailable` | 503 | LAN 上下文未安装或已封存（恢复出厂设置后）。每个 `/api/lan/*` 端点均返回此码。 |
| `port_in_use` | 409 | LAN 端口（默认 8428）被占用。监听器绝不换到其他端口。 |
| `cert_missing` | 409 | 证书物料缺失且无法生成。 |
| `cert_expired` | 409 | 服务器证书已过期或尚未生效。通过 `POST /api/lan/cert/resign` 重新签发。 |
| `cert_san_mismatch` | 409 | 绑定地址不在证书 SAN 中。通过 `POST /api/lan/cert/resign` 重新签发。 |
| `cert_invalid` | 409 | 证书物料存在但不可用：文件损坏、私钥与证书不配对、CA 不是 CA、服务器证书不是由物料中的 CA 签发。通过 `POST /api/lan/cert/resign` 重新签发。 |
| `forced_off_by_env` | 409 | 环境变量 `REPOHARBOR_LAN_ACCESS=off` 在本次进程中生效。需去掉该变量并重启进程后才能启用 LAN。 |
| `invite_limit_reached` | 409 | 已存在有效邀请码，无法创建新邀请。 |
| `rate_limited` | 429 | 限速命中。响应附带 `Retry-After` 头。 |
| `tls_material_dir_unsupported` | 400 | `tls.material_dir` 不为 `"lan-tls"`。只支持默认目录。 |
