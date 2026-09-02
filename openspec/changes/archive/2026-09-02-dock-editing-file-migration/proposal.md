# Proposal: Dock 编辑与文件迁移 (C1)

## Why

当前编辑 dock 的 `root_path` 或 `naming_strategy` 时只执行静默 SQL UPDATE，没有文件迁移引导。这造成两个安全问题：

1. **root_path 变更**：所有同步项的目标路径都变了，但本地文件仍留在旧路径——产生孤儿文件并破坏后续同步（会重新下载到新路径）。
2. **naming_strategy 变更**：影响新同步项的路径计算，但用户未被通知现有项不受影响。

此外，历史同步任务只存储 `dock_id`（引用），而非同步时 dock 配置的快照。如果 dock 的 root_path 或 naming_strategy 变更，历史任务将无法追溯原始目标路径。

## What Changes

1. **编辑预览端点**：`GET /api/docks/:id/edit-preview` — 计算所有同步项的旧/新目标路径，报告哪些项需要文件迁移、总文件数和大小。
2. **root_path 变更时文件迁移**：当 root_path 变更时，提供用户选择："移动文件"（批量重命名/复制）或"不移动"（仅新路径用于未来同步，旧文件成为孤儿）。
3. **naming_strategy apply_to**：使用现有 `apply_to` 字段（`new_only` | `all`）。`new_only`（默认）仅影响未来同步项。`all` 重新计算现有项路径并提供文件迁移。
4. **运行中任务检查**：当 dock 下任一同步项有运行中任务时，阻止 root_path 和 naming_strategy(apply_to=all) 编辑。
5. **SyncTask 上的 dock_snapshot**：在 `sync_tasks` 表中添加 `dock_snapshot` JSON 列，存储任务创建时的 `{ root_path, naming_strategy }` 用于历史追溯。
6. **前端编辑 Modal**：编辑有路径/策略变更的 dock 时，显示预览 Modal，展示受影响项、文件计数和迁移选项。

## Capabilities

- Dock 编辑预览与文件级影响分析
- root_path 变更的批量文件迁移
- naming_strategy apply_to（new_only vs all）
- 运行中任务保护
- 历史任务 dock 快照

## Impact

- **后端**：新增 edit-preview 端点、增强 update_dock 处理器含迁移逻辑、DB 迁移添加 dock_snapshot 列
- **前端**：新增编辑预览 Modal、增强 dock 编辑表单含 apply_to 选择器
- **测试**：路径计算单元测试、编辑预览和迁移 API 测试、编辑流程浏览器测试
