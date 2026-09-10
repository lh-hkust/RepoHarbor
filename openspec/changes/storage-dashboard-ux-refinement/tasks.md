## 1. DB Migration — docks 表预计算字段

- [x] 1.1 创建 migration 脚本 `m20260910_dock_path_size`：`docks` 表新增 `path_size`（BIGINT NULL）和 `path_files_count`（BIGINT NULL），验证 `cargo build` 通过且 migration 可执行
- [x] 1.2 更新 `Dock` entity（`crates/core/src/db/entity/dock.rs`）添加 `path_size` 和 `path_files_count` 字段，验证编译通过
- [x] 1.3 更新 dock 相关 DB 查询以 SELECT 新字段，验证编译通过

## 2. 后端：DB 预计算逻辑（D5）

- [x] 2.1 在 `DockRepository` trait（`crates/core/src/repository.rs:8`）新增 `update_path_size` 方法，接收 `(dock_id, path_size, path_files_count)` 写入 DB。在同步任务完成回调（`task_manager.rs:1075`）中**复用已有的 `count_files_and_size_unbounded` 调用结果**（当前代码使用 `(_, size)` 丢弃了 file_count，改为同时获取两者），调用 `update_path_size` 写入 `docks.path_size` 和 `docks.path_files_count`，验证同步完成后 DB 中字段已更新
- [x] 2.2 在 dock 创建 API（`docks.rs:25` `create_dock`）中触发异步预计算（`tokio::spawn`），不阻塞创建 API 响应，验证新建 dock 后 path_size 异步更新
- [x] 2.3 在 dock 路径修改 API（`docks.rs:116` `update_dock`）中触发异步预计算，验证修改路径后 path_size 异步更新
- [x] 2.4 修改 `get_storage_stats`（`stats.rs:59`）：dock 路径大小和文件数从 DB `docks.path_size` / `docks.path_files_count` 读取，字段为 NULL 或 0 时同步阻塞回退到实时遍历并写入 DB，`source_size` 和 `release_size` 从 `sync_items.storage_size` 按 `item_type` 聚合获取，响应添加 `data_source: "db" | "fallback"` 字段，验证 API 返回正确数据
- [x] 2.5 修改 `get_storage_overview`（`stats.rs:229`）：program_data_size 和 cache_size 从 DB 预计算字段读取，回退逻辑同上，响应添加 `data_source: "db" | "fallback"` 字段，验证 API 返回正确数据

## 3. 后端：模拟趋势数据脚本（D7）

> **注意**：`storage_snapshots` 表和 `GET /api/stats/storage-trend` API 已存在（来自 `storage-dashboard-redesign` change），无需新建。

- [x] 3.1 编写独立脚本 `scripts/generate-mock-trend.rs`（在 `Cargo.toml` 中配置为独立 `[[bin]]` target，脚本 `Cargo.toml` 中单独添加 `rand` 依赖，当前主 crate 无 `rand`）：读取当前真实存储数据作为基准，为**每个 dock** 和**全局**（dock_id=NULL）各生成 30 天快照记录，按每日 0.5%-2% 随机增长率递减，随机插入 2-3 个异常点，支持 `--seed` 参数，使用 `INSERT OR REPLACE` 或先清除旧数据再插入以避免唯一索引冲突，验证运行后 DB 中有 30×(dock数+1) 条记录
- [x] 3.2 验证 `cargo build` 不编译脚本代码进 server 二进制，`stats.rs` 中无任何模拟数据生成逻辑

## 4. 前端：Tab 合并与布局重构（D1, D2, D8, D9, D10, D11）

- [x] 4.1 将 4 个 Tab 合并为 2 个 Tab（总览/趋势），总览 Tab 按 6 section 顺序排列：磁盘概览→关键统计→缓存/程序数据→平台分布→Top-5 仓库→渡口列表，验证页面显示 2 个 Tab 且默认选中"总览"
- [x] 4.2 磁盘概览与关键统计宽度不对称（CSS grid 2fr 3fr），磁盘概览不显示文件夹路径，验证布局正确
- [x] 4.3 关键统计上下排列隐式分组（上排计数：渡口/仓库/同步项；下排计量：总大小/缓存/程序数据），不写组标签，验证分组正确
- [x] 4.4 渡口列表后移至最后一个 section，Top-N（默认 5）+ "展开全部"链接，单栏列表式卡片，显示 dock 路径，验证渡口列表不挤占前面区域
- [x] 4.5 缓存目录区域显示缓存路径 + 占同分区比例；程序数据区域显示数据目录路径 + 占同分区比例，验证路径信息正确显示
- [x] 4.6 实现 Tab 切换时重置下钻状态：切换 Tab 时清空 `selectedDockId`，验证从下钻状态切换 Tab 再切回后显示默认列表视图
- [x] 4.7 下钻页面加载并显示该 dock 下各同步项的文件数、最近同步时间、source_size 和 release_size 细分数据；dock 无同步项时显示空状态提示"暂无同步项数据"，验证点击渡口卡片后展开正确数据
- [x] 4.8 Top-5 仓库排行的"查看全部"链接改为内联展开全部仓库列表（不跳转到独立 Tab，原排行 Tab 已合并），验证点击后展开列表
- [x] 4.9 添加 i18n 翻译键（`frontend/src/i18n.ts`）：新增统计项名称（同步项数、程序数据大小等）、趋势 Tab 标签（模拟数据、范围选择器选项）、空状态提示文案，验证所有新增文案有对应翻译

## 5. 前端：图表修复（D3, D4, D6, D13）

- [x] 5.1 所有 recharts 图表统一使用 `useContainerWidth` hook 获取容器像素宽度并传入 `width` prop，移除 `ResponsiveContainer width={160}` 硬编码模式（当前代码 `StorageStatsView.tsx:229` 使用固定 `width={160}`），验证所有图表在容器内正确渲染且自适应宽度
- [x] 5.2 确认所有包含绝对定位子元素的图表容器有 `position: relative` CSS 属性（`.ss-donut-wrapper` 已在 `theme.css:1137` 设置，其他新增图表容器需补充），验证甜甜圈中心文字相对于图定位且滚动时跟随
- [x] 5.3 平台分布图从饼图改为堆叠柱状图（BarChart + stacked），每个平台一根柱子分两段颜色显示 source_size 和 release_size，验证图例标注源码和制品颜色含义
- [x] 5.4 全局存储概览区域展示 source_size 和 release_size 分类汇总及 source_count / release_count，验证概览区域显示分类数据
- [x] 5.5 所有矩形/条形元素（柱状图条、温度计、统计卡片）统一使用 `--radius-sm`（6px）圆角，验证全局圆角一致

## 6. 前端：趋势 Tab + 布局密度优化（D12）

- [x] 6.1 趋势 Tab 实现范围选择器（全局/按渡口 + 二级下拉），"按仓库"选项因 `storage_snapshots` 表无 `repo_id` 字段暂不支持，SHALL 置灰或隐藏；时间范围按钮（7/30/90天/全部），验证选择器切换正确加载对应数据
- [x] 6.2 趋势 Tab 实现双面积图：存储大小趋势（路径总占用+源码+制品多系列）和数量趋势（文件数+同步项数多系列），验证两个图正确渲染不同颜色线
- [x] 6.3 趋势 Tab 增长率摘要使用绝对值（+20 GB, +0.67 GB/天），每日明细表包含增长绝对值列和文件增长列，数据带单位，验证表格内容正确
- [x] 6.4 趋势 Tab 明确标注"模拟数据"标签（如 banner 或角标），验证用户可区分模拟数据和真实数据
- [x] 6.5 程序数据、缓存说明等小型信息卡片以 2-3 列网格排列在同一行，验证不各自独占整行
- [x] 6.6 磁盘使用温度计图表与相邻组件共享行空间，验证不独占宽行且无超过 20% 宽度的空白区域
- [x] 6.7 总览 Tab 添加"刷新"按钮，触发实时遍历更新 DB 中 path_size 字段并刷新统计，验证点击后数据更新

## 7. 集成验证

- [ ] 7.1 启动服务，运行 `scripts/generate-mock-trend --seed 42` 插入模拟趋势数据，验证 `GET /api/stats/storage-trend?days=30` 返回 30 个数据点且包含异常标注
- [ ] 7.2 验证 `GET /api/stats/storage` 首次响应 <1 秒（DB 聚合），30 秒内二次响应 <50ms（缓存命中），`data_source` 字段正确标识数据来源
- [ ] 7.3 前端端到端验证：2 Tab 布局、6 section 顺序、统计隐式分组、渡口列表后移 + Top-N 折叠 + 路径显示、图表正确渲染、下钻 Tab 切换重置 + 空状态、平台堆叠柱状图、趋势 Tab 双面积图 + 范围选择器（"按仓库"置灰）+ 绝对值明细 + "模拟数据"标签、全局统一圆角、"查看全部"内联展开、"刷新"按钮、i18n 翻译完整
- [ ] 7.4 验证 `cargo build` 和 `npm run build` 均无错误
