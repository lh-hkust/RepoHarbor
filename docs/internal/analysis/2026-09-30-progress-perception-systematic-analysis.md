# 进度感知系统性分析与优化方案

> 日期：2026-09-30
> 分析基于源码阅读 + 前后端双路 subagent 深度审计（SSE 事件流 / TaskEvent 类型 / 全部路由 / 渲染管线）

---

## 一、核心发现：数据已有，渲染缺失

RepoHarbor 的进度感知问题不是"没有数据"，而是**数据已有但被丢弃或未渲染**。

### 1.1 两套 SSE 系统互不相通

| 系统 | 端点 | 数据 | 消费者 | 问题 |
|------|------|------|--------|------|
| **Per-Task SSE** | `/api/tasks/:taskId/events` | `phase_change` (phase/current/total)、`clone_progress` (percent/current/total)、`task_completed` (duration/files_added/modified/deleted) | `useSyncItemOperations` hook → `taskProgress` Map | 存储到 Map，仅渲染为文字 Chip，无进度条 |
| **Global SSE** | `/api/events/stream` | `sync_started`、`sync_completed`、`sync_failed`、`sync_progress`、`disk_warning` 等 14 种事件 | `NotificationContext` → 通知列表 | **`sync_progress` 被显式丢弃**（`NotificationContext.tsx:397`） |

### 1.2 TaskEvent 字段利用率

| 字段 | 所在事件 | 已渲染？ | 潜在用途 |
|------|---------|---------|---------|
| `phase` | `phase_change` | 是（Chip 文字） | 步骤指示器 |
| `current` / `total` | `phase_change` | 是（Chip 文字 "3/10"） | LinearProgress 百分比 |
| `percent` | `clone_progress` | 仅 DockCenterView | 全局 clone 进度条 |
| `duration_secs` | `task_completed` | **否** | "耗时 12s" |
| `files_added` | `task_completed` | **否** | "+5 文件" |
| `files_modified` | `task_completed` | **否** | "~3 文件" |
| `files_deleted` | `task_completed` | **否** | "-2 文件" |
| `item_id` | 全部事件 | **否** | 关联到具体行 |
| `category` | `task_completed` | **否** | 分类图标 |

### 1.3 关键架构缺口

1. **`sync_progress` 全局事件被显式丢弃** — `NotificationContext.tsx:397` 直接 `return`，不创建通知
2. **DockCenterView 重复了 670+ 行 SSE 逻辑** — 未使用 `useSyncItemOperations` hook
3. **进度状态不持久** — 离开页面后 EventSource 清理，回来丢失所有进度
4. **`task_completed` 的 `files_added/modified/deleted` 从未显示** — 有价值的同步结果数据被丢弃
5. **`clone_progress` 在 per-task handler 中未处理** — `useSyncItemOperations.ts` 只检查 `phase_change` 和 `task_completed`
6. **`dock_status_changed` 事件已广播但前端未订阅** — `SSE_EVENT_TYPES` 数组缺少此项
7. **`release_found` / `release_updated` 是死代码** — 定义在 `EventBroadcaster` 中但从未调用

---

## 二、全局长耗时操作清单

### 2.1 操作全景表

| # | 操作 | 代码位置 | 类型 | 典型耗时 | 有进度事件？ | 当前反馈 | 优先级 |
|---|------|---------|------|---------|------------|---------|--------|
| **A. 同步操作（已有 SSE 基础设施）** |
| 1 | Git 浅克隆 | `sync.rs:59` → `git.rs:30` | 网络 | 5s-120s | 是（`clone_progress`） | Chip 文字 | P1 |
| 2 | 比较目录树 | `sync.rs:170` `compare_trees` | CPU+磁盘 | 1s-30s | 否（仅阶段前后） | 无 | P2 |
| 3 | 应用同步（拷贝/删除） | `sync.rs:211` `apply_sync` | 磁盘 | 1s-60s | 否（仅阶段前后） | 无 | P2 |
| 4 | Release 资产下载 | `releases.rs:227` | 网络 | 5s-300s+ | 否（仅阶段前后） | 无 | P1 |
| 5 | Release SHA256 校验 | `releases.rs:337` | CPU | 1s-30s/文件 | 否 | 无 | P2 |
| 6 | 退避等待 | `task_manager.rs:1544` | Sleep | 2s-3600s | 部分（`backoff` 阶段） | Chip 文字 | P3 |
| 7 | 同步后文件计数 | `task_manager.rs:1240` | 磁盘 | 1s-30s | 否 | 无 | P3 |
| **B. 文件操作（同步 HTTP，无 SSE）** |
| 8 | 渡口迁移 | `docks.rs:456-541` | 磁盘 | 10s-600s+ | 否 | **UI 挂起** | P1 |
| 9 | 移动同步项 | `items.rs:457-470` | 磁盘 | 1s-60s | 否 | **UI 挂起** | P2 |
| 10 | 删除仓库 | `repositories.rs:186` | 磁盘 | 1s-120s+ | 否 | **UI 挂起** | P2 |
| 11 | 删除渡口 | `docks.rs` delete_dock | 磁盘 | 1s-60s | 否 | **UI 挂起** | P2 |
| 12 | 删除同步项 | `items.rs:288` | 磁盘 | 1s-30s | 否 | **UI 挂起** | P2 |
| **C. 后台扫描（火后不管）** |
| 13 | 存储快照收集 | `snapshot.rs:9-153` | 磁盘 | 秒-分钟 | 否 | 无 | P2 |
| 14 | 统计缓存收集 | `snapshot.rs:255-387` | 磁盘 | 秒-分钟 | 否 | 无 | P2 |
| 15 | 统计回退扫描 | `stats.rs:90-113` | 磁盘 | 秒-分钟 | 否 | **HTTP 阻塞** | P2 |
| 16 | 全局磁盘检查 | `disk_usage.rs:181-239` | 磁盘 | 秒 | 否 | HTTP 阻塞 | P3 |
| **D. 系统操作** |
| 17 | 工厂重置 | `settings.rs:658-712` | 磁盘+进程 | 5s-30s | 否 | 转圈 | P2 |
| 18 | 服务器重启 | `settings.rs:699` | 进程 | 1s-5s | 部分（`service_pausing`） | 固定倒计时 | P3 |
| 19 | 配置导入 | `config.rs:76-176` | 数据库 | 1s-10s | 否 | 转圈 | P3 |
| 20 | 数据目录迁移 | `state.rs:322-358` | 磁盘 | 秒-分钟 | 否 | **App 卡死** | P3 |
| 21 | Webhook 分发 | `webhook.rs:100-180` | 网络 | 1s-30s | 否 | 无（后台） | P3 |
| 22 | 关闭清理 | `main.rs:56-84` | Sleep | 最长 60s | 否 | 无 | P3 |

### 2.2 操作分类

```
按反馈模式分类：
├── A. 已有 SSE 数据但未渲染（P1 — 最高 ROI）
│   ├── clone_progress → 需渲染为进度条
│   ├── phase_change current/total → 需渲染为 LinearProgress
│   └── task_completed files_* → 需渲染为同步结果摘要
│
├── B. 已有阶段事件但无阶段内进度（P2 — 中等 ROI）
│   ├── compare_trees → 需逐文件进度
│   ├── apply_sync → 需逐文件进度
│   ├── release download → 需逐资产进度
│   └── SHA256 校验 → 需逐文件进度
│
├── C. 同步 HTTP 需改 202+SSE（P2 — 高影响）
│   ├── 渡口迁移 → 需后台任务化
│   ├── 移动/删除操作 → 需后台任务化
│   └── 存储扫描 → 需后台任务化
│
└── D. 短时操作需感知优化（P3 — 低 ROI）
    ├── 工厂重置 → 需分步反馈
    ├── 服务器重启 → 需真实状态轮询
    └── 退避等待 → 需 ETA 显示
```

---

## 三、涉及页面与操作映射

### 3.1 页面清单

| 页面 | 路由 | 涉及的长耗时操作 | 当前反馈模式 |
|------|------|----------------|-------------|
| **仓库页** | `/repositories` | 单项同步、批量同步、删除仓库 | Toast + 转圈 + Chip |
| **同步项页** | `/sync-items` | 单项同步、移动同步项、删除同步项 | Toast + 转圈 + Chip |
| **渡口中心** | `/docks/:dockId` | 批量同步、批量删除、批量移动 | BatchProgressDialog（非同步操作）+ Chip |
| **渡口页** | `/docks` | 编辑渡口（迁移）、删除渡口 | Toast + **UI 挂起** |
| **存储统计页** | `/storage-stats/:tab` | 快照触发、统计加载 | 转圈 + 不确定 LinearProgress |
| **设置页** | `/settings/:tab` | 工厂重置、配置导入、服务器重启 | 转圈 + 固定倒计时 |
| **仪表盘** | `/dashboard` | 间接（同步事件触发 REST 刷新） | 30s 轮询 + SSE 触发刷新 |
| **任务历史** | `/tasks` | 无（只读） | CircularProgress |

### 3.2 操作-页面-反馈缺口矩阵

| 操作 | 仓库页 | 同步项页 | 渡口中心 | 渡口页 | 存储统计 | 设置页 |
|------|--------|---------|---------|--------|---------|--------|
| 单项同步 | Chip 无进度条 | Chip 无进度条 | Chip 无进度条 | — | — | — |
| 批量同步 | — | — | 无聚合进度 | — | — | — |
| Release 下载 | 无逐资产进度 | — | — | — | — | — |
| 渡口迁移 | — | — | — | **UI 挂起** | — | — |
| 移动同步项 | — | **UI 挂起** | — | — | — | — |
| 删除操作 | **UI 挂起** | **UI 挂起** | — | **UI 挂起** | — | — |
| 存储快照 | — | — | — | — | 无进度 | — |
| 工厂重置 | — | — | — | — | — | 转圈无分步 |
| 服务器重启 | — | — | — | — | — | 固定倒计时 |

---

## 四、进度反馈模式设计

### 4.1 反馈模式分类

| 模式 | 适用场景 | 组件 | 动画 | 信息密度 |
|------|---------|------|------|---------|
| **F1: 确定进度条** | 已知 current/total 的操作 | `LinearProgress variant="determinate"` | 平滑增长 + 完成时收起 | 高 |
| **F2: 阶段指示器** | 多阶段操作（clone→compare→apply） | Stepper + 每阶段 LinearProgress | 阶段切换 Slide 过渡 | 高 |
| **F3: 流式日志** | 逐文件操作 | 滚动列表 + 逐行淡入 | 淡入动画 | 中 |
| **F4: 聚合进度** | 批量操作（N 项并行） | 总进度条 + 每项状态图标 | 完成项打勾动画 | 高 |
| **F5: 不确定进度** | 未知 total 的操作 | `LinearProgress variant="indeterminate"` | 波动动画 | 低 |
| **F6: 倒计时** | 退避等待 | 数字倒计时 + CircularProgress | 数字递减 | 中 |
| **F7: 结果摘要** | 操作完成 | 短暂浮层 + 数字动画 | 数字递增 + 淡出 | 中 |

### 4.2 操作-模式映射

| 操作 | 推荐模式 | 涉及页面 | 实现复杂度 |
|------|---------|---------|-----------|
| Git 克隆 | F2（阶段指示器）+ F1（clone_progress 进度条） | 仓库页、同步项页、渡口中心 | 低（数据已有） |
| 比较目录树 | F1（逐文件进度） | 同上 | 中（需后端加进度） |
| 应用同步 | F1（逐文件进度） | 同上 | 中 |
| Release 下载 | F4（逐资产聚合）+ F1（单资产进度） | 仓库页 | 中 |
| 渡口迁移 | F2（阶段）+ F4（逐项聚合） | 渡口页 | 高（需 202+SSE 改造） |
| 移动/删除 | F1 + F7 | 同步项页、仓库页、渡口页 | 高 |
| 存储快照 | F4（逐渡口聚合） | 存储统计页 | 中 |
| 工厂重置 | F2（分步） | 设置页 | 中 |
| 退避等待 | F6（倒计时） | 仓库页、同步项页 | 低 |
| 同步完成 | F7（结果摘要） | 全局 | 低 |

### 4.3 动画设计原则

- **进度条**：`transition: transform 0.3s ease-out` — 平滑增长，避免跳变
- **阶段切换**：`<Slide direction="up" in={phaseChanged}>` — 新阶段从下方滑入
- **完成**：`<Fade in={completed}>` + `CheckCircle` 图标缩放淡入
- **失败**：`Error` 图标 + 红色 `shake` 动画
- **批量项完成**：图标从 `CircularProgress` → `CheckCircle` 的 `CrossFade`
- **结果数字**：`CountUp` 组件（从 0 递增到目标值，1s 动画）
- **流式日志**：新行 `Slide` 淡入 + 自动滚动到底部

---

## 五、开发分组方案

### 5.1 分组原则

- **组内高内聚**：同一页面或同一后端模块的改动在同一组
- **组间低耦合**：各组可独立开发、独立测试、独立合并
- **依赖顺序**：基础设施组先行，功能组随后
- **并行度**：3-4 组可同时开发

### 5.2 分组方案

#### Group A: 前端进度渲染基础设施（1-2 天，无后端依赖）

**目标**：渲染已有的 SSE 数据，不修改后端

| 任务 | 涉及文件 | 说明 |
|------|---------|------|
| A1: 新增 `SyncProgressBar` 组件 | 新建 `frontend/src/components/SyncProgressBar.tsx` | 接收 `TaskEvent`，渲染 `LinearProgress` + 阶段标签 + 百分比 |
| A2: 新增 `SyncResultBadge` 组件 | 新建 `frontend/src/components/SyncResultBadge.tsx` | 渲染 `task_completed` 的 `files_added/modified/deleted` + `duration_secs` |
| A3: 在 `SyncItemRow` / `SyncItemTableRow` 中用 `SyncProgressBar` 替换 Chip | `frontend/src/components/sync-item/` | 从 `taskProgress` Map 取数据渲染 |
| A4: 在 `RepoRow` 中添加行内进度指示 | `frontend/src/components/repo/RepoRow.tsx` | 有活跃任务时显示迷你进度条 |
| A5: 修复 `clone_progress` 未处理 | `frontend/src/hooks/useSyncItemOperations.ts` | 添加 `clone_progress` 事件处理 |
| A6: 批量同步聚合进度 | `frontend/src/pages/DockCenterView.tsx` | 显示 `已完成 3/10` + 每项状态图标 |
| A7: 退避等待 ETA 显示 | `frontend/src/components/sync-item/` | 从 `phase_change` 的 `total` 字段推算 ETA |

**交付物**：前端独立可测，用现有 SSE 数据即可验证

#### Group B: 后端进度事件增强（2-3 天，无前端依赖）

**目标**：为当前无进度事件的操作添加进度报告

| 任务 | 涉及文件 | 说明 |
|------|---------|------|
| B1: `compare_trees` 添加逐文件进度回调 | `crates/core/src/sync.rs:170` | 接受 `Option<ProgressCallback>` 参数，每 N 文件发送进度 |
| B2: `apply_sync` 添加逐文件进度回调 | `crates/core/src/sync.rs:211` | 同上 |
| B3: Release 下载添加逐资产进度 | `crates/core/src/releases.rs:227` | 每资产下载前/后发送 `phase_change` (download, i, total) |
| B4: SHA256 校验添加进度 | `crates/core/src/releases.rs:337` | 每文件校验后发送进度 |
| B5: 快照收集添加逐渡口进度 | `crates/server/src/snapshot.rs:9` | 每渡口扫描后发送 `SystemEvent` |
| B6: 统计扫描添加进度事件 | `crates/server/src/snapshot.rs:255` | 同上 |
| B7: 修复 `dock_id` 在全局事件中为空 | `crates/server/src/event_bridge.rs` | 从 task status 解析 dock_id |
| B8: 清理死代码 `release_found` / `release_updated` | `crates/server/src/event_broadcaster.rs` | 删除或实现 |
| B9: 添加 `dock_status_changed` 到前端订阅 | `frontend/src/contexts/NotificationContext.tsx` | 加入 `SSE_EVENT_TYPES` |

**交付物**：后端独立可测，用 curl + SSE 验证事件输出

#### Group C: 同步 HTTP 改 202+SSE（3-5 天，依赖 Group B 的 B7）

**目标**：将阻塞 HTTP 操作改为后台任务 + SSE 进度

| 任务 | 涉及文件 | 说明 |
|------|---------|------|
| C1: 扩展 `WorkerKind` 枚举 | `crates/core/src/task_manager.rs:130` | 新增 `FileMigration` / `FileDeletion` 变体 |
| C2: 实现 `submit_file_operation()` 方法 | `crates/core/src/task_manager.rs` | 通用文件操作任务提交，返回 task_id |
| C3: 渡口迁移改 202+SSE | `crates/server/src/routes/docks.rs` `update_dock` | 返回 202 + task_id，后台执行迁移 |
| C4: 移动同步项改 202+SSE | `crates/server/src/routes/items.rs` `move_item` | 同上 |
| C5: 删除操作改 202+SSE | `repositories.rs` / `items.rs` / `docks.rs` delete handlers | 同上 |
| C6: 前端适配 202 响应 | `frontend/src/api/` + 相关页面 | 处理 202 + 订阅 SSE |
| C7: 渡口迁移进度 UI | `frontend/src/pages/DockListView.tsx` | 迁移进度对话框 + 逐项进度 |
| C8: 移动/删除进度 UI | `frontend/src/pages/` 相关页面 | 进度指示器 |

**交付物**：渡口迁移、移动、删除操作不再阻塞 UI

#### Group D: 存储统计与系统操作感知（2-3 天，依赖 Group B 的 B5/B6）

**目标**：后台扫描和系统操作增加可见进度

| 任务 | 涉及文件 | 说明 |
|------|---------|------|
| D1: 存储快照 SSE 进度 | `crates/server/src/routes/stats.rs` | 快照触发返回 202 + task_id，SSE 推送逐渡口进度 |
| D2: 统计回退扫描改异步 | `crates/server/src/routes/stats.rs:90` | DB 缓存未命中时返回 202 + 后台扫描，不阻塞 HTTP |
| D3: 存储统计页进度显示 | `frontend/src/pages/StorageStatsView.tsx` | 扫描中显示逐渡口进度条 |
| D4: 工厂重置分步反馈 | `crates/server/src/routes/settings.rs:658` | 返回 202 + task_id，SSE 推送每步进度 |
| D5: 工厂重置进度 UI | `frontend/src/pages/SettingsView.tsx` | 分步进度对话框（清除缓存→重置配置→重启） |
| D6: 服务器重启改真实状态轮询 | `frontend/src/pages/SettingsView.tsx` | 去掉固定倒计时，轮询 `/api/health` 直到 200 |
| D7: 配置导入进度 | `crates/server/src/routes/config.rs:76` | 返回 202 + task_id，SSE 推送导入步骤 |
| D8: 数据目录迁移启动画面 | `crates/server/src/main.rs` + 前端 | 启动时检测迁移，显示迁移进度 |

**交付物**：存储统计、工厂重置等操作有实时进度

#### Group E: 架构清理与优化（1-2 天，可并行）

**目标**：消除重复代码，提升可维护性

| 任务 | 涉及文件 | 说明 |
|------|---------|------|
| E1: DockCenterView 去重 | `frontend/src/pages/DockCenterView.tsx` | 改用 `useSyncItemOperations` hook，删除 670+ 行重复 SSE 逻辑 |
| E2: 全局 SSE 不再丢弃 `sync_progress` | `frontend/src/contexts/NotificationContext.tsx:397` | 存储到全局 progress Map，供 DashboardView 等消费 |
| E3: 进度状态持久化 | `frontend/src/contexts/` | 将 taskProgress 提升到 Context 级别，页面切换不丢失 |
| E4: 合并两套 `copy_dir_recursive` | `crates/core/src/paths.rs` + `sync.rs` | 统一为一个实现，消除正确性隐患 |

**交付物**：代码更干净，进度状态跨页面保持

### 5.3 依赖关系与并行计划

```
Week 1:
  ├── Group A (前端渲染) ────────────── 独立，无依赖
  ├── Group B (后端事件) ────────────── 独立，无依赖
  └── Group E (架构清理) ────────────── 独立，无依赖

Week 2:
  ├── Group C (202+SSE 改造) ────────── 依赖 B7 (dock_id 修复)
  └── Group D (存储+系统操作) ───────── 依赖 B5/B6 (快照进度事件)

Week 3 (if needed):
  └── 集成测试 + 联调
```

### 5.4 工作量估算

| 组 | 工作量 | 人力 | 周期 |
|----|--------|------|------|
| A | 5-7 人日 | 1 前端 | 1 周 |
| B | 5-7 人日 | 1 后端 | 1 周 |
| C | 7-10 人日 | 1 全栈 | 1-2 周 |
| D | 5-7 人日 | 1 全栈 | 1 周 |
| E | 3-5 人日 | 1 前端 | 0.5-1 周 |
| **合计** | **25-36 人日** | **3-4 人并行** | **2-3 周** |

---

## 六、优先级排序

### P1 — 最高 ROI（数据已有，只差渲染）

| 任务 | 组 | 工作量 | 价值 |
|------|-----|--------|------|
| A1-A3: `SyncProgressBar` 替换 Chip | A | 1 天 | 极高 — 最显眼的改进 |
| A5: 修复 `clone_progress` 未处理 | A | 0.5 天 | 高 — 克隆进度数据被丢弃 |
| A6: 批量同步聚合进度 | A | 1 天 | 高 — 多项同步时完全无感知 |
| A7: 退避等待 ETA | A | 0.5 天 | 中 — 限速时用户不知等多久 |
| B7: 修复 `dock_id` 全局事件为空 | B | 0.5 天 | 高 — 影响事件过滤 |
| E2: 不再丢弃 `sync_progress` | E | 0.5 天 | 高 — 全局进度可见 |

### P2 — 高影响（需后端改造）

| 任务 | 组 | 工作量 | 价值 |
|------|-----|--------|------|
| C3: 渡口迁移 202+SSE | C | 2 天 | 极高 — 当前 UI 完全挂起 |
| C4-C5: 移动/删除 202+SSE | C | 2 天 | 高 |
| B1-B2: compare/apply 逐文件进度 | B | 1.5 天 | 高 |
| B3: Release 下载逐资产进度 | B | 1 天 | 高 — GB 级下载无反馈 |
| D1-D3: 存储快照进度 | D | 1.5 天 | 中 |
| D4-D5: 工厂重置分步 | D | 1 天 | 中 |

### P3 — 锦上添花

| 任务 | 组 | 工作量 | 价值 |
|------|-----|--------|------|
| D6: 服务器重启真实轮询 | D | 0.5 天 | 低 |
| D7-D8: 配置导入/启动迁移进度 | D | 1 天 | 低 |
| E1: DockCenterView 去重 | E | 1 天 | 中 — 技术债 |
| E3: 进度状态跨页面持久化 | E | 1 天 | 中 |
| E4: 合并 copy_dir_recursive | E | 0.5 天 | 中 — 正确性隐患 |
| B8: 清理死代码事件 | B | 0.5 天 | 低 |

---

## 七、验证策略

### 7.1 测试方法

| 层级 | 方法 | 说明 |
|------|------|------|
| 单元测试 | `tempfile::tempdir()` + 小目录 | 验证进度回调触发频率和正确性 |
| SSE 集成测试 | curl + EventSource | 验证事件格式和频率 |
| 前端组件测试 | React Testing Library | 验证 `SyncProgressBar` 渲染不同 `TaskEvent` |
| 端到端测试 | 大仓库（1GB+）同步 | 验证进度条实时更新 |
| 202+SSE 改造测试 | 渡口迁移大仓库 | 验证 UI 不挂起 + 进度正确 |

### 7.2 验收标准

- [ ] 同步操作期间，仓库页/同步项页/渡口中心显示进度条（非转圈）
- [ ] 进度条显示阶段标签 + 百分比 + 当前/总数
- [ ] 批量同步显示聚合进度（已完成 N/M）
- [ ] 渡口迁移期间 UI 不挂起，显示迁移进度对话框
- [ ] 移动/删除操作期间 UI 不挂起
- [ ] 存储快照触发后显示逐渡口扫描进度
- [ ] 工厂重置显示分步进度（清除缓存→重置配置→重启）
- [ ] 退避等待显示 ETA 倒计时
- [ ] 同步完成显示结果摘要（+N 文件，~M 文件，-K 文件，耗时 Xs）
- [ ] 页面切换不丢失进度状态

---

## 八、附录：现有可复用组件

| 组件 | 文件 | 当前用途 | 复用方向 |
|------|------|---------|---------|
| `BatchProgressDialog` | `BatchProgressDialog.tsx:36` | 批量暂停/恢复/删除/移动 | 扩展用于批量同步聚合进度 |
| `StatusDot` | `shared/StatusDot.tsx:26` | 仓库状态指示 | 有活跃任务时显示脉冲动画 |
| `ConnectionBanner` | `ConnectionBanner.tsx:13` | SSE 连接状态 | 扩展显示轮询回退状态 |
| `LinearProgress` | MUI 内置 | 磁盘使用条、重启倒计时 | 用于 `SyncProgressBar` |
| `CircularProgress` | MUI 内置 | 按钮加载、初始加载 | 保留用于短操作 |
| `Chip` | MUI 内置 | 当前同步状态文字 | 保留作为进度条旁的标签 |
| `Skeleton` | MUI 内置 | 初始加载占位 | 保留 |
