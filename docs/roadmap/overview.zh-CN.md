# 项目路标

## 已完成功能

### 核心同步引擎（Phase 1）

渡口/仓库/同步项/同步任务领域模型，git clone/pull，预览后确认同步，镜像模式，配置导入导出。

### 扩展同步（Phase 2）

GitHub Releases 同步，Glob 排除规则，逐项代理，制品过滤（平台/格式/版本），本地路径覆盖，同步项跨渡口移动，Release 校验和保护。

### 运维（Phase 3）

设置管理 UI（四标签页），同步任务历史，异常检测，多语言界面，字体大小选项，拖拽仓库到渡口，交互区域管理，同步调度器，增强任务历史，日志清理，首次引导向导，异步任务管理器。

### UX 快赢（Phase 3.1）

Release OS/架构多选 UI，路径选择器，非空目录警告，命名策略校验，渡口删除级联策略。

### 存储统计仪表盘（Phase 3.2）

存储概览（磁盘使用环形图、渡口/仓库/文件统计卡片、渡口卡片含路径大小不一致警告、缓存目录卡片），仓库排名（搜索/平台筛选/排序/数量限制/分页），存储趋势（AreaChart 双系列面积图、Okabe-Ito 色盲安全调色板、异常点标记、时间范围选择、增长率计算），平台分析（BarChart 柱状图、平台表格、点击展开仓库列表），存储快照触发，暗色/亮色主题适配，中英文国际化，可访问性（role/aria-label），recharts 图表库集成，useContainerWidth 自适应宽度 hook。

### 仓库列表 UX 重设计（Phase 3.3）

五列聚合表格（平台徽标、名称、所有者、同步项数、渡口名称、聚合状态、大小），悬停操作按钮（同步/停止、暂停/恢复、删除），点击热区（仓库名→抽屉、状态→弹窗、大小→弹窗），删除确认弹窗含级联影响预览，`GET /api/repositories/:id/delete-preview` 端点，`DELETE /api/repositories/:id` 级联删除（sync_items、sync_tasks、dock_repository、本地文件 `?delete_files=true`），`GET /api/repositories` 聚合字段（`sync_item_count`、`dock_names`、`aggregated_status`、`has_dirty_items`），SyncItem `paused` 字段与调度器跳过逻辑。

### 同步项管理体验（Phase 3.4）

AddSyncItemModal 分支下拉支持 Autocomplete freeSolo（通过 `GET /api/repositories/:id/branches` 获取分支，获取失败时支持手动输入），SyncItemListView 可折叠筛选工具栏（toggle 按钮带 `aria-expanded`/`aria-controls`，超过 10 项时搜索框始终可见），SyncItemRow 相对时间展示（formatRelativeTime 分钟/小时/天/周降级链 + Tooltip 显示绝对日期），RepositoryView 响应式抽屉（断点宽度：xs 100%、sm 560、md 600、lg 640），移除页面加载时自动选中首个仓库（ConfigContext），SyncItem 新增 `last_commit_date` 和 `latest_release_date` 字段（来源于仓库 `pushed_at`），`list_branches` 端点含错误日志，9 个新 i18n key（EN + ZH）。

### 船队管理（Collections Phase 1）

船队（代码中为 `collections`）：可嵌套、多对多的仓库分组，纯元数据——任何船队操作都不移动文件、不改动同步项、不触发同步。包括：仓库页的可折叠船队面板（以筛选为主）、`/collections` 船队中心页（指标条：直属/含子船队成员数、存储、五桶同步健康、上次同步；成员网格与批量工具栏），单个或多选仓库行拖拽到船队树节点即编入，带搜索与即时新建的「编入船队」选择器，仓库抽屉中的船队标签，记录在 URL 中的船队筛选（`collection=<id>`，默认包含子船队），默认仅移出的成员关系语义与可选的「每次询问」确认，列出仓库删除时解除的船队数的删除确认，`/api/collections` 接口（含船队指标与七个错误码），以及三个船队设置项（`collection_removal_behavior`、`collection_panel_visible`、`collection_filter_recursive`）。

## 活跃优化项

| 优先级 | ID | 项目 | 状态 | 说明 |
|--------|----|----|------|------|
| **P1** | FF-1 | 特性标志系统 — Settings 字段 + 后端条件启动 | 已规划 | Level 2 功能运行时开关；详见 [产品决策摘要](../explanation/product-decisions.md) |
| **P1** | FF-2 | PlatformRegistry 一致性修复 | 已规划 | 将 `create_platform()` 调用替换为 registry；平台级开关的前置条件 |
| **P1** | FF-3 | 前端懒加载 + 路由门控 | 已规划 | 重视图使用 `React.lazy()`；禁用功能用 `FeatureRoute` 包裹 |
| **P2** | C2b | Release 资产命名模式匹配 — LLM 兜底 | 阻塞于 Phase 4 | 依赖 Phase 4（LLM Intelligence）完成 |
| **P2** | CL-1b | Collections Phase 1b — 存储统计页的船队列表、仪表盘船队健康卡片、船队中心页头部快捷操作、添加仓库成功提示上的「编入船队」动作、`g f` 快捷键 | 已规划 | 船队阶段登记的候选项，Phase 1 合入后评估；均尚未实现 |
| **P2** | CL-2 | Collections Phase 2 — 浮标（自动标签） | 已规划 | 建议式 AI 主题标签，批量采纳，绝不改写船队归属；设计已完成，实现尚未开始 |
| **P2** | SD-1 | 存储仪表盘活动流标签页 | 待提案 | 新增 Activity Tab，实时展示推送/拉取/GC 事件，复用 SSE 模式 |
| **P2** | SD-2 | 侧边栏响应式收起与移动端适配 | 待提案 | 固定 240px 侧边栏改为响应式，窄屏自动收起 |
| **P2** | SD-3 | 本地 Web 字体打包 | 待提案 | 打包 Inter + Geist Mono woff2 字体，保持离线可用 |
| **P2** | SD-4 | 存储配额告警仪表盘集成 | 待提案 | 复用 QuotaTracker 基础设施，仪表盘展示各渡口配额状态 |
| **P2** | SD-5 | 存储快照对比视图 | 待提案 | 选择两个历史快照日期，展示各渡口存储变化 |

## 未来规划

| 阶段 | 名称 | 关键特性 |
|------|------|----------|
| 4 | 智能化 | LLM 辅助安全检查（批量删除、协议变更、可疑制品） |
| 5 | 桌面应用 | Tauri 2 封装，原生桌面体验 |
| 6 | 浏览器扩展 | 从 GitHub 页面一键镜像 |
