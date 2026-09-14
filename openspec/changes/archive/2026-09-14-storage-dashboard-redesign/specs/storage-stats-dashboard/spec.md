## MODIFIED Requirements

### Requirement: 全局存储统计 API

系统 SHALL 提供 `GET /api/stats/storage` 端点，返回全局存储统计汇总。响应 SHALL 明确区分两种大小：`dock_path_size`（所有 dock root_path 文件系统遍历总和）和 `sync_items_size`（所有同步项 DB 聚合的 storage_size 之和）。响应 SHALL 包含：总 dock 数、总仓库数、总同步项数、dock_path_size 下的总文件数和总大小、sync_items_size 下的 source_size、release_size、source_count、release_count、git cache 目录大小。

#### Scenario: 获取全局统计

- **WHEN** 客户端请求 `GET /api/stats/storage`
- **THEN** 系统返回 JSON 包含 `total_docks`（u64）、`total_repos`（u64）、`total_sync_items`（u64）、`dock_path_size`（对象，包含 `total_files`: u64 和 `total_size`: u64）、`sync_items_size`（对象，包含 `total`: i64、`source_size`: i64、`release_size`: i64、`source_count`: i64、`release_count`: i64）、`cache_size`（u64，字节，Git Cache 目录大小）、`scanned_at`（ISO 8601 时间戳）

#### Scenario: 无任何数据时

- **WHEN** 数据库中无 dock 和同步项
- **THEN** 系统返回所有数值为 0 的统计

### Requirement: 单 dock 存储统计 API

系统 SHALL 提供 `GET /api/stats/storage?dock_id=<id>` 端点，返回指定 dock 的存储统计。响应 SHALL 明确区分 `dock_path_size`（文件系统遍历）和 `sync_items_size`（DB 聚合）。

#### Scenario: 获取单 dock 统计

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<id>` 且 dock 存在
- **THEN** 系统返回该 dock 的 `dock_name`（String）、`dock_path_size`（对象，包含 `files_count`: u64 和 `total_size`: u64）、`sync_items_size`（对象，包含 `total`: i64、`source_size`: i64、`release_size`: i64、`source_count`: i64、`release_count`: i64）、`sync_items_count`（i64）、`last_synced_at`（Option<String>）

#### Scenario: dock 不存在

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<nonexistent>`
- **THEN** 系统返回 404

### Requirement: 文件数与大小从无截断遍历获取

`dock_path_size` 中的文件数和大小 SHALL 通过无截断文件系统遍历获取（调用 `count_files_and_size_unbounded()`）。`sync_items_size` 中的大小 SHALL 从 DB 的 `sync_items.storage_size` 字段聚合获取。两种数据源 SHALL 在响应中明确区分标注。遍历在 `spawn_blocking` 中执行以避免阻塞异步运行时。

#### Scenario: 大仓库统计不截断

- **WHEN** 某同步项对应目录包含超过 10,000 个文件
- **THEN** `dock_path_size` 返回完整遍历结果，不截断

#### Scenario: 目录不存在

- **WHEN** 某 dock 的 root_path 不存在
- **THEN** 该 dock 的 `dock_path_size.files_count` 和 `dock_path_size.total_size` 为 0
- **AND** `sync_items_size` 仍然从 DB 聚合返回

#### Scenario: dock 路径包含非同步文件

- **WHEN** dock 的 root_path 下存在不属于任何同步项的文件
- **THEN** `dock_path_size.total_size` 包含这些文件的大小
- **AND** `sync_items_size.total` 仅包含已同步项的 storage_size 之和
- **AND** 两个数值可能不同

### Requirement: git cache 占用统计

系统 SHALL 将 git cache 目录占用纳入存储统计，并在响应中标注为 `cache_size`。cache 目录路径由应用配置的 `cache_dir` 决定。前端 SHALL 将此字段标注为"Git Cache 目录"而非"缓存占用"。

#### Scenario: cache 目录存在

- **WHEN** cache 目录存在且包含文件
- **THEN** `cache_size` 反映 cache 目录的实际占用大小

#### Scenario: cache 目录不存在

- **WHEN** cache 目录不存在
- **THEN** `cache_size` 为 0

### Requirement: 存储统计仪表盘前端组件

前端 SHALL 提供存储统计仪表盘视图，采用 Tab 分区布局展示全局存储概览和各 dock 的存储统计。仪表盘 SHALL 包含 4 个 Tab（按操作优先级排序）：概览 Tab（磁盘使用环形图 + 关键统计 + dock 卡片）、排行 Tab（Top-N 仓库排行 + 搜索/筛选/排序）、趋势 Tab（按天存储面积图 + 时间范围选择器 + 异常标注）、平台 Tab（Git 平台水平条形图）。数据加载采用渐进式策略（概览阻塞渲染，其他后台预取）。全部图表使用 recharts 库渲染（环形图用 PieChart innerRadius，平台用 BarChart，趋势用 AreaChart）。

#### Scenario: 查看存储仪表盘

- **WHEN** 用户点击侧边栏"存储统计"导航项
- **THEN** 系统显示存储统计仪表盘，默认展示概览 Tab
- **AND** 概览区展示全局汇总（dock 数、仓库数、同步文件数、Git Cache 目录大小、磁盘使用环形图）和各 dock 的统计卡片

#### Scenario: 单 dock 详情

- **WHEN** 用户点击某 dock 的统计卡片或饼图
- **THEN** 系统进入该 dock 的二级详情页面
- **AND** 展示该 dock 下各同步项的文件数和最近同步时间
- **AND** 展示该 dock 下各仓库的存储占用情况（数据来自已有 `GET /api/stats/storage-analysis?group_by=repository&dock_id=<id>` 端点）

#### Scenario: 查看存储仪表盘概览 Tab

- **WHEN** 用户在概览 Tab 中查看仪表盘
- **THEN** 概览区展示：dock 数、仓库数、同步文件数、Git Cache 目录大小、磁盘使用环形图（已用/可用比例）
- **AND** 磁盘使用率超过 80% 时环形图显示警告色
- **AND** dock 占用比例饼图标注 dock 名称和占用百分比
- **AND** source/release 占比可视化标注各自的大小和同步项数

#### Scenario: 查看趋势 Tab

- **WHEN** 用户点击"趋势"Tab
- **THEN** 展示各 dock 按天存储变化趋势面积图（recharts AreaChart）
- **AND** 支持选择时间范围（7天/30天/90天/全部，默认 30天）
- **AND** 面积图上标注增长率超过 10% 的异常点

#### Scenario: 查看平台 Tab

- **WHEN** 用户点击"平台"Tab
- **THEN** 展示各 Git 平台的存储占用水平条形图（recharts BarChart）
- **AND** 标注平台名称和占用大小
- **AND** Tooltip 显示百分比和绝对大小

#### Scenario: 查看排行 Tab

- **WHEN** 用户点击"排行"Tab
- **THEN** 展示存储占用 Top-N 仓库排行列表
- **AND** 每项包含仓库名、所属 dock、存储大小、同步项数
- **AND** 支持选择 Top 10/20/50
- **AND** 支持按仓库名搜索（文本输入）
- **AND** 支持按平台筛选（下拉选择）
- **AND** 支持按存储大小/增长率/文件数排序

#### Scenario: 分层交互下钻

- **WHEN** 用户点击饼图中某 dock
- **THEN** 进入该 dock 的二级详情页面
- **AND** 展示该 dock 下各仓库的占用情况（数据来自已有 `GET /api/stats/storage-analysis?group_by=repository&dock_id=<id>` 端点）
- **AND** 点击某仓库展示该仓库的文件数和同步项大小（数据来自已有 `GET /api/stats/storage-analysis?group_by=dock_repository&dock_id=<id>` 端点）

#### Scenario: 点击平台下钻

- **WHEN** 用户点击平台 Tab 中某 Git 平台
- **THEN** 展示该平台下各仓库的存储占用列表（数据来自已有 `GET /api/stats/storage-analysis` 端点过滤）

#### Scenario: dock 卡片展示双重大小

- **WHEN** 用户查看 dock 统计卡片
- **THEN** 卡片展示 `dock_path_size`（标注"路径实际占用"）和 `sync_items_size`（标注"同步项累计大小"）
- **AND** 两者不同时以 tooltip 解释差异原因

## ADDED Requirements

### Requirement: Top-N 仓库排行 API

系统 SHALL 提供 `GET /api/stats/storage-top-repos` 端点，返回存储占用 Top-N 仓库排行列表。支持 `dock_id` 可选参数（限定 dock 范围）和 `limit` 参数（默认 10，可选 10/20/50）。

#### Scenario: 查询全局 Top-N 仓库

- **WHEN** 客户端请求 `GET /api/stats/storage-top-repos?limit=20`
- **THEN** 系统返回存储占用最大的 20 个仓库列表，每项包含 `repo_name`、`dock_id`、`dock_name`、`platform`、`storage_size`、`sync_items_count`、`source_count`、`release_count`

#### Scenario: 查询指定 dock 的 Top-N 仓库

- **WHEN** 客户端请求 `GET /api/stats/storage-top-repos?dock_id=<id>&limit=10`
- **THEN** 系统仅返回该 dock 范围内的 Top 10 仓库

#### Scenario: 无同步项时

- **WHEN** 数据库中无同步项
- **THEN** 系统返回空数组
