## Why

存储仪表盘经过第一轮重构后，实际使用中暴露出三类系统性问题：(1) 页面布局稀疏、组件错位、Tab 信息密度不均，导致视觉体验差且信息价值低；(2) 平台维度图表仅展示总占用大小，缺少源码/制品分维度对比；(3) API 响应时间仍超过 3 秒（用户要求 <1 秒），根因是每次请求都实时遍历文件系统，未利用同步任务已计算的数据。

## What Changes

- **BREAKING** 合并 4 个 Tab（概览/趋势/平台/排行）为 2 个 Tab（总览/趋势），解决信息稀疏和 Tab 切换碎片化问题
- 重构渡口卡片布局：从 2 栏正方形卡片改为自适应单栏列表式卡片，消除奇数渡口留白
- 修复组件错位：甜甜圈图 `position: absolute` 浮动（`.ss-donut-wrapper` 已有 `position: relative`，需确保新增图表容器同样设置）、分布图 `ResponsiveContainer` 固定 `width={160}` 无法自适应等根因，引入统一的图表容器宽度 hook
- 修复下钻页面无数据 + Tab 切换不重置路由状态的问题
- 平台维度图表从单维饼图改为多维堆叠柱状图（源码大小/制品大小分色显示）
- **BREAKING** 将 dock 路径大小和同步项大小的计算从请求时实时遍历改为同步任务完成时预计算并写入 DB，API 直接读取 DB 聚合结果。新建 dock 或修改 dock 路径时也触发异步预计算
- 复用已存在的 `storage_snapshots` DB 表（`m20250909` 迁移已创建）和已存在的 `GET /api/stats/storage-trend` 端点，从 DB 读取趋势数据；提供独立脚本 `scripts/generate-mock-trend` 为每个 dock 和全局各生成 30 天模拟快照数据插入 DB，不在业务代码中引入 fake 逻辑
- API 响应时间目标：首次请求 <1 秒（DB 聚合），缓存命中 <50ms

## Capabilities

### New Capabilities

- `storage-mock-trend`: 存储趋势数据能力——通过 `storage_snapshots` DB 表 + 独立脚本生成模拟数据，趋势 API 从 DB 读取，业务代码无 fake 逻辑

### Modified Capabilities

- `storage-stats-dashboard`: 重构前端布局（Tab 合并 4→2、渡口卡片自适应、图表容器统一宽度 hook、下钻路由状态修复），平台图表改为多维堆叠柱状图，API 从实时遍历改为 DB 预计算读取
- `web-ui`: 存储统计页面布局重构，图表色板和多维可视化增强

## Impact

- **API**：`GET /api/stats/storage` 和 `GET /api/stats/storage-overview` 从实时文件遍历改为 DB 读取 + `data_source` 字段；`GET /api/stats/storage-trend` 已存在，从 `storage_snapshots` 表读取趋势数据
- **数据库**：`docks` 表新增 `path_size` 和 `path_files_count` 字段；`storage_snapshots` 表已存在（`m20250909` 迁移）；`sync_items.storage_size` 字段已存在，按 `item_type` 聚合获取 source_size/release_size
- **后端**：`DockRepository` trait 新增 `update_path_size` 方法；stats.rs 改为 DB 聚合查询 + 同步阻塞回退；同步任务完成时复用 `task_manager.rs:1075` 已有 `count_files_and_size_unbounded` 调用结果；dock 创建/修改时触发异步预计算；趋势 API 从 DB 读取
- **脚本**：新增 `scripts/generate-mock-trend` 独立脚本（单独 `[[bin]]` target + `rand` 依赖），不编译进业务二进制
- **前端**：StorageStatsView 从 4 Tab 合并为 2 Tab；渡口卡片布局重构 + 后移 + 路径显示；分布图改用堆叠柱状图；修复图表容器宽度问题（移除 `width={160}` 硬编码）；"按仓库"趋势选项因 schema 限制置灰
- **回滚策略**：DB schema 变更通过 migration 实现；API 响应结构保持兼容
