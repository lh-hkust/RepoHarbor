# 编辑渡口与文件迁移

当渡口的 `root_path` 或 `naming_strategy` 需要变更时，RepoHarbor 提供预览-确认流程，确保文件安全迁移。

## 预览编辑效果

调用编辑预览接口查看变更影响：

```
POST /api/docks/:id/edit-preview
Body: { "root_path": "...", "naming_strategy": "..." }
```

返回受影响的同步项列表，包含每项的旧路径、新路径、文件数和大小。超过 10,000 文件时返回 `truncated: true` 标志。

## 执行编辑

确认预览结果后，执行实际编辑：

```
PATCH /api/docks/:id
Body: { "root_path": "...", "naming_strategy": "...", "move_files": true }
```

- `move_files: true` — 将现有文件迁移到新路径
- `move_files: false` — 不移动文件，旧路径文件成为孤立文件

## 安全机制

| 机制 | 说明 |
|------|------|
| 路径重叠检测 | 防止不安全的迁移（新路径与现有渡口冲突时拒绝） |
| 迁移锁 | 编辑期间阻止同步任务启动，返回 409 冲突 |
| `dock_snapshot` | 同步任务记录编辑时的渡口快照，保证历史可追溯 |
| `spawn_blocking` | 文件迁移在阻塞线程池执行，不阻塞异步运行时 |

## 通过 UI 编辑

在 **设置 > 渡口** 标签页中编辑渡口的 `root_path` 或 `naming_strategy`。UI 会自动触发预览流程，展示受影响项后等待确认。

## 注意事项

- 编辑 `root_path` 时，确保目标路径可写且有足够磁盘空间
- 编辑 `naming_strategy` 会改变所有同步项的子文件夹结构
- 迁移大仓库（>10K 文件）时，预览结果会被截断，但迁移仍会处理全部文件
- 设置 `scheduler_enabled: false` 会取消该渡口下所有运行中的同步任务
