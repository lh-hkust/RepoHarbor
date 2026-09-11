# API 参考

所有端点前缀为 `/api`。响应为 JSON。错误返回 `{ "error": "...", "category": "..." }` 及对应的 HTTP 状态码。

## 渡口 (Docks)

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/docks` | 列出所有渡口 |
| `POST` | `/api/docks` | 创建渡口（body: `{ "name": "...", "root_path": "...", "naming_strategy": "{owner}/{repo}", "scheduler_enabled": true }`） |
| `GET` | `/api/docks/:id` | 获取渡口详情 |
| `PATCH` | `/api/docks/:id` | 更新渡口（name, root_path, naming_strategy, default_proxy, default_sync_frequency, scheduler_enabled, move_files）。修改 root_path 或 naming_strategy 时触发文件迁移预览确认流程。设置 `scheduler_enabled: false` 取消该渡口正在运行的同步任务。 |
| `POST` | `/api/docks/:id/edit-preview` | 预览渡口编辑变更（body: `{ "root_path": "...", "naming_strategy": "..." }`）。返回受影响项的旧/新路径、文件数、大小和截断标志。 |
| `DELETE` | `/api/docks/:id` | 删除渡口 |
| `POST` | `/api/docks/:id/repositories` | 添加仓库到渡口（body: `{ "repo_id": "...", "create_default_sync_items": true }`） |
| `DELETE` | `/api/docks/:id/repositories/:repo_id` | 从渡口移除仓库 |

## 仓库 (Repositories)

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/repositories` | 列出所有仓库（可选: `?dock_id=...`）。返回聚合字段：`sync_item_count`、`dock_names`、`aggregated_status`、`has_dirty_items` |
| `POST` | `/api/repositories` | 从 URL 创建仓库（body: `{ "url": "https://github.com/owner/repo" }`） |
| `GET` | `/api/repositories/:id` | 获取仓库详情 |
| `GET` | `/api/repositories/:id/delete-preview` | 预览仓库删除影响。返回将被级联删除的 sync_items、sync_tasks、dock_repository 关联记录及本地文件列表 |
| `DELETE` | `/api/repositories/:id` | 删除仓库。级联删除关联的 sync_items、sync_tasks、dock_repository 记录及仓库本身。可选 `?delete_files=true` 同时删除本地已同步的文件 |

## 同步项 (Sync Items)

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/sync-items` | 创建同步项（body: `{ "repo_id", "dock_id", "item_type", "branch", "source_path" }`） |
| `GET` | `/api/sync-items` | 列出同步项（query: `?dock_id=&repo_id=&status=`） |
| `GET` | `/api/sync-items/:id` | 获取同步项详情 |
| `PATCH` | `/api/sync-items/:id` | 更新同步项（mirror, proxy, exclude_patterns, branch, release_filter, local_path_override, sync_frequency, paused） |
| `DELETE` | `/api/sync-items/:id` | 删除同步项 |
| `POST` | `/api/sync-items/:id/move` | 移动同步项到其他渡口（body: `{ "target_dock_id", "move_files": bool }`） |

## 同步任务 (Sync Tasks)

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/sync-tasks` | 列出所有同步任务（可选: `?limit=20&offset=0` 分页） |
| `GET` | `/api/sync-tasks?item_id=...` | 列出某项的同步任务历史 |
| `GET` | `/api/sync-tasks?status=...&error_category=...&date_from=...&date_to=...&sort=...&page=...&per_page=...` | 筛选/分页任务列表 |
| `POST` | `/api/logs/cleanup` | 按保留策略删除旧任务 |
| `GET` | `/api/logs/stats` | 获取任务日志统计（总数、按状态、按故障分类） |

## 调度器 (Scheduler)

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/scheduler/status` | 获取调度器状态（是否启用、已调度项数、各渡口调度状态） |
| `POST` | `/api/scheduler/toggle` | 开启/关闭调度器（body: `{ "enabled": bool }`） |

## 同步操作（异步）

同步操作为异步。预览和执行返回 HTTP 202 及任务 ID。进度通过 SSE 推送。

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/sync/preview` | 启动预览任务（body: `{ "item_ids": ["..."] }`）。返回 202 及 `[{ task_id, sync_item_id }]`。 |
| `POST` | `/api/sync/execute` | 从预览结果启动执行任务（body: `{ "preview_id": "..." }`，可选 query: `?checksum_action=overwrite\|keep_existing\|skip_mismatched`）。返回 202 及 `{ task_id, status }`。 |
| `POST` | `/api/releases/sync` | 启动 Release 同步任务（body: `{ "item_id": "...", "checksum_action": "overwrite\|keep_existing\|skip_mismatched" }`）。返回 202 及 `{ task_id, status }`。 |
| `POST` | `/api/tasks/:id/cancel` | 取消运行中的任务。返回 200 及 `{ status: "cancel_requested" }`。任务不存在或已完成则返回 404。 |
| `GET` | `/api/tasks/:id/events` | SSE 事件流（`text/event-stream`）。推送 `phase_change` 和 `task_completed` 事件，30 秒心跳。任务不存在则返回 404。 |

### 任务事件类型 (SSE)

- `phase_change`：`{ task_id, phase, current, total }` — 进度更新（如 `phase: "clone"`, `current: 0`, `total: 1`）
- `task_completed`：`{ task_id, status, duration_secs, checksum_mismatches, ... }` — 最终结果（status: `success`/`failed`/`cancelled`）。`checksum_mismatches` 无不匹配时为 `null`，有不匹配时为 `{ path, old_checksum, new_checksum }` 数组。

### 并发控制

最多 4 个并发任务。超出任务排队等待，状态为 `current_state: "queued"`。

### 409 冲突

- 对正在同步的项再次发起同步返回 409 及 `{ "error": "正在同步中", "category": "conflict" }`。
- 渡口迁移进行中发起同步返回 409 及 `{ "error": "Dock migration in progress", "category": "conflict" }`。

## GitHub Releases

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/releases/list?owner=...&repo=...` | 列出 GitHub 仓库的最近 Release |
| `POST` | `/api/releases/preview` | 预览 Release 同步变更（body: `{ "item_id": "..." }`）。返回 202 及 `{ task_id, status }`。SSE `task_completed` 事件包含 `preview` 字段，含文件级 diff（待下载、待删除、未变更）。 |
| `POST` | `/api/releases/sync` | 执行 Release 同步（body: `{ "item_id": "...", "preview_id": "...", "checksum_action": "overwrite\|keep_existing\|skip_mismatched" }`）。提供 `preview_id` 时使用缓存的预览数据；否则直接同步。返回 202 及 `{ task_id, status }`。 |
| `POST` | `/api/releases/classify` | 按平台/架构分类资产（body: `{ "owner": "...", "repo": "...", "proxy": "..." }`）。返回 `{ "assets": [{ "name": "...", "os": "windows\|null", "arch": "x64\|null" }], "summary": { "platforms": [...], "architectures": [...] } }`。 |

## 配置 (Configuration)

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/config` | 获取完整配置（渡口、仓库、项、设置） |
| `POST` | `/api/config/import` | 导入配置 JSON（body: `{ "json": "..." }`） |
| `GET` | `/api/config/export` | 导出配置 JSON（排除 `llm_api_key`） |

## 设置 (Settings)

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/settings` | 获取所有设置 |
| `PUT` | `/api/settings` | 更新设置 |

## 文件系统 (Filesystem)

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/fs/browse?path=...` | 浏览目录内容 |
| `POST` | `/api/fs/validate?path=...` | 验证路径（exists, is_dir, is_readable） |
| `POST` | `/api/fs/mkdir` | 创建目录（body: `{ "path": "..." }`） |
| `GET` | `/api/fs/canonical?path=...` | 获取规范路径 |

## 旧版 API（向后兼容）

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/roots` | 列出根目录（旧版） |
| `POST` | `/api/roots` | 创建根目录（旧版） |
| `DELETE` | `/api/roots/:id` | 删除根目录（旧版） |
| `POST` | `/api/groups` | 创建文件夹组（旧版） |
| `DELETE` | `/api/groups` | 删除文件夹组（旧版） |
| `GET` | `/api/items/:id/destinations` | 列出目标（旧版） |
| `POST` | `/api/items/:id/destinations` | 添加目标（旧版） |
| `PATCH` | `/api/items/:id/destinations/:destId` | 更新目标（旧版） |
| `DELETE` | `/api/items/:id/destinations/:destId` | 删除目标（旧版） |
