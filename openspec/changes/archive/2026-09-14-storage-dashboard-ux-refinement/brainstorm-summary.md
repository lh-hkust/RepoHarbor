# Brainstorm Summary — storage-dashboard-ux-refinement

## 澄清问题与用户回答

### Q1: 回退遍历行为

**问题**：当 `docks.path_size` 为 NULL/0 时，API 回退到实时遍历应采用同步阻塞还是异步轮询？

**用户回答**：同步阻塞 + 加载指示。并且，结合其它优化，尽量避免出现 path_size 为 NULL/0 的情况，比如：用户新建 dock 或修改 dock 路径时，触发异步计算逻辑。

**影响**：D5 从"同步任务完成时预计算 + 静默回退"升级为"三个触发时机（同步完成/新建 dock/修改路径）+ 同步阻塞回退 + 加载指示"。

### Q2: 模拟趋势数据生成方式

**问题**：模拟趋势数据应在 API 层生成还是通过脚本插入 DB？

**用户回答**：选择一个仓库，生成模拟数据，用脚本生成，插入到数据库中，而不是在页面或接口层面模拟，不要在业务代码中引入 fake 代码。

**影响**：D7 从"新增 `GET /api/stats/storage-mock-trend` API 端点生成 mock 数据"改为"复用已存在的 `storage_snapshots` DB 表 + 独立脚本为每个 dock 和全局各生成 30 天数据插入 DB + 趋势 API 从 DB 正常读取"。业务代码零 fake 逻辑。

### Q3: Tab 合并布局

**问题**：4 Tab 合并为 2 Tab 的布局方案和展示逻辑？

**用户回答**：要求系统性分析稀疏根因，给出 HTML mockup 证明合并合理性。反馈细节：
- 磁盘概览：展示分区大小和使用情况
- 缓存目录：显示路径，总大小 = 所在分区大小
- 程序数据：显示路径，总大小 = 所在分区大小
- 渡口列表：后移，不挤占其他区域；Top-N + 展开全部；显示路径
- 趋势 Tab：mockup v1 无法切换，v2 已修复

**影响**：新增 D9（布局顺序：宏观→微观，渡口后移）和 D10（路径与分区信息展示）。创建 `dashboard-mockup.html` v2 验证布局。

## 关键设计决策汇总

| # | 决策 | 要点 |
|---|------|------|
| D1 | Tab 合并 4→2 | 总览 + 趋势 |
| D2 | 渡口卡片单栏列表式 | 自适应宽度，消除留白 |
| D3 | useContainerWidth 统一宽度 | 替代 ResponsiveContainer width={160} 硬编码 |
| D4 | position: relative 容器 | `.ss-donut-wrapper` 已设置，新增容器需补充 |
| D5 | DB 预计算 + 3 触发 + 同步阻塞回退 | 复用 task_manager.rs:1075 已有调用；source/release 从 sync_items 聚合 |
| D6 | 平台分布堆叠柱状图 | 源码/制品分色 |
| D7 | 脚本生成 + DB 插入 | 复用已有 storage_snapshots 表；每 dock + 全局各 30 条；业务代码零 fake |
| D8 | Tab 切换重置下钻 | 清空 selectedDockId |
| D9 | 布局顺序宏观→微观 | 磁盘概览不显示路径，渡口后移至最后 |
| D10 | 路径与分区信息展示 | 磁盘不显示路径；缓存/程序/渡口显示路径 |
| D11 | 关键统计隐式分组 | 上下排列分计数/计量，不写标签；磁盘概览/统计宽度不对称 |
| D12 | 趋势Tab双面积图+范围选择器 | 双图（大小+数量）、顶部下拉选择器（"按仓库"置灰）、绝对值明细 |
| D13 | 全局统一圆角 | 所有矩形/条形元素统一 radius-sm 圆角 |

## 更新的 Artifacts

- `design.md` — D3/D4/D5/D7 修正（ResponsiveContainer width={160}、position:relative 已存在、复用 task_manager.rs:1075、source_size/release_size 来源、mock 数据 scope、迁移计划修正），Risks 新增 5 项，Migration Plan 修正
- `proposal.md` — 修正：storage_snapshots 表和 storage-trend API 已存在；DockRepository trait 新增 update_path_size；rand 依赖
- `specs/storage-mock-trend/spec.md` — 修正：表已存在；新增全局/dock scope 场景、模拟数据标签、时间范围、异常点定义、空趋势场景
- `specs/storage-stats-dashboard/spec.md` — 修正：磁盘概览不显示路径（与 D10 一致）；stat 列表与 D11 一致；ResponsiveContainer 诊断修正；position:relative 已存在
- `specs/web-ui/spec.md` — 新增温度计共享行空间场景、全局统一圆角场景
- `tasks.md` — 7 组 32 个任务，新增 i18n（4.9）、"查看全部"内联展开（4.8）、"刷新"按钮（6.7）、Task 2.1 复用已有调用 + DockRepository trait update_path_size、Task 2.5 data_source 字段、Task 4.7 source/release 细分 + 空状态、Task 6.1 "按仓库"置灰
