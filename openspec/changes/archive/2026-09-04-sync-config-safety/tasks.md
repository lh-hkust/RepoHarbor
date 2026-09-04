## 1. 数据模型与数据库迁移

- [x] 1.1 在 `SyncItem` 模型中新增 `dirty` 布尔字段，验证模型编译通过
- [x] 1.2 新增数据库迁移：`sync_items` 表增加 `dirty BOOLEAN NOT NULL DEFAULT 0` 列，验证迁移执行成功
- [x] 1.3 在 `SyncItemRepository` trait 中新增 `mark_dirty` 和 `clear_dirty` 方法，验证编译通过

## 2. 配置变更预览端点

- [x] 2.1 新增 `ConfigPreviewResult` 响应结构（孤儿文件列表、覆盖文件数、路径映射、总大小），验证编译通过
- [x] 2.2 实现 `POST /api/sync-items/:id/config-preview` handler：接收 `ItemPatch`，对比旧配置与新配置的路径差异，扫描磁盘文件，返回预览结果，验证单元测试通过
- [x] 2.3 注册路由并验证端点可通过 HTTP 请求访问

## 3. 危险字段变更自动标记 dirty

- [x] 3.1 修改 `PATCH /api/sync-items/:id` handler：检测 `ItemPatch` 中是否包含危险字段（branch/local_path_override/mirror/exclude_patterns/release_filter），若包含则在更新后调用 `mark_dirty`，验证单元测试通过
- [x] 3.2 验证仅修改非危险字段时不标记 dirty

## 4. 同步引擎 dirty 清理

- [x] 4.1 在同步执行流程中，Phase 1 前增加 dirty 清理步骤：计算旧配置路径下的孤儿文件，删除并记录清理结果，验证单元测试通过
- [x] 4.2 清理完成后调用 `clear_dirty`，验证 dirty 标记被正确清除
- [x] 4.3 清理失败时保持 dirty 标记并记录错误日志，验证不阻塞同步继续执行

## 5. 前端适配

- [x] 5.1 同步项编辑弹窗增加"预览变更"按钮，调用 config-preview 端点并展示预览结果，验证 UI 交互正常
- [x] 5.2 同步项列表增加 dirty 状态标识（"待清理"标签），验证标识在 dirty 时显示、同步完成后消失

## 6. 集成验证

- [x] 6.1 端到端测试：修改 branch → 预览显示孤儿 → 确认提交 → 标记 dirty → 同步执行 → 清理孤儿 → dirty 清除，验证完整流程
- [x] 6.2 运行完整测试套件，确认无回归
