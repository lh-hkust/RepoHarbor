# storage-stats-dashboard Specification

## Purpose
提供按 dock 和同步项维度聚合的存储统计能力，文件数和大小通过无截断文件系统遍历获取，同步项数和最近同步时间从 DB 查询。

## Requirements

### Requirement: 全局存储统计 API

系统 SHALL 提供 `GET /api/stats/storage` 端点，返回全局存储统计汇总。dock 路径大小和文件数 SHALL 从 DB 中预计算的 `docks.path_size` 和 `docks.path_files_count` 字段读取，而非请求时实时遍历文件系统。source_size 和 release_size 从 DB 的 `sync_items.storage_size` 字段按 `item_type` 聚合获取。API 响应时间 SHALL 在 1 秒以内（DB 聚合查询）。系统 SHALL 对统计结果进行 30 秒 TTL 内存缓存，缓存命中时响应时间 SHALL 在 50ms 以内。

#### Scenario: 获取全局统计

- **WHEN** 客户端请求 `GET /api/stats/storage`
- **THEN** 系统返回 JSON 包含 `total_docks`、`total_sync_items`、`dock_path_size`（files_count + total_size，从 DB 预计算字段读取）、`sync_items_size`（source_size + release_size，从 DB 聚合）、`cache_size`（字节）、`docks` 数组
- **AND** 响应时间在 1 秒以内

#### Scenario: 缓存命中

- **WHEN** 客户端在 30 秒内再次请求 `GET /api/stats/storage`
- **THEN** 系统返回缓存的统计结果
- **AND** 响应时间在 50ms 以内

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

文件数和大小 SHALL 从 DB 中预计算的 `docks.path_size` 和 `docks.path_files_count` 字段获取，而非请求时实时遍历文件系统。三个时机 SHALL 触发预计算：(1) 同步任务完成时；(2) 用户新建 dock 时（异步，不阻塞创建 API）；(3) 用户修改 dock 路径时（异步）。首次启动或预计算字段为空时，系统 SHALL 同步阻塞回退到实时遍历并写入 DB，前端显示加载指示。

#### Scenario: 同步完成后预计算

- **WHEN** 某同步项的同步任务完成
- **THEN** 系统重新计算该 dock 的路径总大小和文件总数
- **AND** 将结果写入 `docks.path_size` 和 `docks.path_files_count` 字段

#### Scenario: 新建 dock 时触发异步预计算

- **WHEN** 用户创建新 dock
- **THEN** dock 创建 API 立即返回成功
- **AND** 系统异步触发 `count_files_and_size_unbounded` 计算路径大小
- **AND** 计算完成后将结果写入 DB

#### Scenario: 修改 dock 路径时触发异步预计算

- **WHEN** 用户修改 dock 的 `root_path`
- **THEN** 系统异步触发路径大小重新计算
- **AND** 计算完成后更新 DB 中的 `path_size` 和 `path_files_count`

#### Scenario: 首次请求同步阻塞回退到实时遍历

- **WHEN** DB 中 dock 的 `path_size` 字段为 NULL 或 0
- **THEN** 系统 SHALL 同步阻塞回退到实时文件系统遍历计算大小
- **AND** 将计算结果写入 DB 供后续请求使用
- **AND** API 响应包含 `data_source: "fallback"` 字段，前端显示加载指示

#### Scenario: 大仓库统计不截断

- **WHEN** 某同步项对应目录包含超过 10,000 个文件
- **THEN** 统计 API 返回完整遍历结果，不截断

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

前端 SHALL 将存储统计仪表盘从 4 个 Tab（概览/趋势/平台/排行）合并为 2 个 Tab（总览/趋势），解决信息稀疏和 Tab 切换碎片化问题。总览 Tab SHALL 按以下顺序从上到下排列：(1) 磁盘概览（环形图 + 已用/可用/总量，**不显示文件夹路径**）；(2) 紧凑统计网格（上排计数：渡口数/仓库数/同步项数；下排计量：总大小/缓存大小/程序数据大小，隐式分组无标签）；(3) 缓存目录 + 程序数据（两列并排，各显示路径和占同分区比例）；(4) 平台分布堆叠柱状图；(5) Top-5 仓库排行（紧凑列表 + 查看全部链接）；(6) 渡口列表（Top-N + 展开全部，单栏列表式卡片，显示路径）。趋势 Tab SHALL 包含存储趋势面积图和模拟数据标注。

#### Scenario: 查看 2 Tab 布局

- **WHEN** 用户点击侧边栏"存储统计"导航项
- **THEN** 系统显示 2 个 Tab（总览/趋势），默认选中"总览"Tab
- **AND** 总览 Tab 按上述 6 个 section 顺序排列

#### Scenario: 渡口列表后移

- **WHEN** 用户查看总览 Tab
- **THEN** 渡口列表位于页面最后一个 section
- **AND** 渡口列表不挤占前面的磁盘概览、缓存目录、平台分布等区域

#### Scenario: 路径与分区信息展示

- **WHEN** 用户查看磁盘概览区域
- **THEN** 磁盘概览不显示文件夹路径（显示整盘存储情况）
- **AND** 缓存目录区域显示缓存路径和占同分区比例
- **AND** 程序数据区域显示数据目录路径和占同分区比例
- **AND** 渡口卡片显示 dock 路径

#### Scenario: 关键统计分组

- **WHEN** 用户查看紧凑统计网格
- **THEN** 统计数据分为上下两组：上排计数（渡口数、仓库数、同步项数），下排计量（总大小、缓存大小、程序数据大小）
- **AND** 不显示组标签，靠上下排列隐式区分
- **AND** 磁盘概览与关键统计区域宽度不对称（磁盘概览较窄，关键统计较宽）

#### Scenario: 全局统一圆角

- **WHEN** 用户查看页面中的矩形/条形元素
- **THEN** 所有柱状图条、温度计、统计卡片使用统一的圆角值
- **AND** 不混用圆角和直角

#### Scenario: 渡口卡片自适应布局

- **WHEN** 用户查看总览 Tab 的渡口列表
- **THEN** 渡口卡片以单栏自适应宽度列表式布局排列
- **AND** 卡片宽度填满容器，不出现奇数渡口留白
- **AND** 每张卡片显示 dock 名称、路径、同步项数、路径占用大小、源码/制品占用

#### Scenario: 渡口列表 Top-N 折叠

- **WHEN** 渡口数量超过 N（默认 5）
- **THEN** 仅显示前 N 个渡口卡片
- **AND** 提供"展开全部"链接展开剩余渡口

#### Scenario: 点击渡口卡片下钻

- **WHEN** 用户点击某渡口卡片
- **THEN** 系统展开显示该 dock 下各同步项的文件数和最近同步时间
- **AND** 下钻数据通过 API 实时加载

#### Scenario: Tab 切换重置下钻状态

- **WHEN** 用户在渡口下钻状态下切换到趋势 Tab
- **AND** 再切换回总览 Tab
- **THEN** 系统重置到渡口列表视图，不保留下钻状态

#### Scenario: 查看存储仪表盘

- **WHEN** 用户点击侧边栏"存储统计"导航项
- **THEN** 系统显示存储统计仪表盘，默认展示总览 Tab
- **AND** 总览区展示全局汇总（dock 数、仓库数、同步文件数、Git Cache 目录大小、磁盘使用环形图）和各 dock 的统计卡片

#### Scenario: 单 dock 详情

- **WHEN** 用户点击某 dock 的统计卡片
- **THEN** 系统展开该 dock 的详情
- **AND** 展示该 dock 下各同步项的文件数和最近同步时间
- **AND** 展示该 dock 下各仓库的存储占用情况（数据来自已有 `GET /api/stats/storage-analysis?group_by=repository&dock_id=<id>` 端点）

#### Scenario: 查看存储仪表盘概览 Tab

- **WHEN** 用户在总览 Tab 中查看仪表盘
- **THEN** 总览区展示：dock 数、仓库数、同步文件数、Git Cache 目录大小、磁盘使用环形图（已用/可用比例）
- **AND** 磁盘使用率超过 80% 时环形图显示警告色
- **AND** source/release 占比可视化标注各自的大小和同步项数

#### Scenario: 查看趋势 Tab

- **WHEN** 用户点击"趋势"Tab
- **THEN** 展示各 dock 按天存储变化趋势面积图（recharts AreaChart）
- **AND** 支持选择时间范围（7天/30天/90天/全部，默认 30天）
- **AND** 面积图上标注增长率超过 10% 的异常点

#### Scenario: 查看平台 Tab

- **WHEN** 用户查看总览 Tab 的平台分布区域
- **THEN** 展示各 Git 平台的存储占用堆叠柱状图（recharts BarChart + stacked）
- **AND** 标注平台名称和占用大小
- **AND** Tooltip 显示百分比和绝对大小

#### Scenario: 查看排行 Tab

- **WHEN** 用户查看总览 Tab 的 Top-5 仓库排行区域
- **THEN** 展示存储占用 Top-5 仓库排行列表
- **AND** 每项包含仓库名、所属 dock、存储大小、同步项数
- **AND** 提供"查看全部"链接展开完整排行

#### Scenario: 分层交互下钻

- **WHEN** 用户点击渡口列表中某 dock 卡片
- **THEN** 展开该 dock 的详情
- **AND** 展示该 dock 下各仓库的占用情况（数据来自已有 `GET /api/stats/storage-analysis?group_by=repository&dock_id=<id>` 端点）
- **AND** 点击某仓库展示该仓库的文件数和同步项大小（数据来自已有 `GET /api/stats/storage-analysis?group_by=dock_repository&dock_id=<id>` 端点）

#### Scenario: 点击平台下钻

- **WHEN** 用户点击总览 Tab 平台分布区域中某 Git 平台
- **THEN** 展示该平台下各仓库的存储占用列表（数据来自已有 `GET /api/stats/storage-analysis` 端点过滤）

#### Scenario: dock 卡片展示双重大小

- **WHEN** 用户查看 dock 统计卡片
- **THEN** 卡片展示 `dock_path_size`（标注"路径实际占用"）和 `sync_items_size`（标注"同步项累计大小"）
- **AND** 两者不同时以 tooltip 解释差异原因

### Requirement: 存储统计仪表盘 source/release 分类展示

前端 SHALL 在存储统计仪表盘中展示 source 和 release 的分类统计。平台分布图 SHALL 使用堆叠柱状图，每个平台的柱子分色显示源码占用和制品占用，而非仅显示总占用大小。

#### Scenario: 平台分布堆叠柱状图

- **WHEN** 用户查看总览 Tab 的平台分布区域
- **THEN** 系统显示堆叠柱状图，每个平台一根柱子
- **AND** 柱子分两段颜色显示 source_size 和 release_size
- **AND** 图例标注源码和制品颜色含义

#### Scenario: 全局分类汇总

- **WHEN** 用户查看存储概览区域
- **THEN** 全局汇总区域展示 source_size 和 release_size 两个分类的大小
- **AND** 显示 source_count 和 release_count

#### Scenario: Dock 分类细分

- **WHEN** 用户展开某渡口卡片
- **THEN** 展示该 dock 的 source_size、release_size、source_count、release_count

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

### Requirement: 图表容器宽度统一管理

前端 SHALL 使用统一的图表容器宽度 hook（`useContainerWidth`）管理所有图表组件的容器宽度，替代 recharts `ResponsiveContainer` 的固定宽度模式（当前代码使用 `width={160}` 硬编码值）。所有饼图、柱状图和折线图的容器 SHALL 设置 `position: relative` 以确保绝对定位的子元素（如甜甜圈中心文字）正确定位。注意：`.ss-donut-wrapper` 已在 `theme.css` 中设置 `position: relative`，其他图表容器需补充。

#### Scenario: 图表在容器内正确渲染

- **WHEN** 图表容器宽度被 CSS 布局确定为某像素值
- **THEN** 图表以该宽度渲染，不出现宽度为 0 或超出容器的情况

#### Scenario: 甜甜圈中心文字正确定位

- **WHEN** 甜甜圈图渲染时
- **THEN** 中心文字相对于甜甜圈图定位，不浮到页面级绝对定位
- **AND** 滚动页面时中心文字跟随甜甜圈移动
