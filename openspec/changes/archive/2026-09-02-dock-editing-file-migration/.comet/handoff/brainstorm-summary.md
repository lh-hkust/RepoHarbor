# Brainstorm Summary

- Change: dock-editing-file-migration
- Date: 2026-09-01

## 确认的技术方案

As-built Design Doc + Spec Patch + 测试策略。完整记录已实现的架构、10 个设计决策（D1-D10）的实现细节、与 OpenSpec 的偏差、技术风险、边界条件，以及单元+集成测试策略。

## 关键取舍与风险

1. **同步拒绝 vs 排队**：实现选择拒绝（返回 `DockMigrationInProgress` 错误），比排队更安全，避免迁移期间产生新文件冲突。需回写 Spec Patch 更新 REQ-5。
2. **`truncated` 字段**：实现新增了 `truncated: bool` 字段（10K 文件上限触发），需回写 Spec Patch 更新 REQ-1。
3. **符号链接处理**：`copy_dir_recursive` 跳过符号链接目录、复制符号链接文件，为安全改进，不需 Spec Patch。
4. **DB 更新失败后迁移**：文件已在新路径但 DB 为旧配置时，用户可重试幂等 PATCH。

## 测试策略

- **单元测试**：`resolve_dest_path` 各种模板组合、`copy_dir_recursive` 含符号链接、`count_files_and_size` 含 10K 上限、`is_path_descendant`、迁移幂等性
- **集成测试**：`dock_edit_preview_test`（预览端点结构、运行中任务检测、custom_path 标记）、`dock_migration_test`（完整迁移流程、拒绝行为、幂等重试、current_state 重置、dock_snapshot 填充）

## Spec Patch

1. **REQ-5**：将"Syncs started while lock is held are queued (not rejected)"改为"Syncs started while lock is held are rejected with `DockMigrationInProgress` error; user can retry after migration completes"
2. **REQ-1**：在 `DockEditPreviewItem` 返回字段列表中添加 `truncated: bool`