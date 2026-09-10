## Why

当前存储统计仅在 dock 级别通过实时文件系统遍历获取总占用，缺乏按同步项类型（source/release）、仓库维度的细分分析能力。列表端点（dock 列表、仓库列表、同步项列表）不支持按存储大小排序和区间筛选，用户无法快速定位存储占用大户。实时扫描对大列表性能不可接受，需要将存储大小持久化到 DB。

## What Changes

- 新增 `sync_items.storage_size` DB 字段，同步完成后自动扫描并持久化存储大小
- 新增多维度存储分析 API：按 dock、仓库、同步项类型（source/release）及其组合聚合存储占用
- 增强 dock 列表、仓库列表、同步项列表 API：支持 `sort_by=size` 排序和 `size_min`/`size_max` 区间筛选
- 增强存储统计仪表盘：展示 source/release 分类统计
- 前端列表组件增加大小列、排序控件和区间筛选输入

## Capabilities

### New Capabilities

- `storage-space-analysis`: 存储空间分析——按 dock、仓库、同步项类型（source/release）多维度聚合存储占用，列表端点支持按大小排序和区间筛选

### Modified Capabilities

- `sync-engine`: 同步完成后扫描同步项路径并更新 `storage_size` 字段
- `storage-stats-dashboard`: 存储统计增加 source/release 分类细分和多维度分析
- `web-ui`: dock 列表、仓库列表、同步项列表增加大小列、排序和区间筛选

## Impact

- **数据库**：`sync_items` 表新增 `storage_size` 字段（i64, 默认 0），需要 migration
- **后端代码**：sync-engine 同步后更新逻辑、新增分析 API、增强列表 API 排序/筛选参数
- **前端代码**：列表组件增加大小列和交互控件、存储仪表盘增加分类统计
- **API**：新增 `/api/stats/storage-analysis` 端点；增强 `/api/docks`、`/api/repositories`、`/api/sync-items` 查询参数
- **依赖**：无新增依赖
- **测试**：覆盖同步后大小更新、多维度分析查询、列表排序/筛选
