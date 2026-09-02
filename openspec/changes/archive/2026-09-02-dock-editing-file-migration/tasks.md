# Tasks: Dock 编辑与文件迁移 (C1)

## 1. 后端模型与 DB 迁移

- [x] 1.1 在 `models.rs` 中添加 `DockEditPreview`、`DockEditPreviewItem`、`DockSnapshot`、`MigrationError`、`MigrationSummary`、`DockUpdateResponse` 结构体
- [x] 1.2 在 `models.rs` 的 `SyncTask` 结构体中添加 `dock_snapshot: Option<String>` 字段
- [x] 1.3 在 `DockPatch` 结构体中添加 `move_files: Option<bool>`；移除 `apply_to` 字段（空操作）
- [x] 1.4 添加 `EditPreviewRequest` 结构体用于 POST body
- [x] 1.5 创建 DB 迁移 `006_dock_snapshot.sql` — `ALTER TABLE sync_tasks ADD COLUMN dock_snapshot TEXT`
- [x] 1.6 更新 `sqlite.rs` 中的 `SyncTaskRepository::create`，按 `dock_id` 查找 dock 并填充 `dock_snapshot` JSON
- [x] 1.7 更新 `SyncTaskRepository` 的 SELECT 查询以包含 `dock_snapshot` 列
- [x] 1.8 从 `sqlite.rs` 的 `DockRepository::update` 中移除 `apply_to`（已被忽略，现在正式从结构体移除）

## 2. 文件迁移工具

- [x] 2.1 在 `paths.rs` 或新 `fs_utils.rs` 中实现 `copy_dir_recursive(src, dst)` — 递归目录复制，用于跨文件系统后备
- [x] 2.2 实现 `count_files_and_size(path)` — 遍历目录树，计数文件和总大小，含 10,000 文件上限
- [x] 2.3 实现 `is_path_descendant(child, parent)` — 检查路径是否在另一路径内

## 3. Dock 迁移锁

- [x] 3.1 在 `AppState` 中添加 `dock_migration_locks: Arc<Mutex<HashSet<String>>>`
- [x] 3.2 实现 `acquire_migration_lock(dock_id)` / `release_migration_lock(dock_id)` 辅助函数
- [x] 3.3 更新同步引擎（`task_manager.rs`），在启动同步前检查 dock_migration_locks；如锁定则排队

## 4. 编辑预览端点

- [x] 4.1 在 `docks.rs` 中实现 `dock_edit_preview` 处理器 — `POST /api/docks/:id/edit-preview`
- [x] 4.2 使用 `resolve_dest_path` 为每个同步项计算 old_path 和 new_path
- [x] 4.3 使用 `spawn_blocking` 计算每个 old_path 下的文件数和总大小（含 10K 上限）
- [x] 4.4 检查 dock 下的运行中任务
- [x] 4.5 将有 `local_path_override` 的项标记为 `is_custom_path: true`
- [x] 4.6 在 `mod.rs` 中注册路由

## 5. 增强 update_dock 处理器

- [x] 5.1 预校验 UNIQUE(root_path) 约束（迁移前查询）
- [x] 5.2 预校验路径安全（new_path 不在 old_path 内，new_path 不已存在）
- [x] 5.3 获取 dock 迁移锁
- [x] 5.4 锁下重检运行中任务（如有则 409 Conflict）
- [x] 5.5 如 `move_files=true`：批量文件迁移（rename 优先，copy_dir_recursive 后备）
- [x] 5.6 迁移幂等：跳过 old_path == new_path 或 old_path 不存在的项
- [x] 5.7 按项收集迁移错误，失败后继续
- [x] 5.8 更新 DB 中的 dock
- [x] 5.9 如 `move_files=false` 且路径变更：重置受影响项的 `current_state` 为 "idle"
- [x] 5.10 释放 dock 迁移锁
- [x] 5.11 返回 `DockUpdateResponse` 含 dock + 迁移摘要
- [x] 5.12 仅安全属性变更时：跳过所有迁移逻辑（简单 DB 更新，返回 `DockUpdateResponse` 含 `migration_summary: None`）

## 6. 前端：编辑预览 Modal

- [x] 6.1 创建 `DockEditPreviewModal` 组件
- [x] 6.2 展示受影响项列表（名称、旧路径 → 新路径、文件计数、大小）
- [x] 6.3 迁移选项："移动文件" / "不移动（孤儿）"
- [x] 6.4 运行中任务警告展示
- [x] 6.5 local_path_override 项显示为"不受影响（自定义路径）"
- [x] 6.6 确认时调用 `PATCH /api/docks/:id` 带 `move_files`

## 7. 前端：增强 Dock 编辑表单

- [x] 7.1 当 root_path 或 naming_strategy 变更时，显示"预览变更"按钮
- [x] 7.2 点击时调用 edit-preview 端点（POST）
- [x] 7.3 展示预览 Modal 含结果
- [x] 7.4 确认时发送 PATCH 带 `move_files`
- [x] 7.5 展示迁移结果 toast（已移动文件、错误）
- [x] 7.6 从前端 `DockPatch` 接口移除 `apply_to`

## 8. 前端：API 与 Domain 类型

- [x] 8.1 在 `domain.ts` 中添加 `DockEditPreview`、`DockEditPreviewItem`、`DockUpdateResponse`、`MigrationSummary`、`MigrationError` 类型
- [x] 8.2 在 `api.ts` 中添加 `dockEditPreview` 函数（POST）
- [x] 8.3 更新 `api.ts` 中的 `updateDock` 以返回 `DockUpdateResponse`
- [x] 8.4 在 `DockPatch` 接口中添加 `move_files`；移除 `apply_to`
- [x] 8.5 添加编辑预览、迁移选项、迁移结果的 i18n key（en + zh）

## 9. 任务历史：dock_snapshot 展示

- [x] 9.1 在前端任务历史中解析 `dock_snapshot` JSON
- [x] 9.2 在任务详情中展示历史 dock root_path（如快照存在）
- [x] 9.3 无快照时显示"路径可能不同"提示（旧任务）

## 10. 单元测试

- [x] 10.1 测试无变更的编辑预览（空受影响项）
- [x] 10.2 测试 root_path 变更的编辑预览（项受影响、路径已计算）
- [x] 10.3 测试 naming_strategy 变更的编辑预览（所有项受影响 — 路径动态计算）
- [x] 10.4 测试 local_path_override 项的编辑预览（标记 is_custom_path）
- [x] 10.5 测试运行中任务阻止（409 Conflict）
- [x] 10.6 测试文件迁移：rename 成功
- [x] 10.7 测试文件迁移：跨文件系统后备（copy_dir_recursive + delete）
- [x] 10.8 测试迁移错误收集（一项失败，其余成功）
- [x] 10.9 测试 UNIQUE(root_path) 约束预校验（文件操作前 409）
- [x] 10.10 测试路径重叠校验（400 Bad Request）
- [x] 10.11 测试迁移幂等性（跳过已在新路径的项）
- [x] 10.12 测试 SyncTask 创建时 dock_snapshot 填充
- [x] 10.13 测试 move_files=false 且路径变更时 current_state 重置
- [x] 10.14 测试安全属性变更（无迁移、无锁、无运行中任务检查）
- [x] 10.15 测试并发同步被迁移锁阻止

## 11. 集成测试

- [x] 11.1 API：编辑预览返回正确的受影响项
- [x] 11.2 API：带 move_files=true 更新 dock 迁移文件
- [x] 11.3 API：带 move_files=false 更新 dock（无迁移，current_state 重置）
- [x] 11.4 API：运行中任务阻止编辑（409）
- [x] 11.5 API：安全属性变更无需预览
- [x] 11.6 API：UNIQUE(root_path) 冲突返回 409
- [x] 11.7 API：迁移幂等性（第二次 PATCH 跳过已迁移项）
- [x] 11.8 浏览器：编辑 dock root_path 含文件迁移
- [x] 11.9 浏览器：编辑 dock naming_strategy 含 move_files
- [x] 11.10 浏览器：预览中运行中任务警告
- [x] 11.11 浏览器：迁移结果 toast
- [x] 11.12 回归：安全属性现有 dock 编辑仍正常工作
