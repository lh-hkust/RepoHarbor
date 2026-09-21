# Outcome

修复 RepoHarbor 看板概览页（DashboardView.tsx）的全部 23 个审计发现，使页面数据真实、交互有反馈、布局合理、视觉一致，并利用已有后端基础设施（SSE、磁盘使用 API、趋势 API）以及 Track 1 新增的后端聚合字段（sync_success_rate、days_until_full、归一化 growth_rate、avg_sync_duration_secs、sync_frequency）实现实时刷新和直接展示。

# Scope

## Source coverage

来源文档（用户提供本地路径）：

1. `D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\dashboard-cross-audit-report.zh-CN.md` — 124 条审计发现，9 组（A-I），14 个交叉维度热点
2. `D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\dashboard-phase-plan.zh-CN.md` — 5 个 Track，Track 2 定义 23 个工作项（2-1 至 2-23）

来源单元覆盖映射：

| 工作项 | 来源定位 | 读取状态 | 覆盖状态 | Spec 位置 | 验收 ID | 理由 |
|--------|---------|---------|---------|----------|---------|------|
| 2-1 修复饼图假数据 | phase-plan §2-1 | complete | covered | spec §1 | A1 | 改用 donut + api.getDiskUsage() |
| 2-2 刷新按钮无反馈 | phase-plan §2-2 | complete | covered | spec §2 | A2 | refreshing 状态 + spinner |
| 2-3 自动刷新未告知 | phase-plan §2-3 | complete | covered | spec §3 | A3 | 上次更新时间戳 |
| 2-4 后台标签页返回 | phase-plan §2-4 | complete | covered | spec §4 | A4 | 刷新中横幅 |
| 2-5 调度器开关失败 | phase-plan §2-5 | complete | covered | spec §5 | A5 | Toast 反馈 + 乐观更新回滚 |
| 2-6 重试失败按钮 | phase-plan §2-6 | complete | covered | spec §6 | A6 | 重命名为"查看失败任务" |
| 2-7 健康卡位置 | phase-plan §2-7 | complete | covered | spec §7 | A7 | good=同行, warning/critical=横幅 |
| 2-8 存储摘要位置 | phase-plan §2-8 | complete | covered | spec §8 | A8 | 移到最近任务之前 |
| 2-9 Toast 接入 | phase-plan §2-9 | complete | covered | spec §9 | A9 | onToast 从 App.tsx 传入 |
| 2-10 健康评估扩展 | phase-plan §2-10 | complete | covered | spec §10 | A10 | 磁盘占用纳入计算 |
| 2-11 渐进式展开 | phase-plan §2-11 | complete | covered | spec §11 | A11 | 默认 5 条 + 查看全部 |
| 2-12 去重无提示 | phase-plan §2-12 | complete | covered | spec §12 | A12 | 除去重, 显示全部 |
| 2-13 标签缺名词 | phase-plan §2-13 | complete | covered | spec §13 | A13 | "失败同步数"等 |
| 2-14 snake_case 状态 | phase-plan §2-14 | complete | covered | spec §14 | A14 | i18n 映射 |
| 2-15 全新安装空状态 | phase-plan §2-15 | complete | covered | spec §15 | A15 | EmptyState 组件 |
| 2-16 列表无分割线 | phase-plan §2-16 | complete | covered | spec §16 | A16 | divider prop |
| 2-17 状态卡无图标 | phase-plan §2-17 | complete | covered | spec §17 | A17 | ErrorIcon 等 |
| 2-18 平台标签截断 | phase-plan §2-18 | complete | covered | spec §18 | A18 | minWidth + ellipsis |
| 2-19 键盘不可访问 | phase-plan §2-19 | complete | covered | spec §19 | A19 | button prop |
| 2-20 SSE 实时集成 | phase-plan §2-20 | complete | covered | spec §20 | A20 | 复用 NotificationContext |
| 2-21 趋势 sparkline | phase-plan §2-21 | complete | covered | spec §21 | A21 | api.getStorageTrend(7) + 后端归一化 growth_rate |
| 2-22 同步成功率 | phase-plan §2-22 | complete | covered | spec §22 | A22 | 后端 DashboardSummary.sync_success_rate |
| 2-23 预计满盘天数 | phase-plan §2-23 | complete | covered | spec §23 | A23 | 后端 StorageOverviewResponse.days_until_full |

补充来源（背景参考，不产生验收 ID）：

| 来源 | 定位 | 读取状态 | 覆盖状态 | 理由 |
|------|------|---------|---------|------|
| cross-audit-report A 组 | §A 假数据 P0 | complete | background | 2-1 的审计背景 |
| cross-audit-report E 组 | §E 反馈缺失 P1 | complete | background | 2-2/2-3/2-4/2-5 的审计背景 |
| cross-audit-report F 组 | §F 信息架构 P1-P2 | complete | background | 2-7/2-8/2-11 的审计背景 |
| cross-audit-report G 组 | §G 交互能力 P2 | complete | background | 2-12/2-19 的审计背景 |
| cross-audit-report H 组 | §H 视觉一致性 P2-P3 | complete | background | 2-13/2-14/2-16/2-17/2-18 的审计背景 |
| cross-audit-report I 组 | §I 指标丰富性 P2 | complete | background | 2-21/2-22/2-23 的审计背景 |
| dashboard-mockup.html | docs/mockups/ | complete | background | donut/thermometer 视觉参考 |
| audit-remediation-roadmap | docs/roadmap/ | complete | background | Sprint 计划参考 |

修改文件：

| 文件 | 变更 |
|------|------|
| `crates/server/src/routes/dashboard.rs` | `RecentTask` 添加 `dock_id: Option<String>` |
| `frontend/src/domain.ts` | `RecentTask` 接口添加 `dock_id` |
| `frontend/src/components/DashboardView.tsx` | 全量重写（23 项） |
| `frontend/src/App.tsx` | 传入 `onToast={addToast}` |
| `frontend/src/context/NotificationContext.tsx` | 添加 `onSyncEvent` 回调 |
| `frontend/src/locales/en.json` | 新增/更新 i18n key |
| `frontend/src/locales/zh-CN.json` | 新增/更新 i18n key |

# Non-goals

- 存储统计页修复（Track 3）
- 共享前端层（Track 4）
- 架构准备（Track 5）
- Dashboard 页面重新设计或新增页面
- 后端新增 API 端点（SSE、磁盘使用、趋势 API 均已存在）

# Acceptance examples

- A1: Donut 图显示真实磁盘使用（来自 `api.getDiskUsage()`），中心显示百分比，有 Tooltip 和图例，颜色使用主题色
- A2: 刷新按钮点击时显示 `CircularProgress` 并禁用，完成后恢复
- A3: 刷新按钮旁显示"上次更新: X 秒前"时间戳，每 15 秒自动更新显示
- A4: 从后台标签页切回时，页面顶部短暂显示"正在刷新…"横幅
- A5: 调度器开关失败时显示错误 Toast，开关状态回滚到原始位置
- A6: "重试失败"按钮文本改为"查看失败任务"（或等效的导航语义）
- A7: 健康状态 good 时为同行卡片；warning/critical 时为全宽 Alert 横幅，置于状态卡行上方
- A8: 存储摘要出现在最近任务之前
- A9: DashboardView 接收并使用 `onToast` 回调，App.tsx 传入 `addToast`
- A10: 健康评估纳入磁盘占用（>90% critical, >75% warning），Tooltip 列出所有贡献因素
- A11: 最近任务默认显示 5 条，底部有"查看全部"链接
- A12: 最近任务列表移除去重逻辑，显示全部返回的任务
- A13: 状态卡标签包含名词（如"失败同步数"而非"失败"）
- A14: 任务状态字符串通过 i18n 映射显示（如"成功"而非"success"）
- A15: 全新安装（total=0）时显示空状态组件（图标 + 描述 + 引导按钮）
- A16: 最近任务列表项之间有分割线
- A17: 状态卡每张都有对应图标（ErrorIcon/CheckCircleIcon 等）
- A18: 平台标签使用 minWidth 60 + maxWidth 120 + ellipsis + Tooltip
- A19: 任务列表项支持键盘 Tab 导航和 Enter 激活
- A20: 收到 SSE sync_completed/sync_failed 事件时自动刷新概览数据
- A21: 存储摘要卡显示 7 天趋势 sparkline 和增长量（使用后端归一化后的 growth_rate）
- A22: 存储摘要卡显示同步成功率（来自后端 `DashboardSummary.sync_success_rate` 字段，total=0 时显示"—"）
- A23: 存储摘要卡显示预计满盘天数（来自后端 `StorageOverviewResponse.days_until_full` 字段，<30 天警告色），值为 null 时隐藏

# Constraints and invariants

- 提交消息格式: `<type>(<scope>): <subject>`，英文，imperative mood
- i18n: 更新 en.json 和 zh-CN.json 两个文件
- 颜色: 不使用硬编码 hex 值，使用 MUI theme palette
- 后端变更最小化: 仅添加 `dock_id` 到 `RecentTask`，不新增 API 端点
- 磁盘数据: 通过并行调用 `api.getDiskUsage()` 获取，不放入 DashboardSummary
- SSE: 复用 `NotificationContext` 的现有连接，不创建第二个 EventSource
- `cargo fmt --check && cargo clippy -- -D warnings` 必须通过
- `cd frontend && npm run build` 必须通过
- `cargo test` 必须通过

# Decisions

1. **后端仅加 dock_id**: 数据已存在于 `SyncTask.dock_id`（models.rs:123），只需在 dashboard.rs 映射中添加
2. **磁盘数据并行调用**: 使用已有 `GET /api/disk-usage` 端点，避免 DashboardSummary 数据冗余和缓存滞后
3. **SSE 复用 NotificationContext**: 已有 `/api/events/stream` + `EventBroadcaster`，通过 `onSyncEvent` 回调接收事件
4. **2-22 直接使用后端字段**: Track 1 已实现 `DashboardSummary.sync_success_rate`，前端直接读取，无需自行计算
5. **2-23 直接使用后端字段**: Track 1 已实现 `StorageOverviewResponse.days_until_full`，前端直接读取，无需自行计算
6. **2-21 使用后端归一化值**: Track 1 已将 growth_rate 归一化为日均值（1A-11），前端使用 `api.getStorageTrend(7)` 获取趋势数据绘制 sparkline，growth_rate 直接取后端值
7. **饼图改 Donut**: 对齐 mockup 视觉语言（120px donut + 中心百分比）
8. **布局调整**: 健康卡前置 + 存储摘要上移 + 渐进式展开
9. **全量 23 项**: 用户确认覆盖全部 23 个工作项

# Open questions

(All questions resolved during Shape phase)

# Verification expectations

- `cargo fmt --check` — 格式检查
- `cargo clippy -- -D warnings` — lint 检查
- `cargo test` — 后端测试（含 dashboard API 测试）
- `cd frontend && npm run build` — 前端构建
- `cd frontend && npm test` — 前端测试（如有）
- 浏览器手动验证: Dashboard 页面 donut 图、刷新反馈、SSE 事件、空状态
