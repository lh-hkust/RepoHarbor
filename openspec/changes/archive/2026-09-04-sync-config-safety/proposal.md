## Why

当前 `PATCH /api/sync-items/:id` 直接修改同步项配置，无任何预览或影响提示。`ItemPatch` 中 `branch`、`local_path_override`、`mirror`、`exclude_patterns`、`release_filter` 五个字段的变更都会导致本地文件与配置脱节，制造"孤儿文件"：

- **`branch` 变更**：切换分支后，旧分支的文件残留在磁盘上，新分支覆盖写入。
- **`local_path_override` 变更**：目标路径改变，旧路径下的文件成为孤儿。
- **`mirror` 切换**：从 mirror 模式切换到普通模式（或反向），文件结构不同，旧文件残留。
- **`exclude_patterns` 收窄**：之前排除的文件现在会被同步，但已有文件不会被自动清理。
- **`release_filter` 变更**：收窄 filter 后旧 release 资产残留。

渡口（Dock）编辑已有安全预览机制（`edit-preview` + `DockEditPreviewModal`），但同步项配置变更完全没有类似保护。

## What Changes

- 新增配置变更预览能力：在用户提交配置变更前，预览该变更对磁盘文件的影响（孤儿文件、覆盖文件等），不执行实际同步
- 前端编辑流程变更为"预览→确认→提交"，用户在提交前可查看变更影响
- 新增配置变更脏标记机制：配置变更后标记同步项需要清理，下次同步时自动处理孤儿文件并在同步报告中告知清理结果
- `release_filter` 收窄场景复用已有的 release 清理能力，不额外提供 preview

## Capabilities

### New Capabilities

- `sync-config-preview`: 同步项配置变更前的轻量预览——报告配置变更对文件的影响（孤儿文件、覆盖文件等）
- `dirty-flag-cleanup`: 配置变更后的脏标记与自动清理——变更时标记 dirty，下次同步自动清理孤儿文件并报告

### Modified Capabilities

- `sync-item-management`: 配置变更流程增加预览确认步骤

## Impact

- **代码**：涉及服务端路由层、数据模型层、仓库层、路径计算模块、同步引擎、前端编辑组件
- **数据库**：`sync_items` 表需新增字段支持脏标记
- **API**：新增配置预览端点，现有 PATCH 端点行为不变
- **测试**：预览端点、脏标记生命周期、孤儿文件清理