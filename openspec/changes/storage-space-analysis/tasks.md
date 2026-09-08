## 1. 数据库 Migration

- [x] 1.1 新增 `m20250908_storage_size` migration：为 `sync_items` 表添加 `storage_size` 列（i64, 默认 0），验证 `cargo test` 通过
- [x] 1.2 更新 `SyncItem` entity 添加 `storage_size` 字段，验证编译通过

## 2. 后端：同步后更新存储大小

- [x] 2.1 在 sync-engine 的同步完成逻辑中添加 storage_size 更新：同步完成后调用 `count_files_and_size_unbounded` 扫描目标路径并写入 DB，验证单元测试覆盖成功同步和失败同步两种场景
- [x] 2.2 在 `InMemoryTaskManager` 和相关 task 执行流程中集成 storage_size 更新调用，验证编译通过

## 3. 后端：存储分析 API

- [x] 3.1 新增 `GET /api/stats/storage-analysis` 端点，支持 `group_by`（dock/repository/dock_repository）和 `dock_id` 参数，从 DB 聚合 `storage_size` 按 `item_type` 分 source/release，验证 API 测试通过
- [x] 3.2 更新 `frontend/src/api.ts` 和 `frontend/src/domain.ts` 添加 storage-analysis API 调用和类型定义，验证前端编译通过

## 4. 后端：列表端点增强

- [x] 4.1 增强 `GET /api/docks` 支持 `sort_by=size`、`sort_order`、`size_min`、`size_max` 参数，通过 SQL 聚合 `sync_items.storage_size` 计算 dock 总大小，验证 API 测试覆盖排序和筛选
- [x] 4.2 增强 `GET /api/repositories` 支持 `sort_by=size`、`sort_order`、`size_min`、`size_max` 参数，验证 API 测试通过
- [x] 4.3 增强 `GET /api/sync-items` 支持 `sort_by=size`、`sort_order`、`size_min`、`size_max` 参数，直接使用 `storage_size` 字段排序和筛选，验证 API 测试通过
- [x] 4.4 更新列表端点响应 DTO 添加 `total_size`（dock/repo）或 `storage_size`（sync-item）字段，验证响应包含大小数据

## 5. 后端：存储统计增强

- [x] 5.1 增强 `GET /api/stats/storage` 响应添加 `source_size`、`release_size`、`source_count`、`release_count` 字段，从 DB 按 `item_type` 聚合 `storage_size`，验证 API 测试通过
- [x] 5.2 增强 `GET /api/stats/storage?dock_id=<id>` 响应添加同样的 source/release 分类字段，验证 API 测试通过

## 6. 前端：列表组件增强

- [x] 6.1 在 Dock 列表组件中添加 `total_size` 列（人类可读格式）、大小列头排序控件和大小区间筛选输入框，验证 UI 渲染正确
- [x] 6.2 在仓库列表组件中添加 `total_size` 列、大小列头排序控件和大小区间筛选输入框，验证 UI 渲染正确
- [x] 6.3 在同步项列表组件中添加 `storage_size` 列、大小列头排序控件和大小区间筛选输入框，验证 UI 渲染正确
- [x] 6.4 更新 `frontend/src/api.ts` 中 `listDocks`、`listRepositories`、`listSyncItems` 函数支持 sort_by/sort_order/size_min/size_max 参数，验证前端编译通过

## 7. 前端：存储仪表盘增强

- [x] 7.1 在 `StorageStatsView` 全局汇总区域添加 source_size 和 release_size 分类展示，验证 UI 渲染正确
- [x] 7.2 在 dock 统计卡片展开内容中添加 source/release 分类细分展示，验证 UI 渲染正确

## 8. 集成测试

- [x] 8.1 编写集成测试：同步完成后验证 `sync_items.storage_size` 被正确更新，验证 `cargo test` 通过
- [x] 8.2 编写集成测试：`GET /api/stats/storage-analysis` 各 group_by 模式返回正确的聚合数据，验证测试通过
- [x] 8.3 编写集成测试：dock/repo/sync-item 列表端点 sort_by=size 和 size_min/size_max 参数生效，验证测试通过
- [x] 8.4 运行全量测试套件 `cargo test` 和 `npm run build`，验证全部通过无编译错误
