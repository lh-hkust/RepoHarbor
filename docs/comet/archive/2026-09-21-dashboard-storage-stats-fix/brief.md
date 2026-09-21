# Outcome

修复存储统计页（StorageStatsView）的紧急数据展示缺陷、断裂的导航链路和静默错误处理，使用户能够准确理解存储状态、可靠地操作页面并高效下钻到详细信息。

本 change 是"看板存储统计页优化"系列的第一部分（Change 1），覆盖 P0 紧急修复和 P1 导航/反馈修复。布局优化和交互增强将在 Change 2 中交付。

# Scope

## Source coverage

来源文档：
- `D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\dashboard-cross-audit-report.zh-CN.md`（交叉审计报告，124 条发现）
- `D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\dashboard-phase-plan.zh-CN.md`（并行交付规划，Track 3 部分）

| 来源单元 | 覆盖状态 | 对应 Spec 位置 | 验收 ID | 说明 |
|----------|---------|---------------|---------|------|
| 3A-1: data_source 字段从未展示 | complete | §3A.1 | A1 | 已有 i18n key，需渲染 Chip |
| 3A-2: 刷新按钮触发扫描但立即获取旧数据 | complete | §3A.2 | A2 | 拆分刷新与扫描按钮；扫描进度依赖 Track 1 |
| 3A-3: Toast 未接入存储统计页 | complete | §3A.3 | A3 | App.tsx 传入 onToast |
| 3B-1: 仓库行 hover 但不可点击（3 处） | complete | §3B.1 | A4 | 添加 onClick + 键盘可访问；扩展 SyncItemManagementView |
| 3B-2: "按仓库"趋势选项不存在 | complete | §3B.2 | A5 | 移除无效选项 |
| 3B-3: 无面包屑导航 | complete | §3B.3 | A6 | MUI Breadcrumbs + 平台过滤 Chip 统一 |
| 3B-4: 标签页切换丢弃下钻状态 | complete | §3B.4 | A7 | 保留 drillDownDock 和 selectedPlatform |
| 3C-1: 快照触发/刷新错误被 console.error 吞掉 | complete | §3C.1 | A8 | 错误 Toast + 重试 |
| 3C-2: 概览获取错误静默返回 null | complete | §3C.2 | A9 | 内联错误 + 重试 |
| 3C-3: 预取错误显示为空状态 | complete | §3C.3 | A10 | 区分错误 vs 无数据 |
| 3C-4: 快照采集无进度指示 | complete | §3C.4 | A11 | 按钮级 + 页面级进度；完整轮询依赖 Track 1 |
| 3C-5: 无自动刷新 | complete | §3C.5 | A13 | 5 分钟周期刷新 + 可见性检测 |
| 3C-6: 快照 >24h 无过期警告 | complete | §3C.6 | A15 | 橙色警告 |
| 3C-7: 下钻加载是裸 spinner | complete | §3C.7 | A16 | 文字提示 + spinner |
| 3C-10: 持续失败无退避 | complete | §3C.10 | A17 | 指数退避 + 连接异常提示 |
| 3C-8: BatchSyncSummary 无自动刷新 | non-goal | — | — | 不在 StorageStatsView 范围 |
| 3C-9: ConnectionBanner 自动收起 | non-goal | — | — | 不在 StorageStatsView 范围 |
| 3D-1 ~ 3E-15 (布局+交互) | deferred | — | — | Change 2 范围 |
| 3E-4: 异常点不可点击 | non-goal | — | — | 后端已返回 anomaly_type，但属于 Change 2 交互增强范围 |
| 3E-16: 概览页饼图无 Tooltip | non-goal | — | — | 属于 Track 2（概览页） |
| 3E-17: 独立健康/告警页面 | non-goal | — | — | 跨页面，属于 Track 4 |
| Track 4B: formatSize 统一 | background | — | — | 由 Track 4 负责，本 change 内使用本地 formatSize |
| M2: 扫描已在进行中（409 Conflict） | complete | §3C.4 | A12 | 新增：409 冲突处理 |
| M3: 扫描中自动刷新行为 | complete | §3C.5 | A14 | 新增：扫描中抑制自动刷新 |

## 文件范围

- `frontend/src/components/StorageStatsView.tsx` — 主组件（1255 行）
- `frontend/src/components/DiskUsageBar.tsx` — 已有组件，需扩展 3 级颜色
- `frontend/src/App.tsx` — 传入 onToast prop
- `frontend/src/i18n.ts` — 新增 i18n key
- `frontend/src/components/SyncItemManagementView.tsx` — 添加 useSearchParams 读取 repo_id 过滤（A4 依赖）

# Non-goals

- 不修改后端 Rust 代码（Track 1 范围）
- 不修改 DashboardView.tsx（Track 2 范围）
- 不统一 formatSize 到 utils/format.ts（Track 4B 范围）
- 不实现布局优化和交互增强（Change 2 范围）
- 不实现独立健康/告警页面（Track 4 范围）
- 不实现批量选择功能（复杂度高，更适合同步项管理页）
- 不实现异常点点击跳转（Change 2 交互增强范围）
- 不修改图表色板对齐应用主色（Track 4C 范围）
- 扫描轮询完整实现依赖 Track 1 修复缓存管道；当前仅做按钮拆分 + 简化提示

# Acceptance examples

**A1**: Scenario: Page header displays data_source Chip. When user navigates to /storage-stats and overview returns data_source: "snapshot", a Chip shows "快照" (gray). For "db" shows "数据库" (blue), for "fallback" shows "实时计算" (orange warning), for "empty" shows "空" (gray dashed). Chip has Tooltip. When snapshot_age_seconds > 86400, Chip color becomes warning.

**A2**: Scenario: Refresh and scan buttons are split. Page header shows "刷新数据" (outlined) and "扫描磁盘" (contained). Clicking refresh immediately reloads data with button spinner. Clicking scan triggers snapshot, button text changes to "扫描进行中...", page shows LinearProgress + info Alert. Success shows Toast. Full polling depends on Track 1.

**A3**: Scenario: Toast feedback wired. App.tsx passes onToast={addToast} to StorageStatsView. All console.error calls replaced with onToast or logger. Snapshot trigger success/failure shows Toast.

**A4**: Scenario: Repository rows clickable. Three repo list areas (Top repos, drill-down repos, platform-filtered repos) have onClick navigating to /sync-items?repo_id={id}. Rows have role="button", tabIndex={0}, onKeyDown for Enter/Space. SyncItemManagementView reads repo_id query param and auto-filters.

**A5**: Scenario: Invalid "by repository" trend option removed. Trend tab scope selector only shows "全部" and "按渡口" options.

**A6**: Scenario: Breadcrumbs navigation. Drill-down shows "存储统计 / 概览 / 渡口: {name}". Platform filter appends deletable Chip. Trend tab shows "存储统计 / 趋势分析". Clicking breadcrumb items navigates to that level.

**A7**: Scenario: Tab switching preserves state. drillDownDock and selectedPlatform are lifted to StorageStatsView component level. Switching tabs and back retains drill-down and platform filter state.

**A8**: Scenario: Operation errors shown via Toast. Scan disk failure shows error Toast "快照触发失败". Button restores to clickable. No more silent console.error swallowing.

**A9**: Scenario: Overview fetch error shows inline Alert with retry button. No more .catch(() => null). User clicks retry to re-call getStorageOverview().

**A10**: Scenario: Prefetch errors distinguished from empty data. Trend/platform/topRepos prefetch failures show Alert + retry. Empty state only shown when API returns empty array.

**A11**: Scenario: Scan progress multi-level. Button shows CircularProgress(size=16) + "扫描进行中...". Page shows LinearProgress + info Alert. Progress persists across tab switches. Full polling depends on Track 1.

**A12**: Scenario: 409 Conflict handling. When triggerStorageSnapshot returns 409, shows info Toast "扫描已在进行中". Button enters scanning state same as normal trigger.

**A13**: Scenario: Auto-refresh every 5 minutes. Silent update without full-screen loading. Pauses when document.visibilityState is hidden. Resumes with immediate refresh when visible again.

**A14**: Scenario: Auto-refresh suppressed during scan. When scanning state is true, auto-refresh timer is cleared. Resumed after scan state ends.

**A15**: Scenario: Snapshot expiry warning. When snapshot_age_seconds > 86400, shows orange warning Alert "数据可能已过期". No warning when age < 1 hour. data_source Chip turns warning color.

**A16**: Scenario: Drill-down loading context. Shows CircularProgress(size=20) + "正在加载渡口仓库列表..." text instead of bare spinner.

**A17**: Scenario: Exponential backoff. 3 consecutive failures → interval changes to 10min. 6 failures → 20min. Shows warning Alert "连接异常——重试中...". Success resets to 5min. Manual refresh still works during backoff.

# Constraints and invariants

- 不修改后端 Rust 代码
- 不修改 `utils/format.ts`（Track 4B 负责）
- 不修改图表色板（Track 4C 负责）
- 前端构建必须通过：`cd frontend && npm run build`
- 前端测试必须通过：`cd frontend && npm test`
- 遵循 AGENTS.md 日志标准：使用 `logger` 工具而非 `console.*`
- 遵循 i18n 政策：不硬编码用户可见字符串
- 遵循提交规范：英文、imperative mood、`<type>(<scope>): <subject>` 格式
- 开发完成后合入 `dashboard-optimization` 分支并推送
- DiskUsageBar 组件需扩展为 3 级颜色（error > 90%, warning > 75%, primary 其他）
- data_source 为 "fallback" 时使用 warning（橙色）而非 success（绿色），因为 fallback 是降级状态
- 使用 `Collapse` + `Box` 而非 `Accordion`（Change 2 布局优化时使用）
- 使用 `PageHeader` 共享组件作为页面头部
- 面包屑和平台过滤 Chip 统一为一行

# Decisions

- D1: 移除"按仓库"趋势选项而非实现，因为实现需要后端 API 变更（Track 1 范围），当前选项不工作
- D2: 扫描进度简化处理——触发后显示进度提示，不实现轮询；完整轮询依赖 Track 1 修复缓存管道（`getStorageOverview` 读取 `storage_stats_cache`，30 分钟更新一次，5 分钟轮询窗口会超时）
- D3: 扩展文件范围包含 `SyncItemManagementView.tsx`，添加 `useSearchParams` 读取 `repo_id` 过滤
- D4: 使用本地 `formatSize` 而非修改 `utils/format.ts`，formatSize 统一由 Track 4B 负责
- D5: data_source "fallback" 使用 warning 橙色而非 success 绿色——fallback 是降级状态
- D6: DiskUsageBar 扩展为 3 级颜色系统（error/warning/primary），当前只有 2 级
- D7: 面包屑和平台过滤 Chip 统一为一行，平台过滤作为面包屑末尾的可删除 Chip
- D8: 扫描进度使用多级反馈——按钮 spinner + 页面级 LinearProgress + Toast
- D9: 拆分为 2 个 change——Change 1 (A1-A17) 修复，Change 2 布局+交互
- D10: A26 环形图下钻方案（Change 2 实现）：点击环形图 → 平滑滚动到渡口详情区域 + hover 显示富 Tooltip

# Open questions

- [resolved] CONFIRM: 用户已确认 Change 1 范围（2026-09-20）
  - **目标**：修复存储统计页的数据展示缺陷、导航断裂、静默错误处理
  - **范围**：17 项验收（A1-A17），涵盖 P0 紧急修复、P1 导航/反馈修复
  - **非目标**：不修改后端、不修改 DashboardView、不统一 formatSize、不做布局优化和交互增强（Change 2）
  - **关键决定**：扫描进度简化（依赖 Track 1）、扩展 SyncItemManagementView、DiskUsageBar 扩展 3 级颜色、拆分为 2 个 change
  - **验收标准**：17 个 Scenario 验收项
  - **开发完成后**：合入 `dashboard-optimization` 分支并推送

# Verification expectations

- `cd frontend && npm run build` 前端构建通过
- `cd frontend && npm test` 前端测试通过（含新增测试）
- `cargo build --release -p repoharbor-server` 编译通过（后端无改动，验证不破坏）
- 手动验证：数据来源标签、刷新/扫描按钮拆分、Toast 反馈、仓库行点击导航、面包屑、标签页状态保留、错误内联展示、进度指示、自动刷新、快照过期警告、加载提示、指数退避、409 冲突处理
