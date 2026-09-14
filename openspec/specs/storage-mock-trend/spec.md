# storage-mock-trend Specification

## Purpose
提供存储趋势数据能力：通过 DB 快照表 + 独立脚本生成模拟数据，使趋势 API 无需任何 fake 逻辑即可返回 30 天趋势数据。未来真实快照采集可复用同一 DB 表。

## Requirements

### Requirement: storage_snapshots DB 表

系统 SHALL 复用已存在的 `storage_snapshots` 表（由 `m20250909_storage_snapshots` 迁移创建），记录每日存储快照。表结构包含：`id`（主键自增）、`snapshot_date`（TEXT，非空）、`dock_id`（TEXT，nullable — NULL 表示全局快照）、`dock_path_size`（BIGINT，字节）、`sync_items_size`（BIGINT，字节）、`source_size`（BIGINT，字节）、`release_size`（BIGINT，字节）、`files_count`（BIGINT）、`sync_items_count`（INTEGER）、`created_at`（TEXT）。系统 SHALL 在 `dock_id` + `snapshot_date` 上创建唯一索引，防止同日同 dock 重复快照。

#### Scenario: 表已存在

- **WHEN** 系统执行 DB migration
- **THEN** `storage_snapshots` 表已存在（`m20250909_storage_snapshots` 迁移已创建），无需新建

#### Scenario: 全局快照 vs 按 dock 快照

- **WHEN** 脚本生成模拟数据
- **THEN** 为每个 dock 生成 30 条记录（`dock_id` = 具体 dock ID）
- **AND** 为全局生成 30 条记录（`dock_id` = NULL）
- **AND** 趋势 API 的"全局"范围选择器读取 `dock_id IS NULL` 的记录
- **AND** 趋势 API 的"按渡口"范围选择器读取 `dock_id = <选定 dock ID>` 的记录

### Requirement: 趋势数据 API 从 DB 读取

系统 SHALL 提供 `GET /api/stats/storage-trend` 端点，从 `storage_snapshots` 表读取趋势数据。API SHALL 支持 `?dock_id=<id>` 和 `?days=<N>` 查询参数。API 代码中 SHALL 不包含任何模拟数据生成逻辑。

#### Scenario: 获取 30 天趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?days=30`
- **THEN** 系统从 `storage_snapshots` 表查询最近 30 天的快照记录
- **AND** 返回每日数据点，包含 `date`、`path_size`、`source_size`、`release_size`、`file_count`、`sync_item_count`
- **AND** 计算每日 `growth_rate` 和 `anomaly` 标注

#### Scenario: 指定 dock 的趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?dock_id=<id>&days=30`
- **THEN** 系统返回该 dock 的 30 天趋势数据

#### Scenario: 无快照数据时

- **WHEN** `storage_snapshots` 表中无数据
- **THEN** 系统返回空数组，不生成任何模拟数据
- **AND** 前端趋势 Tab 显示空状态提示"暂无趋势数据，请运行数据生成脚本"

#### Scenario: 模拟数据标注

- **WHEN** 用户查看趋势 Tab
- **THEN** 页面显示"模拟数据"标签（banner 或角标）
- **AND** 用户可明确区分模拟数据和真实数据

#### Scenario: 时间范围选择

- **WHEN** 用户点击时间范围按钮（7天/30天/90天/全部）
- **THEN** 面积图和明细表更新为对应天数的数据
- **AND** 默认选中 30 天

#### Scenario: 异常点定义

- **WHEN** 某日增长率绝对值 >10%
- **THEN** 该数据点标注为异常
- **AND** 明细表状态列显示"异常"标识

### Requirement: 独立脚本生成模拟快照数据

系统 SHALL 提供独立脚本 `scripts/generate-mock-trend.rs`（或等效 SQL 脚本），脚本 SHALL 不被编译进业务二进制。脚本 SHALL：读取当前真实存储数据作为基准点，向前 30 天按每日 0.5%-2% 随机增长率递减，生成 30 条快照记录插入 `storage_snapshots` 表。脚本 SHALL 随机插入 2-3 个异常点（增长率绝对值 >10%）。脚本 SHALL 支持 `--seed <N>` 参数确保可复现。

#### Scenario: 脚本生成 30 天模拟数据

- **WHEN** 运行 `scripts/generate-mock-trend --seed 42`
- **THEN** 脚本读取当前真实存储数据作为基准
- **AND** 生成 30 条 `storage_snapshots` 记录插入 DB
- **AND** 最后一条记录的值接近当前真实存储数据
- **AND** 至少 2 条记录对应异常增长/缩减

#### Scenario: 脚本可复现

- **WHEN** 使用相同 `--seed` 参数多次运行脚本
- **THEN** 生成的模拟数据完全一致

#### Scenario: 脚本不污染业务代码

- **WHEN** 编译业务二进制（`cargo build`）
- **THEN** 脚本代码不被编译进 server 二进制
- **AND** `stats.rs` 中无任何模拟数据生成逻辑

### Requirement: 趋势 Tab 前端设计 — 双面积图 + 范围选择器

趋势 Tab SHALL 提供顶部范围选择器（全局/按渡口/按仓库），选择后显示二级下拉选择具体实体。趋势数据 SHALL 以两个多系列面积图展示：(1) 存储大小趋势（路径总占用 + 源码占用 + 制品占用，同图不同色）；(2) 数量趋势（文件总数 + 同步项数，同图不同色）。增长率摘要 SHALL 使用绝对值（如 +20 GB）而非仅百分比。每日明细表 SHALL 包含日期、路径占用、增长绝对值、增长率、文件数、文件增长、状态列，数据带单位。

#### Scenario: 范围选择器切换

- **WHEN** 用户在趋势 Tab 选择"按渡口"
- **THEN** 显示二级下拉列出所有渡口名称
- **AND** 选择某渡口后，面积图和明细表更新为该渡口的趋势数据

#### Scenario: 双面积图展示

- **WHEN** 用户查看趋势 Tab
- **THEN** 显示两个面积图：存储大小趋势和数量趋势
- **AND** 存储大小趋势图包含路径总占用、源码占用、制品占用三条线（不同颜色）
- **AND** 数量趋势图包含文件总数、同步项数两条线（不同颜色）

#### Scenario: 每日明细表包含绝对值

- **WHEN** 用户查看每日明细表
- **THEN** 表格包含增长绝对值列（如 +2.0 GB）和文件增长列（如 +120）
- **AND** 数据带单位（大小用 GB/MB，数量用千/万）
