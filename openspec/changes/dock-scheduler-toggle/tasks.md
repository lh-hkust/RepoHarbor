## 1. 数据库迁移

- [ ] 1.1 创建迁移脚本 `crates/core/migrations/007_add_dock_scheduler_enabled.sql`，DDL: `ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER DEFAULT 1`
- [ ] 1.2 在 `crates/core/src/migrate.rs` 的 `DATA_MIGRATIONS` 数组中注册 007 迁移，使用 `ensure_column_exists()` 检查
- [ ] 1.3 验证迁移在全新数据库和现有数据库上均能正确执行

## 2. 后端模型层

- [ ] 2.1 在 `crates/core/src/models.rs` 的 `Dock` 结构体中添加 `pub scheduler_enabled: bool` 字段
- [ ] 2.2 在 `crates/core/src/models.rs` 的 `DockPatch` 结构体中添加 `pub scheduler_enabled: Option<bool>` 字段
- [ ] 2.3 更新 `crates/core/src/models.rs` 中 `Dock` 的 `Default` 实现，设置 `scheduler_enabled: true`

## 3. SQLite 数据层

- [ ] 3.1 修改 `crates/core/src/db/sqlite.rs` 的 `list_with_frequency()` SQL，改为 LEFT JOIN docks 表，过滤 `scheduler_enabled = 1 OR d.id IS NULL`
- [ ] 3.2 更新 `row_to_dock()` 映射器，从行数据中读取 `scheduler_enabled` 字段
- [ ] 3.3 更新 `DockRepository::create()` 的 INSERT 语句，添加 `scheduler_enabled` 列
- [ ] 3.4 更新 `DockRepository::update()` 的 UPDATE 语句，添加 `scheduler_enabled` 字段的 unwrap_or 更新逻辑

## 4. 任务管理层

- [ ] 4.1 在 `crates/core/src/task_manager.rs` 的 `TaskManager` trait 中新增 `get_running_task_id_for_item(&self, item_id: &str) -> Option<String>` 方法
- [ ] 4.2 实现 `get_running_task_id_for_item()`：遍历 `running` HashMap，查找匹配 `item_id` 的运行任务，返回其 `task_id`

## 5. API 路由层

- [ ] 5.1 在 `crates/server/src/routes/docks.rs` 的 `update_dock` 处理器中，为 DockPatch 构造添加 `scheduler_enabled: None`
- [ ] 5.2 在 `update_dock` 的 `!dangerous_changed` 分支中，当 `scheduler_enabled` 从 true 变为 false 时，查询该渡口下所有同步项并取消运行中任务
- [ ] 5.3 在 `crates/server/src/routes/scheduler.rs` 的 `SchedulerStatus` 结构体中添加 `docks: Vec<DockSchedulerState>` 字段
- [ ] 5.4 更新 `get_status` 处理器，调用 `DockRepository::list()` 获取各渡口的调度开关状态

## 6. 前端类型与 API

- [ ] 6.1 在 `frontend/src/domain.ts` 的 `Dock` 接口中添加 `scheduler_enabled: boolean` 字段
- [ ] 6.2 在 `frontend/src/domain.ts` 的 `DockPatch` 接口中添加 `scheduler_enabled?: boolean` 字段
- [ ] 6.3 在 `frontend/src/domain.ts` 的 `SchedulerStatus` 接口中添加 `docks: DockSchedulerState[]` 字段及相关类型定义
- [ ] 6.4 确认 `frontend/src/api.ts` 的 `updateDock` 方法已支持传递 `scheduler_enabled` 字段（现有 PATCH 实现）

## 7. 前端 UI 组件

- [ ] 7.1 在 `frontend/src/components/SettingsView.tsx` 的渡口行渲染中添加 toggle 开关组件
- [ ] 7.2 实现 toggle 切换事件：调用 `updateDock({ scheduler_enabled: newValue })`，成功后更新本地状态
- [ ] 7.3 添加加载状态和错误处理（API 失败时回滚 toggle 状态）
- [ ] 7.4 在 `frontend/src/i18n.ts` 中添加调度开关相关的国际化键（en 和 zh-CN）

## 8. 编译验证

- [ ] 8.1 运行 `cargo build` 确保后端编译通过
- [ ] 8.2 运行 `cargo clippy` 确保无 lint 警告
- [ ] 8.3 运行 `npm run build` 确保前端编译通过
- [ ] 8.4 运行 `cargo test` 确保现有测试不受影响

## 9. 集成测试

- [ ] 9.1 测试：创建渡口，默认 `scheduler_enabled` 为 true
- [ ] 9.2 测试：PATCH 切换 `scheduler_enabled` 为 false，验证数据库更新
- [ ] 9.3 测试：调度关闭的渡口下同步项不被调度 tick 提交
- [ ] 9.4 测试：关闭调度时正在运行的同步任务被取消
- [ ] 9.5 测试：`GET /api/scheduler/status` 返回各渡口调度状态
- [ ] 9.6 测试：前端 toggle 切换正确调用 API 并更新 UI
