# 编辑 Dock 与文件迁移

当 dock 的 `root_path` 或 `naming_strategy` 需要变更时，RepoHarbor 提供预览-确认流程以确保安全的文件迁移。

## 预览编辑影响

调用编辑预览端点查看变更影响：

```
POST /api/docks/:id/edit-preview
Body: { "root_path": "...", "naming_strategy": "..." }
```

返回受影响同步项的列表，每项包含旧路径、新路径、文件数和大小。当超过 10,000 个文件时，返回 `truncated: true` 标志。

## 执行编辑

确认预览结果后，执行实际编辑：

```
PATCH /api/docks/:id
Body: { "root_path": "...", "naming_strategy": "...", "move_files": true }
```

- `move_files: true` — 将现有文件迁移到新路径
- `move_files: false` — 不移动文件；旧路径上的文件将变为孤立文件

## 安全机制

| 机制 | 说明 |
|------|------|
| 路径重叠检测 | 防止不安全的迁移（当新路径与现有 dock 冲突时拒绝） |
| 迁移锁 | 防止编辑期间启动同步任务，返回 409 冲突 |
| `dock_snapshot` | 同步任务记录编辑时的 dock 快照，确保历史可追溯 |
| `spawn_blocking` | 文件迁移在阻塞线程池上运行，不阻塞异步运行时 |

## 通过 UI 编辑

在 **设置 > Docks** 标签页中，编辑 dock 的 `root_path` 或 `naming_strategy`。UI 会自动触发预览流程，显示受影响项并等待确认。

## 注意事项

- 编辑 `root_path` 时，确保目标路径可写且有足够的磁盘空间
- 编辑 `naming_strategy` 会更改所有同步项的子文件夹结构
- 迁移大型仓库（>10K 文件）时，预览结果会被截断，但迁移仍会处理所有文件
- 设置 `scheduler_enabled: false` 会取消该 dock 下所有正在运行的同步任务
