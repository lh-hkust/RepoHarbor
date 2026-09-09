## Context

当前存储统计通过实时文件系统遍历（`count_files_and_size_unbounded()`）获取 dock 级别总占用，无 per-item 或 per-repo 细分。列表端点（dock/repo/sync-item）不支持排序或筛选。`sync_items` 表无 `storage_size` 字段。详见 proposal.md。

## Goals / Non-Goals

**Goals:**
- 将存储大小持久化到 DB，支持快速列表查询
- 提供多维度存储分析 API（dock/repo/type 组合）
- 增强 dock/repo/sync-item 列表支持按大小排序和区间筛选
- 前端列表展示大小列、排序控件和筛选输入

**Non-Goals:**
- 磁盘空间保护（`disk-space-protection` change 的范围）
- 文件系统级磁盘使用率查询（总量/已用/剩余）
- 存储大小实时刷新（接受同步后更新的延迟）
- 列表分页（本次不引入）

## Decisions

### Decision 1: 存储大小持久化到 sync_items.storage_size

**选择**: 在 `sync_items` 表新增 `storage_size` (i64, 默认 0) 字段，同步完成后扫描目标路径写入。

**理由**: 列表查询需要快速返回每项大小，实时扫描对大列表不可接受。同步后更新可保证数据最终一致。

**备选**: 独立 storage_cache 表 + TTL 过期。复杂度高，且同步后更新已足够新鲜。

### Decision 2: 列表排序/筛选通过 SQL 聚合实现

**选择**: dock 列表通过 `SELECT dock_id, SUM(storage_size) FROM sync_items GROUP BY dock_id` 聚合；repo 列表类似。排序和筛选在 SQL 层完成。

**理由**: 利用 DB 聚合避免应用层计算，性能最优。

**备选**: 应用层聚合。对少量 dock 可接受，但 SQL 层更高效且可扩展。

### Decision 3: 存储分析 API 独立端点

**选择**: 新增 `GET /api/stats/storage-analysis` 端点，支持 `group_by` 参数（dock/repository/dock_repository），返回多维度聚合结果。

**理由**: 与现有 `GET /api/stats/storage` 职责分离——后者保留实时文件系统遍历统计（文件数、cache 大小），前者从 DB 聚合 storage_size。

**备选**: 扩展现有 `/api/stats/storage`。混合实时扫描和 DB 聚合会混淆数据来源语义。

### Decision 4: 前端排序/筛选为客户端实现

**选择**: dock 列表和 repo 列表的排序和筛选通过 API 查询参数传递给后端，由后端 SQL 处理。前端仅提供 UI 控件（列头点击排序、输入框筛选）。

**理由**: dock 和 repo 数量可能较大，客户端排序不可靠。sync-item 列表同样由后端处理。

## Risks / Trade-offs

- [storage_size 可能短暂过时] → 同步后立即更新，可接受。用户可在存储仪表盘手动触发刷新（通过现有 `/api/stats/storage` 实时扫描）。
- [首次部署时 storage_size 全为 0] → 提供 migration 后的一次性扫描脚本或在下一次同步时自然更新。
- [删除文件后 storage_size 未更新] → 同步失败但有部分写入时仍更新 storage_size（spec 已覆盖）。手动删除文件不触发更新，可接受。
