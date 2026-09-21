# 目标

统一看板前端共享层的术语命名、格式化函数、视觉一致性和全局基础设施。解决跨页面的术语歧义、formatSize 实现不一致、图表色板与主色脱节、缺少 Error Boundary、emoji 替代 MUI 图标、中文翻译"渡口"/"Dock"混用等问题。

来源：看板交叉审计报告 124 条发现中的 Track 4 部分（4A-4D 共 25 个条目），对应 `dashboard-cross-audit-report.zh-CN.md` 和 `dashboard-phase-plan.zh-CN.md`。

# 范围

## 文件范围

- `frontend/src/utils/format.ts` — formatSize 统一实现
- `frontend/src/hooks/useChartTheme.ts` — 图表色板对齐
- `frontend/src/theme/index.ts` — caption 字号、卡片 hover 一致性
- `frontend/src/i18n.ts` — 术语统一、中文"渡口"一致性、新增 i18n key
- `frontend/src/App.tsx` — Error Boundary 包裹路由
- `frontend/src/main.tsx` — 全局 Error Boundary
- `frontend/src/components/ErrorBoundary.tsx` — 新建组件
- `frontend/src/components/DashboardView.tsx` — 硬编码字符串、卡片一致性
- `frontend/src/components/StorageStatsView.tsx` — emoji 替换、渐变 ID、单数据点、响应式图表
- `frontend/src/components/DiskUsageBar.tsx` — 移除本地 formatBytes
- `frontend/src/components/ReleaseSyncPreviewModal.tsx` — 移除本地 formatSize
- `frontend/src/components/DockEditPreviewModal.tsx` — 移除本地 formatSize
- `frontend/src/components/BatchSyncSummary.tsx` — snake_case 状态 i18n
- `frontend/src/components/Sidebar.tsx` — emoji 替换
- `frontend/src/components/RepositoryView.tsx` — emoji 替换、调度字符串 i18n
- `frontend/src/components/DockCenterView.tsx` — emoji 替换
- `frontend/src/components/DockEditPreviewModal.tsx` — emoji 替换
- `frontend/src/__tests__/format.test.ts` — 更新测试

## Source coverage

| 来源单元 | 读取状态 | 保留语义 | Spec 位置 | 验收 ID | 覆盖状态 |
|---------|---------|---------|----------|---------|---------|
| 4A-1: dock_path_size 与 sync_items_size 标签混淆 | complete | 统一为"磁盘占用"/"资产总量"，添加 info Tooltip | spec.md §术语统一 | A5 | covered |
| 4A-2: Source/Release 术语未解释 | complete | info 图标 + Tooltip 解释 | spec.md §术语统一 | A5 | covered |
| 4A-3: "Program Data" 含义不透明 | complete | Tooltip 解释 | spec.md §术语统一 | A5 | covered |
| 4A-4: storageCacheHint i18n key 已定义未显示 | complete | 缓存标签下方显示提示 | spec.md §术语统一 | A7 | covered |
| 4A-5: "Cache Size" 歧义 | complete | 改名"同步缓存大小" | spec.md §术语统一 | A5 | covered |
| 4A-6: "渡口"与"Dock"中文混用 | complete | 统一为"渡口" | spec.md §中文一致性 | A6 | covered |
| 4A-7: "Snapshot" 一词三用 | complete | 存储扫描改名"立即扫描" | spec.md §术语统一 | A5 | covered |
| 4A-8: "Growth Rate" 未标注时间 | complete | 改"日增长率" | spec.md §术语统一 | A5 | covered |
| 4A-9: "platform" 两义 | complete | 改"托管平台"，显示名替换 | spec.md §术语统一 | A7, A8 | covered |
| 4A-10: "Total Size" 多义 | complete | 统一命名 | spec.md §术语统一 | A5 | covered |
| 4B-1: 三处 formatSize 精度/单位不一致 | complete | 合并为 utils/format.ts 唯一实现 | spec.md §formatSize 统一 | A1 | covered |
| 4C-1: 图表色板与应用主色脱节 | complete | 对齐 #5e6ad2 色调 | spec.md §视觉一致性 | A2 | covered |
| 4C-2: 概览页卡片无图标 vs 存储页有 | complete | 统一 MUI 图标 | spec.md §视觉一致性 | A9 | covered |
| 4C-3: DockCard 无 hover vs 概览页有 | complete | 统一 hover | spec.md §视觉一致性 | A9 | covered |
| 4C-4: DockCard 顶部色条 4px 太细 | complete | 增至 6px | spec.md §视觉一致性 | A9 | covered |
| 4C-5: Source/Release 卡片无视觉区分 | complete | 背景色或左边框 | spec.md §视觉一致性 | A9 | covered |
| 4C-6: 程序数据进度条始终 primary 色 | complete | 阈值变色 | spec.md §视觉一致性 | A10 | covered |
| 4C-7: emoji 替代 MUI 图标 | complete | MUI 图标替换 | spec.md §视觉一致性 | A4 | covered |
| 4C-8: Caption 字号 11px 太小 | complete | 增至 12px | spec.md §视觉一致性 | A14 | covered |
| 4C-9: 渐变 ID 硬编码 | complete | useId() 前缀隔离 | spec.md §视觉一致性 | A11 | covered |
| 4C-10: 单数据点图表渲染异常 | complete | 提示"需要更多数据" | spec.md §视觉一致性 | A12 | covered |
| 4C-11/12: 两种图表响应式方案混用 | complete | 统一 ResponsiveContainer | spec.md §视觉一致性 | A13 | covered |
| 4D-1: 无全局 Error Boundary | complete | 全局 + 路由级 | spec.md §全局基础设施 | A3 | covered |
| 4D-2: i18n 状态字符串/翻译不一致 | complete | 统一翻译，i18n 替代硬编码 | spec.md §全局基础设施 | A8, A15 | covered |

# 非目标

- 不修改后端 Rust 代码（Track 1 范围）
- 不修改 DashboardView 的布局优先级或信息架构（Track 2 范围）
- 不修改 StorageStatsView 的导航链路或交互能力（Track 3 范围）
- 不添加 /metrics 端点或 Prometheus 集成（阶段二）
- 不添加服务层抽象（Track 5 范围）
- 不修改 SyncItemListView 或 useSyncItemOperations Hook 的业务逻辑
- 不改变 KB/MB/GB 单位标签为 KiB/MiB/GiB（保持现有约定）

# 验收示例

- A1: `formatSize` 统一 — `utils/format.ts` 是唯一的 formatSize 实现，支持 TB 单位，使用 toFixed(1) 统一精度。ReleaseSyncPreviewModal.tsx、DockEditPreviewModal.tsx、DiskUsageBar.tsx 中的本地副本已删除并改为 import 共享实现。测试验证 TB 值（如 1099511627776 → "1.0 TB"）和零值（0 → "0 B"）。
- A2: 图表色板对齐 — `useChartTheme.ts` 的色板基于应用主色 #5e6ad2 派生，浅色模式首色为 #5e6ad2 或其变体，暗色模式为首色的浅化版本。不再使用 Material Design 默认蓝绿色（#0288d1, #388e3c 等）。
- A3: Error Boundary — `main.tsx` 有全局 Error Boundary 包裹 HashRouter，`App.tsx` 每个路由 element 被 Error Boundary 包裹。崩溃时显示友好错误页（含错误摘要和"重新加载"按钮），路由级崩溃时侧边栏仍可导航。
- A4: Emoji 替换 — 所有 emoji（⚠ → WarningIcon, 📁 → FolderIcon, ☀ → LightModeIcon, ☾ → DarkModeIcon, ✓ → CheckCircleIcon, → → ArrowForwardIcon）替换为 MUI 图标组件。
- A5: 术语统一 — dock_path_size 标签改为"磁盘占用"/"Disk Usage"，sync_items_size 改为"资产总量"/"Asset Size"，每个标签旁有 info Tooltip 解释差异。"Cache Size" 改为"同步缓存大小"。"Snapshot" 在存储扫描语境改为"立即扫描"。"Growth Rate" 改为"日增长率"。"Total Size" 统一命名。Source/Release 和 Program Data 有 info Tooltip。
- A6: 中文"渡口"一致性 — `i18n.ts` 中所有 17 个混用"Dock"的中文翻译值统一为"渡口"。
- A7: storageCacheHint 显示 — 缓存目录标签下方显示 `storageCacheHint` 提示文本（"Git 同步缓存——同步期间产生的临时克隆副本，同步完成后自动清理。"）。平台显示名替换原始字符串。
- A8: 平台显示名 — 原始平台字符串（github, gitlab）替换为显示名（GitHub, GitLab），通过映射或 i18n key 实现。
- A9: 卡片视觉一致性 — DashboardView 和 StorageStatsView 卡片统一使用 MUI 图标（非自定义 SVG）。DockCard 有 hover 效果（与全局 MuiCard hover 一致）。DockCard 顶部色条增至 6px。Source/Release 卡片有视觉区分（左边框或背景色）。
- A10: 程序数据进度条阈值变色 — 程序数据 LinearProgress 使用阈值变色（>90% error, >75% warning, 其他 primary），与 DockCard 和缓存进度条一致。
- A11: 渐变 ID 隔离 — SVG 渐变 ID 使用 React `useId()` 生成唯一前缀，防止跨组件或多次渲染时 ID 冲突。
- A12: 单数据点图表处理 — 趋势图数据 < 2 点时显示"需要更多数据"提示，不渲染单点 AreaChart。
- A13: 响应式图表统一 — 所有图表统一使用 ResponsiveContainer，移除 StorageStatsView 中的 useContainerWidth 自定义 hook。
- A14: Caption 字号 — `theme/index.ts` 中 caption 字号从 0.6875rem 增至 0.75rem（12px 基准）。
- A15: 硬编码字符串 i18n — formatRelativeTime 使用 i18n key（如"X秒前"/"Xs ago"），图表标签"Used"/"Free"使用 t('storageUsed')/t('storageAvailable')，调度字符串"Daily at"/"Weekly on"使用 i18n，BatchSyncSummary 中 task.status 使用 i18n 标签。

# 约束与不变量

- 前端技术栈：React + MUI + react-router-dom
- i18n：中英文双语支持，所有新增 key 同时添加到 `i18n.ts` 的 `en` 和 `zh` 对象
- 不改变现有路由结构（HashRouter）
- 不改变现有组件的 props 接口（除非添加可选的 Tooltip/info 属性）
- formatSize 统一后保持 1024 进制和 KB/MB/GB/TB 标签（不改为 KiB/MiB/GiB/TiB）
- Error Boundary 是 class component（React 要求 getDerivedStateFromError）
- 图表色板仍需在暗色和浅色模式下都有足够对比度

# 决策

- D1: formatSize 统一采用对数算法（参考 DiskUsageBar 的实现），支持 B/KB/MB/GB/TB/PB，统一 toFixed(1) 精度（B 单位例外：整数无小数），零值/负数/NaN 返回 "0 B"，索引 clamp 防止越界
- D2: 图表色板从 #5e6ad2 派生 8 色色板，相邻色相间距 ≥40°，浅色模式用主色及其色相旋转变体，暗色模式用浅化版本（L ~75%），多系列图表添加 dash pattern 变化（WCAG 1.4.1）
- D3: Error Boundary 采用全局 + 路由级双层方案，全局兜底 Provider 级崩溃，路由级通过 key={location.pathname} 重置状态，崩溃页含"重新加载"+"返回首页"按钮 + 可折叠技术详情
- D4: 中文统一使用"渡口"（与现有 `dock: '渡口'` 主翻译一致），实际 15 个 key 需修正
- D5: 响应式图表统一使用 ResponsiveContainer 仅限 AreaChart；PieChart 和动态高度 BarChart 保留 useContainerWidth
- D6: DockEditPreviewModal 的零值"—"行为移至调用处条件判断，formatSize 统一返回 "0 B"
- D7: 单位标签保持 KB/MB/GB/TB（不改为 IEC 单位），因现有代码库已建立此约定
- D8: Tooltip 策略：仅 5 个最易混淆的术语添加显式 InfoOutlinedIcon（diskUsage, assetSize, syncCacheSize, programData, source/release），自解释标签不加
- D9: Source/Release 卡片视觉区分使用图表色板 colors[0]/colors[1] 而非 theme secondary（#dc004e 红色读作错误）
- D10: Sidebar 主题切换图标使用 LightModeOutlined/DarkModeOutlined（与 Sidebar *Outlined 风格一致）
- D11: Toast 消息中的 ✓ 替换为 i18n key cancelSuccess，不在字符串中嵌入图标
- D12: storageCacheHint 精简为"同步后自动清理"内联显示，完整说明放 Tooltip
- D13: 单数据点图表显示占位轮廓（淡色坐标轴）+ 居中文字，保持区域高度不变
- D14: i18n 值使用 {count} 单花括号格式（与现有 t() 函数一致），非 {{count}} 双花括号
- D15: useId() 输出冒号替换为下划线，防止 SVG url(#:) 引用问题
- D16: error 状态进度条添加 pulse 动画（theme 已有 @keyframes pulse）

# 待解决问题

（无 blocking 问题 — Shape 审查已完成，所有 P0/P1/P2 发现已纳入 spec.md）

# 验证预期

- `cd frontend && npm run build` 零错误零警告
- `cd frontend && npm test` 所有测试通过（含更新后的 format.test.ts）
- `cargo clippy -- -D warnings` 无警告（如果后端未改动则不需要）
- 人工验证：图表颜色与主色一致、Error Boundary 崩溃页可恢复、所有 emoji 已替换、中文翻译无"Dock"残留
