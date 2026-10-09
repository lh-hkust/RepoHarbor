# Progress Perception System — Complete Specification

## Overview

RepoHarbor 的进度感知系统需要解决"数据已有但被丢弃或未渲染"的核心问题。本规格描述完整的进度反馈行为，覆盖 SSE 架构整合、前端渲染、后端事件增强、同步 HTTP 改造和系统操作感知。

详细验收标准定义在 brief.md 的 Acceptance examples 中。

## SSE 架构整合

### 两套 SSE 系统

| 系统 | 端点 | 数据 | 消费者 | 问题 |
|------|------|------|--------|------|
| Per-Task SSE | `/api/tasks/:taskId/events` | `phase_change` (phase/current/total)、`task_completed` (duration/files_added/modified/deleted) | `useSyncItemOperations` hook → `taskProgress` Map | 存储到 Map，仅渲染为文字 Chip，无进度条 |
| Global SSE | `/api/events/stream` | `sync_started`、`sync_completed`、`sync_failed`、`disk_warning` 等 14 种事件 | `NotificationContext` → 通知列表 | `sync_progress` 在前端被显式丢弃，且后端未实际创建此事件 |

### 缺失事件（需后端创建）

- **clone_progress**：`TaskEvent` 枚举仅有 `PhaseChange` 和 `TaskCompleted`，无 `clone_progress` 变体。需新增并在 clone 操作时发送（A17）
- **sync_progress**：`EventBroadcaster` 未定义 `sync_progress` 事件类型。需新增并在同步操作时通过 Global SSE 广播（A18）

## 字段利用

| 字段 | 所在事件 | 已渲染？ | 潜在用途 |
|------|---------|---------|---------|
| `phase` | `phase_change` | 是（Chip 文字） | 步骤指示器 |
| `current` / `total` | `phase_change` | 是（Chip 文字 "3/10"） | LinearProgress 百分比 |
| `duration_secs` | `task_completed` | 否 | "耗时 12s" |
| `files_added` | `task_completed` | 否 | "+5 文件" |
| `files_modified` | `task_completed` | 否 | "~3 文件" |
| `files_deleted` | `task_completed` | 否 | "-2 文件" |
| `item_id` | 全部事件 | 否 | 关联到具体行 |
| `category` | `task_completed` | 否 | 分类图标 |

## 架构缺口修复

1. **sync_progress 前端丢弃+后端未创建** — NotificationContext.tsx 显式 return 丢弃；EventBroadcaster 未定义此事件。需后端创建（A18）+ 前端不再丢弃（A10）
2. **DockCenterView 重复 670+ 行 SSE 逻辑** — 未使用 `useSyncItemOperations` hook（A15）
3. **进度状态不持久** — 离开页面后 EventSource 清理，回来丢失所有进度（A9）
4. **task_completed 的 files_added/modified/deleted 从未显示** — 有价值的同步结果数据被丢弃（A8）
5. **clone_progress 未创建** — TaskEvent 无此变体，需后端创建（A17）
6. **dock_status_changed 死代码** — 广播但无任何订阅者消费，应从 EventBroadcaster 删除（A16）
7. **release_found/release_updated 非死代码** — 已在 `releases.rs:62` 和 `:151` 中调用，无需清理

## 操作清单

| # | 操作 | 代码位置 | 类型 | 典型耗时 | 有进度事件？ | 当前反馈 | 优先级 |
|---|------|---------|------|---------|------------|---------|--------|
| A. 同步操作（已有 SSE 基础设施） |
| 1 | Git 浅克隆 | `sync.rs:59` → `git.rs:30` | 网络 | 5s-120s | 需创建 clone_progress | Chip 文字 | P1 |
| 2 | 比较目录树 | `sync.rs:170` | CPU+磁盘 | 1s-30s | 否 | 无 | P2 |
| 3 | 应用同步 | `sync.rs:211` | 磁盘 | 1s-60s | 否 | 无 | P2 |
| 4 | Release 资产下载 | `releases.rs:227` | 网络 | 5s-300s+ | 否 | 无 | P1 |
| 5 | Release SHA256 校验 | `releases.rs:337` | CPU | 1s-30s/文件 | 否 | 无 | P2 |
| 6 | 退避等待 | `task_manager.rs:1544` | Sleep | 2s-3600s | 部分 | Chip 文字 | P3 |
| 7 | 同步后文件计数 | `task_manager.rs:1240` | 磁盘 | 1s-30s | 否 | 无 | P3 |
| B. 文件操作（同步 HTTP，无 SSE） |
| 8 | 渡口迁移 | `docks.rs:456-541` | 磁盘 | 10s-600s+ | 否 | UI 挂起 | P1 |
| 9 | 移动同步项 | `items.rs:457-470` | 磁盘 | 1s-60s | 否 | UI 挂起 | P2 |
| 10 | 删除仓库 | `repositories.rs:186` | 磁盘 | 1s-120s+ | 否 | UI 挂起 | P2 |
| 11 | 删除渡口 | `docks.rs` | 磁盘 | 1s-60s | 否 | UI 挂起 | P2 |
| 12 | 删除同步项 | `items.rs:288` | 磁盘 | 1s-30s | 否 | UI 挂起 | P2 |
| C. 后台扫描 |
| 13 | 存储快照收集 | `snapshot.rs:9-153` | 磁盘 | 秒-分钟 | 否 | 无 | P2 |
| 14 | 统计缓存收集 | `snapshot.rs:255-387` | 磁盘 | 秒-分钟 | 否 | 无 | P2 |
| 15 | 统计回退扫描 | `stats.rs:90-113` | 磁盘 | 秒-分钟 | 否 | HTTP 阻塞 | P2 |
| 16 | 全局磁盘检查 | `disk_usage.rs:181-239` | 磁盘 | 秒 | 否 | HTTP 阻塞 | P3 |
| D. 系统操作 |
| 17 | 工厂重置 | `settings.rs:658-712` | 磁盘+进程 | 5s-30s | 否 | 转圈 | P2 |
| 18 | 服务器重启 | `settings.rs:699` | 进程 | 1s-5s | 部分 | 固定倒计时 | P3 |
| 19 | 配置导入 | `config.rs:76-176` | 数据库 | 1s-10s | 否 | 转圈 | P3 |
| 20 | 数据目录迁移 | `state.rs:322-358` | 磁盘 | 秒-分钟 | 否 | App 卡死 | P3 |

## 反馈模式分类

| 模式 | 适用场景 | 组件 | 动画 | 信息密度 |
|------|---------|------|------|---------|
| F1: 确定进度条 | 已知 current/total | `LinearProgress variant="determinate"` | 平滑增长 + 完成时收起 | 高 |
| F2: 阶段指示器 | 多阶段操作 | Stepper + 每阶段 LinearProgress | 阶段切换 Slide | 高 |
| F3: 流式日志 | 逐文件操作 | 滚动列表 + 逐行淡入 | 淡入动画 | 中 |
| F4: 聚合进度 | 批量操作 | 总进度条 + 每项状态图标 | 完成项打勾 | 高 |
| F5: 不确定进度 | 未知 total | `LinearProgress variant="indeterminate"` | 波动动画 | 低 |
| F6: 倒计时 | 退避等待 | 数字倒计时 + CircularProgress | 数字递减 | 中 |
| F7: 结果摘要 | 操作完成 | 短暂浮层 + 数字动画 | 数字递增 + 淡出 | 中 |

## 操作模式映射

| 操作 | 推荐模式 | 涉及页面 | 实现复杂度 |
|------|---------|---------|-----------|
| Git 克隆 | F2 + F1 | 仓库页、同步项页、渡口中心 | 中（需后端创建 clone_progress） |
| 比较目录树 | F1 | 同上 | 中（需后端加进度回调） |
| 应用同步 | F1 | 同上 | 中 |
| Release 下载 | F4 + F1 | 仓库页 | 中 |
| 渡口迁移 | F2 + F4 | 渡口页 | 高（需 202+SSE 改造） |
| 移动/删除 | F1 + F7 | 同步项页、仓库页、渡口页 | 高 |
| 存储快照 | F4 | 存储统计页 | 中 |
| 工厂重置 | F2 | 设置页 | 中 |
| 退避等待 | F6 | 仓库页、同步项页 | 低 |
| 同步完成 | F7 | 全局 | 低 |

## 页面操作映射

| 页面 | 路由 | 涉及的长耗时操作 | 当前反馈模式 |
|------|------|----------------|-------------|
| 仓库页 | `/repositories` | 单项同步、批量同步、删除仓库 | Toast + 转圈 + Chip |
| 同步项页 | `/sync-items` | 单项同步、移动同步项、删除同步项 | Toast + 转圈 + Chip |
| 渡口中心 | `/docks/:dockId` | 批量同步、批量删除、批量移动 | BatchProgressDialog + Chip |
| 渡口页 | `/docks` | 编辑渡口（迁移）、删除渡口 | Toast + UI 挂起 |
| 存储统计页 | `/storage-stats/:tab` | 快照触发、统计加载 | 转圈 + 不确定 LinearProgress |
| 设置页 | `/settings/:tab` | 工厂重置、配置导入、服务器重启 | 转圈 + 固定倒计时 |
| 仪表盘 | `/dashboard` | 间接（同步事件触发 REST 刷新） | 30s 轮询 + SSE 触发刷新 |
| 任务历史 | `/tasks` | 无（只读） | CircularProgress |

## 动画原则

- 进度条：`transition: transform 0.3s ease-out` — 平滑增长，避免跳变
- 阶段切换：`<Slide direction="up" in={phaseChanged}>` — 新阶段从下方滑入
- 完成：`<Fade in={completed}>` + `CheckCircle` 图标缩放淡入
- 失败：`Error` 图标 + 红色 shake 动画
- 批量项完成：图标从 CircularProgress → CheckCircle 的 CrossFade
- 结果数字：CountUp 组件（从 0 递增到目标值，1s 动画）
- 流式日志：新行 Slide 淡入 + 自动滚动到底部

## 时长自适应反馈

根据操作预估时长选择反馈模式，避免快任务进度条"闪现"和慢任务无 ETA：

| 预估时长 | 反馈模式 | 说明 |
|---------|---------|------|
| <3s | CircularProgress + 文字 | 不显示进度条，避免 0→100% 闪现 |
| 3-30s | LinearProgress (determinate) | 显示百分比 + 阶段标签 |
| 30s+ | LinearProgress + ETA | 显示百分比 + 预估剩余时间 + 字节传输量（如适用） |
| 未知总量 | LinearProgress (indeterminate) | 显示"处理中..."文字 + 动画 |

快任务（删除同步项、配置导入、服务器重启）使用 spinner 模式；中任务（比较、应用同步、工厂重置）使用确定进度条；慢任务（克隆、迁移、存储快照）使用进度条 + ETA。

## 无障碍要求

- 所有进度条必须有 `role="progressbar"` + `aria-valuenow` / `aria-valumin` / `aria-valumax`
- 动态更新区域（进度文字、日志列表）必须有 `aria-live="polite"`
- 可折叠/展开的进度详情必须用 `<button>` 而非 `<div onclick>`
- 进度条颜色对比度需满足 WCAG AA 标准（前景/背景对比度 ≥ 4.5:1）
- 键盘导航：Tab 可到达所有进度相关交互元素

## SSE 断连容错

- EventSource 断开时不立即标记任务失败，显示"重连中..."状态
- 指数退避重连（1s → 2s → 4s），最多 3 次重试
- 重连成功后恢复进度显示，不丢失已有进度
- 重连失败后显示"连接断开"提示，但不清除已存储的进度数据
- 用户可手动点击"重试连接"按钮

## Group A: 前端进度渲染基础设施

目标：渲染已有的 SSE 数据 + 适配后端新事件。依赖 Group B 创建 clone_progress（A17）和 sync_progress（A18）事件。

| 任务 | 涉及文件 | 说明 | 验收 |
|------|---------|------|------|
| A1: 新增 SyncProgressBar 组件 | 新建 `frontend/src/components/SyncProgressBar.tsx` | 接收 TaskEvent，渲染 LinearProgress + 阶段标签 + 百分比 | A1 |
| A2: 新增 SyncResultBadge 组件 | 新建 `frontend/src/components/SyncResultBadge.tsx` | 渲染 task_completed 的 files_*/duration_secs | A8 |
| A3: SyncItemRow 用 SyncProgressBar 替换 Chip | `frontend/src/components/sync-item/` | 从 taskProgress Map 取数据渲染 | A1 |
| A4: RepoRow 添加行内进度指示 | `frontend/src/components/repo/RepoRow.tsx` | 有活跃任务时显示迷你进度条 | A1 |
| A5: 处理 clone_progress 事件 | `frontend/src/hooks/useSyncItemOperations.ts` | 添加 clone_progress 事件处理（依赖 A17 后端创建） | A1 |
| A6: 批量同步聚合进度 | `frontend/src/pages/DockCenterView.tsx` | 显示"已完成 N/M" + 每项状态图标 | A2 |
| A7: 退避等待 ETA 显示 | `frontend/src/components/sync-item/` | 从 phase_change 的 total 字段推算 ETA | A7 |

## Group B: 后端进度事件增强

目标：为当前无进度事件的操作添加进度报告 + 创建缺失事件。

| 任务 | 涉及文件 | 说明 | 验收 |
|------|---------|------|------|
| B1: compare_trees 添加逐文件进度回调 | `crates/core/src/sync.rs:170` | 接受 Option<ProgressCallback> 参数，每 N 文件发送 phase_change | A11 |
| B2: apply_sync 添加逐文件进度回调 | `crates/core/src/sync.rs:211` | 同上 | A12 |
| B3: Release 下载添加逐资产进度 | `crates/core/src/releases.rs:227` | 每资产下载前/后发送 phase_change | A13 |
| B4: SHA256 校验添加进度 | `crates/core/src/releases.rs:337` | 每文件校验后发送进度 | — |
| B5: 快照收集添加逐渡口进度 | `crates/server/src/snapshot.rs:9` | 每渡口扫描后发送 SystemEvent | — |
| B6: 统计扫描添加进度事件 | `crates/server/src/snapshot.rs:255` | 同上 | — |
| B7: 修复 dock_id 在全局事件中为空 | `crates/server/src/event_bridge.rs` | 从 task status 解析 dock_id | A14 |
| B8: 清理 dock_status_changed 死代码 | `crates/server/src/event_broadcaster.rs` | 删除广播但无订阅者的事件 | A16 |
| B9: 创建 clone_progress 事件 | `crates/core/src/task_manager.rs` | TaskEvent 枚举新增 clone_progress 变体 | A17 |
| B10: 创建 sync_progress 事件 | `crates/server/src/event_broadcaster.rs` | EventBroadcaster 新增 sync_progress 事件类型 | A18 |

## Group C: 同步 HTTP 改 202+SSE

目标：将阻塞 HTTP 操作改为后台任务 + SSE 进度。依赖 Group B（dock_id 修复）和 Group A（前端 UI 组件）。

| 任务 | 涉及文件 | 说明 | 验收 |
|------|---------|------|------|
| C1: 扩展 WorkerKind 枚举 | `crates/core/src/task_manager.rs:130` | 新增 FileMigration / FileDeletion 变体 | — |
| C2: 实现 submit_file_operation() | `crates/core/src/task_manager.rs` | 通用文件操作任务提交，返回 task_id（需解耦 SyncItem 耦合） | — |
| C3: 渡口迁移改 202+SSE | `crates/server/src/routes/docks.rs` | 返回 202 + task_id，后台执行迁移 | A3 |
| C4: 移动同步项改 202+SSE | `crates/server/src/routes/items.rs` | 同上 | A4 |
| C5: 删除操作改 202+SSE | `repositories.rs` / `items.rs` / `docks.rs` | 同上 | A4 |
| C6: 前端适配 202 响应 | `frontend/src/api/` + 相关页面 | 处理 202 + 订阅 SSE | A3, A4 |
| C7: 渡口迁移进度 UI | `frontend/src/pages/DockListView.tsx` | 迁移进度对话框 + 逐项进度 | A3 |
| C8: 移动/删除进度 UI | `frontend/src/pages/` | 进度指示器 | A4 |

## Group D: 存储统计与系统操作感知

目标：后台扫描和系统操作增加可见进度。依赖 Group B（快照进度事件 B5/B6）。

| 任务 | 涉及文件 | 说明 | 验收 |
|------|---------|------|------|
| D1: 存储快照 SSE 进度 | `crates/server/src/routes/stats.rs` | 快照触发返回 202 + task_id，SSE 推送逐渡口进度 | A5 |
| D2: 统计回退扫描改异步 | `crates/server/src/routes/stats.rs:90` | DB 缓存未命中时返回 202 + 后台扫描 | — |
| D3: 存储统计页进度显示 | `frontend/src/pages/StorageStatsView.tsx` | 扫描中显示逐渡口进度条 | A5 |
| D4: 工厂重置分步反馈 | `crates/server/src/routes/settings.rs:658` | 返回 202 + task_id，SSE 推送每步进度 | A6 |
| D5: 工厂重置进度 UI | `frontend/src/pages/SettingsView.tsx` | 分步进度对话框（清除缓存→重置配置→重启） | A6 |
| D6: 服务器重启改真实状态轮询 | `frontend/src/pages/SettingsView.tsx` | 去掉固定倒计时，轮询 /api/health | — |
| D7: 配置导入进度 | `crates/server/src/routes/config.rs:76` | 返回 202 + task_id，SSE 推送导入步骤 | — |
| D8: 数据目录迁移启动画面 | `crates/server/src/main.rs` + 前端 | 启动时检测迁移，显示迁移进度 | — |

## Group E: 架构清理与优化

目标：消除重复代码，提升可维护性。依赖 Group B（sync_progress 事件创建 A18）。

| 任务 | 涉及文件 | 说明 | 验收 |
|------|---------|------|------|
| E1: DockCenterView 去重 | `frontend/src/pages/DockCenterView.tsx` | 改用 useSyncItemOperations hook，删除 670+ 行重复 SSE 逻辑（与 Group A 同文件，需协调合并） | A15 |
| E2: 全局 SSE 不再丢弃 sync_progress | `frontend/src/contexts/NotificationContext.tsx` | 不再 return 丢弃，存储到全局 progress Map（依赖 A18 后端创建） | A10 |
| E3: 进度状态持久化 | `frontend/src/contexts/` | 将 taskProgress 提升到 Context 级别，页面切换不丢失 | A9 |
| E4: 合并两套 copy_dir_recursive | `crates/core/src/paths.rs` + `sync.rs` | 统一为一个实现 | — |

## 依赖与并行

```
Phase 1 (并行):
  ├── Group B (后端事件) ── 独立，无依赖
  ├── Group E (架构清理) ── 部分依赖 Group B (A18 sync_progress)
  └── Group D (存储+系统) ── 依赖 Group B (B5/B6)

Phase 2 (依赖 Phase 1):
  ├── Group A (前端渲染) ── 依赖 Group B (A17 clone_progress, A18 sync_progress)
  └── Group C (202+SSE) ── 依赖 Group B (dock_id) + Group A (UI 组件)
```

隐藏依赖说明：
- H1: A10/E2 需后端创建 sync_progress（A18）→ group-e depends on group-b
- H2: A1 需后端创建 clone_progress（A17）→ group-a depends on group-b
- H3: E1 DockCenterView 去重与 Group A 修改同一文件 → 需协调合并
- H4: C6/C7/C8 需 Group A 前端 UI 组件 → group-c depends on group-a
- H5: D1/D2 需 B5/B6 快照进度事件 → group-d depends on group-b

## 优先级

### P1 — 最高 ROI

| 任务 | 组 | 工作量 | 价值 |
|------|-----|--------|------|
| A1-A3: SyncProgressBar 替换 Chip | A | 1 天 | 极高 |
| A5: clone_progress 事件创建+处理 | A+B | 1 天 | 高 |
| A6: 批量同步聚合进度 | A | 1 天 | 高 |
| A7: 退避等待 ETA | A | 0.5 天 | 中 |
| B7: dock_id 修复 | B | 0.5 天 | 高 |
| E2: sync_progress 创建+不丢弃 | B+E | 1 天 | 高 |
| E3: 进度状态持久化（提升至 P1） | E | 1 天 | 高 — 页面切换/刷新丢失进度是高影响问题 |

### P2 — 高影响

| 任务 | 组 | 工作量 | 价值 |
|------|-----|--------|------|
| C3: 渡口迁移 202+SSE | C | 2 天 | 极高 |
| C4-C5: 移动/删除 202+SSE | C | 2 天 | 高 |
| B1-B2: compare/apply 进度 | B | 1.5 天 | 高 |
| B3: Release 下载进度 | B | 1 天 | 高 |
| D1-D3: 存储快照进度 | D | 1.5 天 | 中 |
| D4-D5: 工厂重置分步 | D | 1 天 | 中 |

### P3 — 锦上添花

| 任务 | 组 | 工作量 | 价值 |
|------|-----|--------|------|
| D6: 服务器重启真实轮询 | D | 0.5 天 | 低 |
| D7-D8: 配置导入/迁移进度 | D | 1 天 | 低 |
| E1: DockCenterView 去重 | E | 1 天 | 中 |
| E4: 合并 copy_dir_recursive | E | 0.5 天 | 中 |
| B8: dock_status_changed 清理 | B | 0.5 天 | 低 |

## 验证策略

| 层级 | 方法 | 说明 |
|------|------|------|
| 单元测试 | `tempfile::tempdir()` + 小目录 | 验证进度回调触发频率和正确性 |
| SSE 集成测试 | curl + EventSource | 验证事件格式和频率 |
| 前端组件测试 | React Testing Library | 验证 SyncProgressBar 渲染不同 TaskEvent |
| 端到端测试 | 大仓库（1GB+）同步 | 验证进度条实时更新 |
| 202+SSE 改造测试 | 渡口迁移大仓库 | 验证 UI 不挂起 + 进度正确 |

## 可复用组件

| 组件 | 文件 | 当前用途 | 复用方向 |
|------|------|---------|---------|
| BatchProgressDialog | `BatchProgressDialog.tsx` | 批量暂停/恢复/删除/移动 | 扩展用于批量同步聚合进度 |
| StatusDot | `shared/StatusDot.tsx` | 仓库状态指示 | 有活跃任务时显示脉冲动画 |
| ConnectionBanner | `ConnectionBanner.tsx` | SSE 连接状态 | 扩展显示轮询回退状态 |
| LinearProgress | MUI 内置 | 磁盘使用条、重启倒计时 | 用于 SyncProgressBar |
| CircularProgress | MUI 内置 | 按钮加载、初始加载 | 保留用于短操作 |
| Chip | MUI 内置 | 当前同步状态文字 | 保留作为进度条旁的标签 |
| Skeleton | MUI 内置 | 初始加载占位 | 保留 |
