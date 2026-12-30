# API 参考

所有端点以 `/api` 为前缀。响应为 JSON。错误返回 `{ "error": "...", "category": "..." }` 及对应的 HTTP 状态码。

## 健康检查

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/health` | 健康检查 — 返回 `{ "status": "ok" }` |

## Docks

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/docks` | 列出所有 docks |
| `POST` | `/api/docks` | 创建 dock（请求体：`{ "name": "...", "root_path": "...", "naming_strategy": "{owner}/{repo}", "scheduler_enabled": true }`） |
| `GET` | `/api/docks/:id` | 获取 dock 详情 |
| `PATCH` | `/api/docks/:id` | 更新 dock（name, root_path, naming_strategy, default_proxy, default_sync_frequency, scheduler_enabled, move_files）。修改 root_path 或 naming_strategy 会触发文件迁移预览确认流程。设置 `scheduler_enabled: false` 会取消该 dock 下所有正在运行的同步任务。 |
| `DELETE` | `/api/docks/:id` | 删除 dock |
| `GET` | `/api/docks/:id/overlaps` | 检查与其他 dock 的路径重叠 |
| `GET` | `/api/docks/:id/deletion-preview` | 预览删除 dock 的影响 |
| `POST` | `/api/docks/:id/edit-preview` | 预览 dock 编辑变更（请求体：`{ "root_path": "...", "naming_strategy": "..." }`）。返回受影响项的旧/新路径、文件数、大小和截断标志。 |
| `POST` | `/api/docks/:id/recover` | 清除 `migration_failed` 死状态，使该渡口可以重新编辑、调度和删除。仅当 `migration_state` 为 `migration_failed` 时有效：迁移中返回 `409`，其他状态的渡口返回 `409`（无可恢复内容），未知 id 返回 `404`。恢复保持已存储的路径/命名配置与当前文件布局不变，且**不会**重试失败的迁移；如需移动文件，请在恢复后重新执行路径变更。 |
| `POST` | `/api/docks/:id/repositories` | 向 dock 添加仓库（请求体：`{ "repo_id": "...", "create_default_sync_items": true, "default_branch": "develop" }`）。当 `create_default_sync_items` 为 true（默认）且该仓库在此 dock 中还没有默认同步项时，会创建一个默认同步项；其分支为 `default_branch`（去除首尾空白后非空时），否则为 `main`（字段缺省、为 `null` 或空白）。路径冲突检测中的候选项使用同一分支。不带 `default_branch` 时行为与以往完全一致。 |
| `DELETE` | `/api/docks/:id/repositories/:repo_id` | 从 dock 移除仓库 |

## 船队 (Collections)

船队（API 资源名 `collections`，界面显示名「船队 / Fleet」）是纯元数据的命名容器，按树形嵌套组织仓库：一个仓库可同时属于任意多个船队；下列任何操作都不移动文件、不触碰同步项、不触发同步——船队只标记仓库，从不改变其位置。成员批量操作单次至多 100 个仓库 id。

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/collections` | 全量扁平列表，按 `parent_id`（根级在前）、`position`、`id` 排序。每项：`{ "id", "parent_id"（null = 根级）, "name", "position", "created_at", "updated_at", "repo_count", "repo_count_recursive" }`——直属与递归两级成员计数。空库返回 `[]` |
| `GET` | `/api/collections/stats` | 每个船队一条的递归子树指标（见[船队指标](#船队指标)） |
| `POST` | `/api/collections` | 创建船队（请求体：`{ "name": "...", "parent_id": "...", "position": 2 }`——`parent_id` 与 `position` 可选）。名称 trim 后须为 1..64 字符，且与同级名称不区分大小写地唯一；树深 ≤ 10（根为 0）。`position` 插入到该同级槽位（其后同级顺移），缺省追加末尾。返回 201 与创建后的 `Collection`。错误：409 `collection_name_conflict`；404 `collection_parent_not_found`；400 `collection_depth_exceeded`；非法名称 400 |
| `PATCH` | `/api/collections/:id` | 改名/移父/排序一次完成——请求体字段均可选：`name`、`parent_id`、`position`。省略的字段保持原值；显式 `"parent_id": null` 移到根级；`"parent_id": "..."` 移到该船队之下；`position` 重插到该同级槽位。返回更新后的 `Collection`。错误：404 `collection_not_found` / `collection_parent_not_found`；409 `collection_name_conflict`；400 `collection_cycle`（新父为自身或后代）/ `collection_depth_exceeded` / 非法名称 |
| `DELETE` | `/api/collections/:id` | 删除船队：子船队上提一级（追加到被删船队原父级的剩余子级之后），成员关系解除；仓库、同步项与文件毫发无损。**204 无响应体**。错误：404 `collection_not_found` |
| `POST` | `/api/collections/:id/repos` | 批量加入仓库（请求体：`{ "repo_ids": ["..."] }`，至多 100；重复 id 只计一次）。幂等：已是成员的仓库跳过并计入 `skipped`。整批先验证后写入，仓库不存在时整批拒绝、无残留。返回 `{ "added": n, "skipped": n }`。错误：400 `collection_batch_limit`；404 `collection_not_found` / `repo_not_found` |
| `DELETE` | `/api/collections/:id/repos` | 批量移除仓库（请求体：`{ "repo_ids": [...] }`，至多 100）。移除成员关系绝不级联到仓库、同步项或文件；非成员（或已不存在）的 id 无害地计 0。返回 `{ "removed": n }`。错误：400 `collection_batch_limit`；404 `collection_not_found` |

机器可读错误码见[船队错误码](errors.zh-CN.md#船队错误码)。

### 船队指标

`GET /api/collections/stats` 对每个船队按递归子树聚合一条：

- 字段：`{ "id", "repo_count", "repo_count_recursive", "total_size", "item_count", "status_breakdown", "last_sync_at" }`。
- `repo_count` 计直属成员，`repo_count_recursive` 计整个子树成员；同一仓库在两个兄弟船队各计一次。
- `total_size` 为成员 `total_size` 之和、`item_count` 为成员同步项数之和（均递归）。
- `status_breakdown`——`{ "success", "failed", "paused", "in_progress", "other" }`：每个成员仓库恰归一桶，优先级 `failed`（任一同步项失败——失败后暂停亦计入）> `in_progress`（有活跃任务）> `paused`（全部暂停）> `success`（全部成功）> `other`（未同步、部分或无同步项）。
- `last_sync_at`——递归成员同步项 `last_synced_at` 的最大值；从未同步过为 `null`。空库返回 `[]`。

船队不参与配置导出：船队树、成员关系以及三个船队设置项（[`collection_removal_behavior`](settings.zh-CN.md#船队)、`collection_panel_visible`、`collection_filter_recursive`）都不会写入导出的配置。增量导入不影响船队及这些设置项。全量导入会重建仓库表并随之清空全部成员关系（`repo_collections`），但保留船队树（`collections`）本身，并使三个船队设置项回落默认值。

## 仓库

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/repositories` | 列出所有仓库（可选：`?dock_id=...`）。返回聚合字段：`sync_item_count`、`dock_names`、`aggregated_status`、`has_dirty_items`。船队筛选（见[船队 (Collections)](#船队-collections)）：`?collection_id=...&include_descendants=true\|false` 只保留该船队的成员仓库——缺省含整个子树，`include_descendants=false` 仅直属。未知 `collection_id` 匹配空（200 空数组）。船队筛选与 `dock_id`、`size_*`、`sort_*` AND 叠加。不带 `collection_id` 时响应与既有版本逐字节一致 |
| `POST` | `/api/repositories` | 从 URL 创建仓库（请求体：`{ "url": "https://github.com/owner/repo" }`）。新建仓库时会顺带把 `repo_url` 与新仓库 url 精确相等且 `repo_id` 仍为 NULL 的同步项即时补链（导入遗留场景；尽力而为，绝不让创建本身失败）。URL 已存在时直接返回既有仓库、不做补链。 |
| `GET` | `/api/repositories/:id` | 获取仓库详情。详情携带 `collections` 数组——该仓库的直属船队：`[{ "id": "...", "name": "..." }]`（始终存在，可为空；成员关系为 N:N） |
| `GET` | `/api/repositories/:id/delete-preview` | 预览删除仓库的影响。返回将被级联删除的 sync_items、sync_tasks、dock_repository 关联，以及本地文件列表。预览还携带 `collection_count` —— 该仓库直属船队成员关系的数量，删除时将一并解除（INV-RC-3；恒存在，含 0） |
| `DELETE` | `/api/repositories/:id` | 删除仓库。级联删除关联的 sync_items、sync_tasks、dock_repository 记录和仓库本身。可选 `?delete_files=true` 同时删除本地同步文件 |
| `GET` | `/api/repositories/:id/branches` | 列出仓库分支。返回 `{ "branches": ["master", ...], "default_branch": null, "truncated": false, "error": false }`。`default_branch` 可能为 null（当 git 库无法确定时）。`truncated` 为 true 时表示分支数超过 100。`error` 为 true 时表示分支列表获取失败（请查看服务器日志）。 |

## 同步项

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `POST` | `/api/sync-items` | 创建同步项（请求体：`{ "repo_id", "dock_id", "item_type", "branch", "source_path", "sync_frequency" }`）。`item_type` 必须为 `source` 或 `release`。当 `branch` 省略或为空时，自动使用仓库默认分支作为 fallback。当 `sync_frequency` 省略（或为空字符串）时，回退使用所属 dock 的 `default_sync_frequency`；显式发送 `null` 则直接创建为手动项（见[同步频率](#同步频率)）。 |
| `GET` | `/api/sync-items` | 列出同步项（查询：`?dock_id=&repo_id=&status=`）。响应包含 `last_commit_date`（仓库级 `pushed_at`，不可用时为 null）和 `latest_release_date`（不可用时为 null）。 |
| `GET` | `/api/sync-items/:id` | 获取同步项详情 |
| `PATCH` | `/api/sync-items/:id` | 更新同步项（mirror, proxy, exclude_patterns, branch, release_filter, local_path_override, sync_frequency, paused）。发送 `"sync_frequency": null`（或 `""`）将清除频率为手动；省略该字段则保持原值不变。 |
| `DELETE` | `/api/sync-items/:id` | 删除同步项 |
| `GET` | `/api/sync-items/:id/deletion-preview` | 预览删除同步项的影响 |
| `POST` | `/api/sync-items/:id/move` | 将同步项移动到另一个 dock（请求体：`{ "target_dock_id", "move_files": bool }`） |
| `POST` | `/api/sync-items/:id/config-preview` | 预览同步项的配置变更 |

### 同步频率

`sync_frequency` 驱动调度器。支持的格式（区分大小写，首尾空白会被去除）：

- 命名档位：`hourly`、`daily`、`daily:HH:MM`、`weekly`、`weekly:D:HH:MM`——时刻与星期按固定间隔近似（`daily` 为 1 天，`weekly` 为 7 天）。
- 时长字符串，可组合 `d`/`h`/`m` 单位，最小 1 分钟：`1d`、`12h`、`30m`、`1h30m`。

**不支持** cron 表达式。

语义：

- `null` 表示**手动（不参与调度）**：调度器不会自动提交该项（空字符串同样视为手动）。手动项仍可通过显式触发同步。
- 创建（`POST /api/sync-items`）：请求中的显式非空值优先；显式 `"sync_frequency": null` 直接选择手动，明确退出渡口默认回退；省略该字段（或发送 `""`）回退使用所属 dock 的 `default_sync_frequency`，dock 也未设置则为手动。解析结果在创建时一次性拷贝；此后修改 dock 默认频率不影响已存在的项。dock 默认频率无效时会被忽略，项保持手动。
- 更新（`PATCH /api/sync-items/:id`）：显式 `null`（或 `""`）将频率清除为手动——**不会**回退到 dock 默认值；省略 `sync_frequency` 字段则保持存储值不变。
- 创建与更新中非空的非法取值均返回 `400`（`Invalid sync_frequency value: ...`）。
- dock 的 `default_sync_frequency` 通过 `POST`/`PATCH /api/docks` 设置，遵循同一套格式约束；非空的非法取值在创建与更新中均返回 `400`（`Invalid default_sync_frequency value: ...`）。显式 `null`（或空字符串）表示清除默认（=无默认）；省略该字段则保持存储值不变。
- 调度器还会跳过已暂停的项、所在 dock `scheduler_enabled: false` 的项，以及调度时无法解析的频率。

## 同步任务

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/sync-tasks` | 列出所有同步任务（可选：`?limit=20&offset=0` 分页） |
| `GET` | `/api/sync-tasks?item_id=...` | 列出特定项的同步任务历史 |
| `GET` | `/api/sync-tasks?status=...&error_category=...&task_type=...&date_from=...&date_to=...&sort=...&page=...&per_page=...` | 筛选/分页任务列表。`task_type` 接受 `sync`（非 release 项的任务，含无运行时快照的任务）、`migrate`（release 项），以及防御性的 `source`/`release`（item_type 词汇）。未知取值返回空列表（与状态筛选行为一致）。类型读取自任务的 `runtime_config_snapshot`（遗留 `repo` 快照按 `source` 归类） |
| `POST` | `/api/logs/cleanup` | 按保留策略删除旧任务 |
| `GET` | `/api/logs/stats` | 获取任务日志统计（总数、按状态、按失败类别） |

任务状态取值：`pending`、`running`、`success`、`failed`、`cancelled`、`interrupted`，另有 `awaiting_confirmation`（等待用户的决策点：Release 同步以未决校验和冲突结束——冲突原因记录在任务的 `error_message`/`error_category: "checksum_mismatch"`——或同步/预览触发大量删除守卫，以 `error_category: "mass_deletion"` 落库并在 `error_message` 中记录删除计数）与 `partial`（冲突以保留不匹配文件的本地版本方式解决）。被守卫暂停的同步不应用任何变更：磁盘文件原样保留，条目 `last_status` 报告 `awaiting_confirmation`，并发出一则 error 级通知。条目后续完成的同步（含强制确认）会将其挂起的 `awaiting_confirmation` 任务落定为真实结果；`POST /api/tasks/:id/cancel` 则是放弃该决策点。注意：以未决冲突结束的 Release 同步其 SSE `task_completed` 事件仍携带状态 `success` 和 `checksum_mismatches` 负载（用于驱动冲突对话框）；以 `GET /api/sync-tasks` 与 `GET /api/tasks/:id/status` 返回的持久化任务状态为准。

## 调度器

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/scheduler/status` | 获取调度器状态（enabled, scheduled item count, per-dock scheduling status） |
| `POST` | `/api/scheduler/toggle` | 启用/禁用调度器（请求体：`{ "enabled": bool }`） |

## 同步操作（异步）

同步操作是异步的。预览和执行返回 HTTP 202 及任务 ID。进度通过 SSE 推送。

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `POST` | `/api/sync/preview` | 启动预览任务（请求体：`{ "item_ids": ["..."] }`）。返回 202 及 `[{ task_id, sync_item_id }]`。检测到异常的预览以 `awaiting_confirmation` 落库（异常摘要记录在 `error_message`/`error_category`），不再记为 `success`；其 `task_completed` 事件仍携带 `preview_id`/`preview`，并在 `error` 上带异常详情。 |
| `POST` | `/api/sync/execute` | 从预览结果启动执行任务（请求体：`{ "preview_id": "..." }`，可选 `force: true` 用于确认应用大量删除，可选查询：`?checksum_action=overwrite\|keep_existing\|skip_mismatched`）。未带 `force` 的执行会被大量删除守卫拦下（待应用变更中删除占比过半）：任务以 `error_category: "mass_deletion"` 挂起为 `awaiting_confirmation`，不应用任何变更，并发出含计数的 error 级通知。`force: true` 即确认通道：仅此类执行会应用删除，并落定条目挂起的决策点。返回 202 及 `{ task_id, status }`。 |
| `POST` | `/api/releases/sync` | 启动 Release 同步任务（请求体：`{ "item_id": "...", "checksum_action": "overwrite\|keep_existing\|skip_mismatched" }`）。返回 202 及 `{ task_id, status }`。 |
| `POST` | `/api/tasks/:id/cancel` | 取消正在运行的任务（返回 200 及 `{ status: "cancel_requested" }`），或终结性取消处于 `awaiting_confirmation` 的持久化任务——即用户显式放弃的校验和冲突或大量删除守卫决策点（返回 200 及 `{ status: "cancelled" }`）。放弃大量删除挂起任务时会同时清除条目的 `awaiting_confirmation` 状态。任务不存在或已处于其他终态时返回 404。 |
| `GET` | `/api/tasks/:id/status` | 获取单个任务状态：运行中报告阶段/进度；终态报告持久化状态及 `error_message`/`error_category`，便于轮询方解释任务结束原因。 |
| `GET` | `/api/tasks/:id/events` | SSE 事件流（`text/event-stream`）。推送 `phase_change` 和 `task_completed` 事件，30 秒心跳。如果任务不存在返回 404。 |
| `GET` | `/api/events/stream` | 全局 SSE 事件流（`text/event-stream`）。推送所有任务的事件，包括磁盘扫描的事件（见[磁盘扫描状态与事件](#磁盘扫描状态与事件)）。 |

### 任务事件类型 (SSE)

- `phase_change`: `{ task_id, phase, current, total }` — 进度更新（如 `phase: "clone"`, `current: 0`, `total: 1`）
- `task_completed`: `{ task_id, status, duration_secs, checksum_mismatches, ... }` — 最终结果（status: `success`/`failed`/`cancelled`）。`checksum_mismatches` 在无不匹配时为 `null`，在不匹配时为 `{ path, old_checksum, new_checksum }` 数组。

### 并发控制

最多 4 个并发任务。超出的任务排队，状态为 `current_state: "queued"`。

### 409 冲突

- 对正在同步的项发起同步返回 409：`{ "error": "Sync in progress", "category": "conflict" }`。
- 在 dock 迁移期间发起同步返回 409：`{ "error": "Dock migration in progress", "category": "conflict" }`。

## GitHub Releases

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/releases/list?owner=...&repo=...` | 列出 GitHub 仓库的最近 Release |
| `POST` | `/api/releases/preview` | 预览 Release 同步变更（请求体：`{ "item_id": "..." }`）。返回 202 及 `{ task_id, status }`。SSE `task_completed` 事件包含 `preview` 字段，提供文件级差异（待下载、待删除、未变化）。 |
| `POST` | `/api/releases/sync` | 执行 Release 同步（请求体：`{ "item_id": "...", "preview_id": "...", "checksum_action": "overwrite\|keep_existing\|skip_mismatched" }`）。提供 `preview_id` 时使用缓存的预览数据；否则直接同步。返回 202 及 `{ task_id, status }`。 |
| `POST` | `/api/releases/classify` | 按平台/架构分类资产（请求体：`{ "owner": "...", "repo": "...", "proxy": "..." }`）。返回 `{ "assets": [{ "name": "...", "os": "windows\|null", "arch": "x64\|null" }], "summary": { "platforms": [...], "architectures": [...] } }`。 |

## 配置

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/config` | 获取完整配置（docks, repositories, items, settings） |
| `POST` | `/api/config/import` | 导入配置 JSON（请求体：`{ "json": "..." }`） |
| `GET` | `/api/config/export` | 导出配置 JSON（不含 `llm_api_key`） |

## 设置

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/settings` | 获取所有设置 |
| `PUT` | `/api/settings` | 更新设置 |
| `POST` | `/api/settings/restart` | 重启服务器以应用新设置 |

## 文件系统

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/fs/browse?path=...` | 浏览目录内容 |
| `POST` | `/api/fs/validate?path=...` | 验证路径（存在、是目录、可读） |
| `POST` | `/api/fs/mkdir` | 创建目录（请求体：`{ "path": "..." }`） |
| `GET` | `/api/fs/canonical?path=...` | 获取规范路径 |
| `GET` | `/api/fs/system-browse?path=...` | 浏览系统目录内容（所有驱动器/挂载点） |
| `POST` | `/api/fs/system-validate?path=...` | 验证系统路径 |
| `POST` | `/api/fs/system-mkdir` | 创建系统目录（请求体：`{ "path": "..." }`） |
| `GET` | `/api/fs/system-canonical?path=...` | 获取系统规范路径 |
| `POST` | `/api/fs/open` | 在系统文件管理器中打开文件夹（请求体：`{ "path": "..." }`） |

## 统计

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/stats/storage` | 获取存储统计 |
| `GET` | `/api/stats/storage-analysis` | 获取详细存储分析 |
| `GET` | `/api/stats/storage-overview` | 获取存储概览摘要 |
| `POST` | `/api/stats/storage-snapshot` | 触发存储快照（磁盘扫描）。返回 202 及 `{ status, task_id }`；扫描进行中返回 409，`error_code` 为 `snapshot_in_progress` |
| `GET` | `/api/stats/storage-snapshot` | 获取磁盘扫描的状态：空闲、进行中的扫描，或上一次扫描的结束情况。只读内存，不遍历目录 |
| `GET` | `/api/stats/storage-trend` | 获取存储趋势 |
| `GET` | `/api/stats/storage-by-platform` | 按平台获取存储分布 |
| `GET` | `/api/stats/storage-top-repos` | 获取存储使用量最高的仓库（可选查询参数：`?dock_id=&limit=&with_growth=`；`with_growth` 为每一行追加 `growth` 对象，见下方字段说明） |

### 统计接口字段说明

- `GET /api/stats/storage`：`docks[].dock_path_size.total_size` 与 `files_count`
  （以及顶层的 `dock_path_size` 合计）取自该渡口最近一次磁盘扫描快照；该渡口还没有快照时，
  服务器为本次请求遍历一次渡口目录。`data_source` 为 `db` 表示取自快照，为 `fallback`
  表示本次遍历所得。同步任务不再更新这些数值。
- `GET /api/stats/storage-overview`：`snapshot_taken_at` 的类型为 `string` 或 `null`，
  格式 `YYYY-MM-DD HH:MM:SS`（UTC），表示最近一次完成的磁盘扫描快照的写入时刻；没有快照时
  为 `null`。`last_snapshot_at` 的含义不变，仍是统计缓存的采集时刻。
- `GET /api/stats/storage-overview`：`days_until_full` 等于 `disk_available_bytes`
  所在磁盘的剩余空间，除以该盘上各渡口目录最近 30 天的日增速之和；合计增速不为正、
  可用空间为 0 或有效快照点少于 3 个时为 `null`。
- `GET /api/stats/storage-top-repos`：每一行是一个「仓库 × 渡口」组合，`storage_size` 是该组合
  全部同步项的 `storage_size` 之和，在同步时测量（磁盘扫描不改变它）；各行按 `storage_size`
  降序返回。查询参数：`dock_id`（可选，只取该渡口）、`limit`（可选，缺省 10，上限 1000；
  不是正整数时返回 `400`）与 `with_growth`（可选，见下面几点）。
- `GET /api/stats/storage-top-repos`：`with_growth` 只接受 `true` 或 `false`（缺省 `false`）；
  其他取值返回 `400`，错误信息为 `with_growth must be true or false`（`error_category` 为
  `validation`）。不带 `with_growth`，或 `with_growth=false` 时，响应与以往完全相同。
- `GET /api/stats/storage-top-repos?with_growth=true`：每一行多出一个 `growth` 对象，包含 `7d`
  与 `30d` 两个窗口。数据不足时窗口为 `null`；否则为
  `{ "delta", "rate_pct", "from_date", "to_date", "calendar_days" }`：
  `delta` 是 `to_date` 当天的大小减去 `from_date` 当天的大小，单位字节（缩小时为负）；
  `rate_pct` 是 `delta ÷ from_date 当天的大小 × 100`，该大小为 0 时为 `null`；
  `from_date` 与 `to_date` 是两个快照日（`YYYY-MM-DD`）；`calendar_days` 是
  `to_date − from_date + 1`。服务端仍按 `storage_size` 排序，按增量排名由客户端完成。
  响应示例（`with_growth=true`；前两行跨过了一个没有快照的周末，第三行三天前才出现且起点
  大小为 0，最后一行数据不足）：

  ```json
  [
    {
      "repo_id": "6f1c…", "repo_name": "widget", "repo_owner": "acme",
      "dock_id": "d1", "dock_name": "RepoHarbor", "platform": "github",
      "storage_size": 524288000, "sync_items_count": 3, "source_count": 2, "release_count": 1,
      "growth": {
        "7d":  { "delta": 104857600, "rate_pct": 25.0,  "from_date": "2026-12-11", "to_date": "2026-12-18", "calendar_days": 8 },
        "30d": { "delta": 188743680, "rate_pct": 56.25, "from_date": "2026-11-19", "to_date": "2026-12-18", "calendar_days": 30 }
      }
    },
    {
      "repo_id": "a93b…", "repo_name": "legacy-app", "repo_owner": "acme",
      "dock_id": "d1", "dock_name": "RepoHarbor", "platform": "gitlab",
      "storage_size": 104857600, "sync_items_count": 1, "source_count": 1, "release_count": 0,
      "growth": {
        "7d":  { "delta": -26214400, "rate_pct": -20.0, "from_date": "2026-12-11", "to_date": "2026-12-18", "calendar_days": 8 },
        "30d": { "delta": 20971520,  "rate_pct": 25.0,  "from_date": "2026-11-19", "to_date": "2026-12-18", "calendar_days": 30 }
      }
    },
    {
      "repo_id": "c07d…", "repo_name": "new-service", "repo_owner": "acme",
      "dock_id": "d2", "dock_name": "Alpha", "platform": "github",
      "storage_size": 314572800, "sync_items_count": 2, "source_count": 2, "release_count": 0,
      "growth": {
        "7d":  { "delta": 314572800, "rate_pct": null, "from_date": "2026-12-16", "to_date": "2026-12-18", "calendar_days": 3 },
        "30d": { "delta": 314572800, "rate_pct": null, "from_date": "2026-12-16", "to_date": "2026-12-18", "calendar_days": 3 }
      }
    },
    {
      "repo_id": "5be2…", "repo_name": "tools", "repo_owner": "acme",
      "dock_id": "d2", "dock_name": "Alpha", "platform": "github",
      "storage_size": 10485760, "sync_items_count": 1, "source_count": 1, "release_count": 0,
      "growth": { "7d": null, "30d": null }
    }
  ]
  ```

- `GET /api/stats/storage-top-repos?with_growth=true`：窗口的计算规则。`D` 是表中最大的快照日，
  终点是该组合在 `D` 当天的行（`D` 当天没有行，或表为空时，两个窗口都是 `null`）。对 N 天的
  窗口（7 或 30），名义起点是 `S = D − (N − 1)`；在日期落于 `[S − 3, D − 1]` 内的行里取离 `S`
  最近的一行作为起点（天数相同时取更早的一行），范围内没有行时该窗口为 `null`。3 天的容差
  用于跨过 RepoHarbor 没有运行的周末和节假日，因此 `calendar_days` 可能大于 N；在窗口内才出现
  的组合以它最早的一行为起点，其 `calendar_days` 小于 N。
- `GET /api/stats/storage-top-repos?with_growth=true`：数据来源与可用时间。窗口比较的是按仓库的
  每日快照表（`repo_storage_snapshots`）中的两行；该表在 RepoHarbor 运行的每个 UTC 日为每个
  「仓库 × 渡口」组合记录一行（由统计缓存任务每 30 分钟以及每次磁盘快照写入，保留 90 天）。
  不回填历史：从有快照的第二天起可以显示增量，在此之前所有行的两个窗口都是 `null`。当天的行
  会持续刷新，因此终点为今天的窗口在当天内仍会变化。读取该表失败时，接口仍返回 `200`，所有行
  的两个窗口都是 `null`，并记录一条警告日志。
- `GET /api/stats/storage-top-repos?with_growth=true`：已知限制。仓库在平台上改名或转移后以新的
  URL 重新添加时，会得到新的 `repo_id`，因此被视为新仓库（原组合逐渐缩小或消失，新组合从 0
  开始），两者不会合并。同步项占用在同步时测量：长期未同步的同步项保留上一次的大小，在
  RepoHarbor 之外删除的文件不会反映进来，所以实际已经缩小的仓库可能显示 `delta` 为 0。
  没有快照的日期不会被补造，起点取容差范围内最近的一行。

### 磁盘扫描状态与事件

磁盘扫描在 `POST /api/stats/storage-snapshot` 之后于后台运行，启动之后和 UTC 零点
的定时采集同样会触发。每次扫描都以自己的 `task_id` 上报：手动触发时即 202 响应中的
任务标识，定时采集则为新生成的标识。

`GET /api/stats/storage-snapshot` 从内存返回扫描状态，页面打开或事件流重连时可以直接查询：

- 服务启动后尚未扫描过时返回 `{ "state": "idle" }`。
- 扫描进行中 `state` 为 `waiting`（等待运行中的同步任务结束）、`scanning` 或
  `finalizing`（写入快照行），`phase` 为同一取值。其余字段描述这次扫描：`task_id`、
  `started_at`（RFC 3339）、`docks_total`、`docks_done`、`current_dock_id`、
  `current_dock_name`、`files_scanned`、`bytes_scanned`、`total_bytes_expected`（各渡口
  上一次快照大小之和，有渡口还没有快照时为 `null`）、`current_path`、`errors`、
  `last_error`、`elapsed_secs`（不含等待阶段）以及 `outcome: null`。
- 扫描结束后 `state` 为 `completed` 或 `failed`，其余字段相同，`phase` 保留扫描结束时
  所处的阶段，`outcome` 为下文所述的结果摘要。上一次扫描的记录保留到下一次扫描开始。

全局事件流用两种事件承载同一次扫描：

- `operation_progress`：`{ task_id, dock_id, phase, current, total, message, scan }`。
  外层字段含义不变：`phase` 为 `waiting`、`scanning` 或 `finalizing`；`dock_id` 为正在
  统计的渡口，否则为空串 `""`；`current` 与 `total` 按渡口计数；`message` 为 `null`。
  新增的 `scan` 对象为
  `{ dock_name, dock_index, files_scanned, bytes_scanned, total_bytes_expected, current_path, errors, last_error, elapsed_secs }`。
  进入每个阶段、开始和结束每个渡口时各发出 1 条，统计渡口期间此外每秒最多 4 条。
- `operation_completed`：扫描结束时发出一次，为 `{ task_id, dock_id: "", success, summary }`。
  `summary` 为 `{ success, docks_total, docks_done, docks_failed, files_count, total_size, errors, last_error, duration_secs, error_code, error, warning }`。
  `error_code` 为 `list_docks_failed`（无法读取渡口列表）、`walk_failed`（渡口目录无法统计，或整个
  目录无法读取——缺失、无法列出、所在磁盘未挂载）或 `aborted`（服务在扫描结束前停止）；扫描任务
  本身 panic 时 `summary` 只有 `error`；同一次扫描在只读接口的记录中以
  `outcome.error_code` = `panicked` 结束，因为记录中会保留原因，即使事件里没有。
  扫描完成但存在无法读取的条目时 `warning` 有值，表示统计结果可能偏小。

`current_path` 与 `last_error` 为相对渡口目录的路径，最长 120 个字符，因此不会泄露本机
路径。条目 `snapshot` 的渡口级 `sync_progress` 与 `sync_completed` 事件，以及采集中止时的
`sync_failed`，均保持不变。

## 平台

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/platforms` | 列出所有支持的平台及其状态 |
| `PUT` | `/api/platforms/:platform/enabled` | 启用/禁用平台（请求体：`{ "enabled": bool }`） |
| `GET` | `/api/platforms/:platform/token` | 获取平台令牌 |
| `PUT` | `/api/platforms/:platform/token` | 设置平台令牌（请求体：`{ "token": "..." }`） |
| `DELETE` | `/api/platforms/:platform/token` | 删除平台令牌 |
| `GET` | `/api/platforms/:platform/quota` | 获取平台 API 配额状态 |
| `POST` | `/api/platforms/:platform/verify` | 校验平台令牌但不存储（请求体：`{ "token": "..." }` 校验待保存的令牌，或 `{}` 校验已存储的令牌）。成功返回 `{ "valid": true, "login": "...", "display_name": "...", "avatar_url": "...", "profile_url": "..." }`。错误码与账号路由一致（`account_invalid_token`、`account_insufficient_permissions`、`account_rate_limited`、`account_upstream_unavailable`、`account_timeout`、`account_platform_unsupported`） |
| `GET` | `/api/github/quota` | 获取 GitHub API 配额状态 |

## 平台账号

平台账号是 Git 托管平台上的一个身份，通过粘贴访问令牌或经 GitHub 的 OAuth 登录添加。令牌保存在服务端，只会出现在 `POST /api/platform-accounts` 的请求体中：**这些接口的响应体都不含令牌**。

| 方法 | 路径 | 说明 |
|--------|------|------|
| `GET` | `/api/platform-accounts/providers` | 提供账号实现的平台。返回 `{ "platforms": ["github"] }` |
| `GET` | `/api/platform-accounts` | 全部账号及其各列表的同步状态。返回 `PlatformAccount[]`；从未同步过的列表没有对应条目 |
| `POST` | `/api/platform-accounts` | 添加账号（请求体：`{ "platform": "github", "token": "..." }`）。服务端先向平台询问该令牌属于谁，再询问该令牌能否读取 star 列表与 watch 列表；三个请求全部通过后才保存账号。已存在的账号更新令牌与资料。返回 `PlatformAccount` |
| `POST` | `/api/platform-accounts/:id/verify` | 重新执行添加时的三项检查，并刷新账号的资料与 `last_verified_at`。平台拒绝时，已保存的令牌与资料保持不变。返回 `PlatformAccount` |
| `DELETE` | `/api/platform-accounts/:id` | 删除账号及其各列表的状态与快照。返回 `{ "status": "ok" }`；账号不存在时返回 `404` |
| `POST` | `/api/platform-accounts/:id/lists/:kind/sync` | 读取列表 `kind`（`starred` 或 `watched`）的全部页面并整体替换其快照。返回 `PlatformAccountListStatus`。最多读取 100 页；读满第 100 页后平台仍声明有下一页时 `truncated` 为 `true`。整次同步的预算为 60 秒。任一页出错或预算耗尽都会使请求以错误结束，并保留原有快照 |
| `GET` | `/api/platform-accounts/:id/repos?list=starred&dock_id=&q=&only_actionable=&offset=0&limit=100` | 列表 `kind` 快照的一页。`list` 必填；`dock_id`、`q`、`only_actionable`、`offset`（默认 0）、`limit`（默认 100，上限 500）可选。返回 `PlatformAccountRepoPage` |
| `GET` | `/api/platform-accounts/:id/avatar` | 账号的头像，由服务端从平台图床取回——与所有账号请求一样经全局代理设置发出——浏览器无需直连平台的图床。平台响应的 `Content-Type` 与缓存头（`Cache-Control`、`ETag`、`Last-Modified`、`Expires`）原样透传，浏览器的 `If-None-Match` / `If-Modified-Since` 一并转发，已缓存的头像可能因此返回 `304`。账号或头像不存在时返回 `404`；其他平台失败按账号错误码返回 |
| `POST` | `/api/platform-accounts/oauth/start` | 发起 GitHub 的 OAuth 登录（请求体：`{ "method": "web" }` 或 `{ "method": "device" }`）。`web` 返回 `{ "session_id": "...", "authorize_url": "https://github.com/login/oauth/authorize?..." }`——浏览器被送往的授权页，GitHub 完成授权后重定向回本服务的 `/oauth/callback`（面向用户的页面，不是 API）；服务器不在回调端口上时，`web` 改为返回 `{ "fallback_to_device": true }`。`device` 返回 `{ "session_id": "...", "user_code": "WDJB-MJHT", "verification_uri": "https://github.com/login/device", "expires_in": 900, "interval": 5 }`。会话有效期为 15 分钟。不支持的平台返回 `400 account_platform_unsupported` |
| `POST` | `/api/platform-accounts/oauth/poll` | 查询登录会话的进展（请求体：`{ "session_id": "..." }`）。用户尚未完成授权时返回 `{ "status": "pending" }`；登录成功添加账号后返回 `{ "status": "success", "account": PlatformAccount }`——与粘贴令牌走同一条管线，响应不含令牌；超过会话有效期返回 `{ "status": "expired" }`；用户拒绝授权返回 `{ "status": "denied" }`；登录本身失败返回 `{ "status": "error", "message": "..." }`。响应不携带轮询用的 `interval`：客户端按 start 应答的节奏轮询（设备流的 `interval`）——默认 5 秒——服务器在会话内部因 `slow_down` 放慢的节奏对客户端不可见。会话不存在时返回 `404` |

### 平台账号接口的响应

- `PlatformAccount` — `{ id, platform, login, display_name, avatar_url, profile_url, account_type, created_at, updated_at, last_verified_at, lists }`。`lists` 中每个至少同步过一次的列表对应一个 `PlatformAccountListStatus`。`account_type` 是账号的身份类型，来自平台的上报（GitHub `GET /user` 的 `type` 字段）：`user`（个人登录名）或 `organization`（组织）。
- `PlatformAccountListStatus` — `{ list_kind, synced_at, item_count, truncated }`。`synced_at` 为 UTC 时间，格式 `YYYY-MM-DD HH:MM:SS`。
- `PlatformAccountRepoPage` — `{ items, total, offset, limit, counts, synced_at, truncated }`。
  - `items` — 本页的行：`{ remote_id, owner, repo, full_name, html_url, description, is_private, is_archived, is_fork, default_branch, listed_at, repo_id, in_dock, state }`。仓库字段来自平台；`repo_id`、`in_dock` 与 `state` 表示本地仓库库中该仓库的位置。
  - `state` — `new`（本地没有匹配的仓库）、`in_dock`（在 `dock_id` 指定的渡口）、`in_other_dock`（在别的渡口）、`not_in_dock`（在库中但不在任何渡口）或 `in_library`（在库中；未指定 `dock_id` 时使用）。owner 与 repo 的比较不区分大小写。匹配到多个库中的仓库时，取在该渡口中的那一行，没有则取最早创建的一行。
  - `in_dock` — 指定 `dock_id` 时为 `true` 或 `false`，否则为 `null`。
  - `total` — 应用 `q` 与 `only_actionable` 之后剩余的行数。`q` 对 `full_name` 做不区分大小写的匹配。`only_actionable=true` 只保留状态为 `new` 或 `not_in_dock` 的行；未指定 `dock_id` 时忽略该参数。
  - `counts` — 整个列表按状态的计数 `{ new, in_dock, in_other_dock, not_in_dock }`，不受 `q` 与 `only_actionable` 影响。未指定 `dock_id` 时，以及列表从未同步过时，为 `null`。
  - `synced_at`、`truncated` — 列表的同步状态。从未同步过的列表返回 `200`：`items` 为空、`total` 为 `0`、`counts` 与 `synced_at` 为 `null`、`truncated` 为 `false`。

行的排序：没有 `listed_at` 的行（即 watch 列表的全部仓库）靠后，其余先按 `listed_at` 降序，再按 `full_name` 升序。

添加、校验、同步与删除账号串行执行：这类请求最多等待前一个操作 10 秒，等待超时则返回 `409`，`error_code` 为 `account_busy`，且不执行该操作。同步是同步请求，快照写入完成后才返回。账号请求经全局代理设置发出。账号不存在时，这些请求一律返回 `404`，类别为 `not_found`。

来自平台的失败携带 `error_code`，上文的 `409 account_busy` 同样如此。在请求到达平台之前就被服务端拒绝的请求则不带：`token` 缺失或为空白、请求体不是 JSON 对象或无法解析（400）、请求未使用 JSON 内容类型（415）、请求体超过大小上限（413）、查询参数格式不正确（框架返回的纯文本 400）。详见[账号错误码](errors.zh-CN.md#账号错误码)。

## 磁盘使用与仪表盘

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/disk-usage` | 获取磁盘使用信息 |
| `GET` | `/api/dashboard/summary` | 获取仪表盘摘要（仓库总数、同步项、存储、最近活动） |

## 遗留 API（向后兼容）

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/roots` | 列出根目录（遗留） |
| `POST` | `/api/roots` | 创建根目录（遗留） |
| `DELETE` | `/api/roots/:id` | 删除根目录（遗留） |
| `POST` | `/api/groups` | 创建文件夹组（遗留） |
| `DELETE` | `/api/groups` | 删除文件夹组（遗留） |
| `GET` | `/api/items/:id/destinations` | 列出目标（遗留） |
| `POST` | `/api/items/:id/destinations` | 添加目标（遗留） |
| `PATCH` | `/api/items/:id/destinations/:destId` | 更新目标（遗留） |
| `DELETE` | `/api/items/:id/destinations/:destId` | 删除目标（遗留） |

## 局域网访问

局域网访问在端口 **8428** 上新增一个 HTTPS 监听器，提供与本机（`127.0.0.1:8427`）相同的 API 和相同的权限。**默认关闭**，需显式启用。

### 响应头

| 头 | 适用范围 | 说明 |
|----|---------|------|
| `X-RepoHarbor-Lan: 1` | LAN 监听器（8428）的每个响应 | 标记响应来自 LAN 管线。前端据此区分 LAN 的 401（跳转配对页）与本机的 401。 |

### 请求头

| 头 | 要求位置 | 说明 |
|----|---------|------|
| `X-RepoHarbor-Control: 1` | 8427 上的每个 `/api/lan/*` 请求 | 控制面的强制自定义头。跨站请求因此必然触发 CORS 预检，被 loopback CORS 策略挡下。 |
| `X-Lan-Poll-Token: <token>` | 8428 上的 `POST /lan/pairing/status` | 携带兑换响应签发的 `poll_token`，也可放在请求体中。**不得**放在 query string 中。 |
| `X-CSRF-Token: <token>` | 8428 上每个已认证的非幂等请求 | CSRF 令牌，从 `lan_csrf` cookie 读取。所有写操作必须携带。 |

### Cookie

| Cookie | 属性 | 说明 |
|--------|------|------|
| `lan_session` | `HttpOnly`、`Secure`、`SameSite=Strict`、`Path=/`、host-only | 会话令牌。配对批准时签发。绝对到期 7 天，不续期。 |
| `lan_csrf` | `Secure`、`SameSite=Strict`、`Path=/`、host-only、**非** `HttpOnly` | CSRF 令牌。与 `lan_session` 一并签发。前端读取后填入 `X-CSRF-Token`。 |

### 公开配对端点（8428，无需会话）

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/lan/pairing` | 服务端渲染的配对页（HTML，带 CSP）。不反射任何用户输入。 |
| `GET` | `/lan/assets/pairing.js` | 配对页脚本。`/lan/assets/` 下只服务 `pairing.js` 和 `pairing.css`。 |
| `GET` | `/lan/assets/pairing.css` | 配对页样式。 |
| `POST` | `/lan/pairing/redeem` | 兑换邀请码。请求体：`{"invite":"<code>","device_name":"<name>"}`。返回 `202 {"state":"pending","poll_token":"..."}`。不签发会话。 |
| `POST` | `/lan/pairing/status` | 轮询配对状态。需要 `X-Lan-Poll-Token` 头（或请求体字段）。返回 `200 {"state":"pending"}` 或 `200 {"state":"approved"}` + `Set-Cookie: lan_session` + `Set-Cookie: lan_csrf`，或 `200 {"state":"rejected"}`。 |

8428 上其他路径在无有效会话时一律返回 `401 {"error":"unauthenticated"}`。

### 控制面端点（8427，仅 loopback）

控制面注册在本机（`127.0.0.1:8427`），**在 LAN 监听器（8428）上不可达**。每个 `/api/lan/*` 请求必须通过**准入三件套**：

1. 存在 `X-RepoHarbor-Control: 1` 请求头。
2. `Host` 为 loopback 字面量（`127.0.0.1`、`localhost` 或 `[::1]`），且 `Origin`（存在时）为 `http://127.0.0.1:<port>`、`http://localhost:<port>` 或 `http://[::1]:<port>`，端口匹配。
3. `Sec-Fetch-Site` 不为 `cross-site`。

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/lan/settings` | 读取 LAN 配置。 |
| `PUT` | `/api/lan/settings` | 写入 LAN 配置（绑定地址、端口、配对/会话/限速字段）。校验失败返回 `400 invalid_lan_config`。 |
| `GET` | `/api/lan/status` | 运行状态：`enabled`、`listening`、`bind_address`、`bind_all_interfaces`、`port`、`stopped_by`、`last_error`、`last_error_at`、`san`、`cert_fingerprint_sha256`、`sessions_count`、`pending_count`。 |
| `GET` | `/api/lan/interfaces` | 枚举本机非 loopback、非 link-local 的单播地址。每项含 `address`、`family`（`ipv4`/`ipv6`）和 `in_san`。 |
| `POST` | `/api/lan/enable` | 启动 LAN 监听器。物料缺失时自动生成证书。端口冲突返回 `409 port_in_use`，证书错误返回 `409 cert_expired`/`cert_san_mismatch`/`cert_invalid`，环境变量强制关闭返回 `409 forced_off_by_env`。 |
| `POST` | `/api/lan/disable` | 停止 LAN 监听器并作废全部会话。 |
| `GET` | `/api/lan/cert/fingerprint` | 服务器证书 SHA-256 指纹（供带外核对）。 |
| `GET` | `/api/lan/cert/ca` | 下载 CA 证书（PEM）。需要准入三件套。 |
| `POST` | `/api/lan/cert/resign` | 重新签发 CA 和服务器证书，作废全部会话。 |
| `POST` | `/api/lan/invites` | 生成邀请码（最多 1 个有效）。已存在返回 `409 invite_limit_reached`。 |
| `GET` | `/api/lan/invites` | 列出当前有效邀请。 |
| `DELETE` | `/api/lan/invites/:id` | 作废邀请。 |
| `GET` | `/api/lan/pending` | 列出待批准的配对请求。每项含 `id`、`device_name`、`peer_ip`、`requested_at`、`expires_at`、`invite_seq`、`state`（`pending`/`approved`/`rejected`）、`decided_at` 及可选 `client`（浏览器、操作系统、移动端、语言）。 |
| `POST` | `/api/lan/pending/:id/approve` | 批准待批准请求。不创建会话——设备需轮询领取会话。 |
| `POST` | `/api/lan/pending/:id/reject` | 拒绝待批准请求。 |
| `POST` | `/api/lan/pending/:id/rename` | 重命名待批准请求。请求体：`{"device_name":"<name>"}`。 |
| `GET` | `/api/lan/sessions` | 列出活跃会话。每项含 `id`、`device_name`、`authority`、`issued_at`、`expires_at`、`last_seen_at` 及可选 `client`、`peer_ip`、`hostname`、`user_name`。 |
| `DELETE` | `/api/lan/sessions/:id` | 撤销单个会话。 |
| `POST` | `/api/lan/sessions/:id/rename` | 重命名会话。请求体：`{"device_name":"<name>"}`。 |
| `POST` | `/api/lan/sessions/revoke-all` | 撤销全部会话。 |

LAN 上下文未安装或已封存（恢复出厂设置后）时，每个 `/api/lan/*` 端点返回 `503 {"error":"lan_unavailable"}`。

### `/api/fs/open` 在 LAN 上的行为

`/api/fs/open`（打开本机文件夹）对已认证的 LAN 会话可用。来源守卫接受携带 `LanAuthenticated` 扩展标记（由 LAN 管线在会话认证后注入）且 `Origin` 与 LAN authority 匹配的请求。loopback 上的行为不变。
