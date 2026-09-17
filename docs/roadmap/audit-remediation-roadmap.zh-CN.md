# 审计整改交付路线图

> 综合两轮独立审计（产品体验 + 设计一致性）的 220 条发现、7 个 subagent 深度分析、以及用户确认的决策。

---

## 1. C5 信息架构优先级评估

### 问题
C5（信息架构）是否应该最先执行，优先于所有其他整改？

### 专业评估：**拆分执行，非整体优先。**

C5 包含两个复杂度和依赖截然不同的层级：

| 层级 | 条目 | 复杂度 | 依赖 | 建议 |
|------|------|--------|------|------|
| **第一层：琐碎 IA** | 路由交换（DashboardView ↔ StorageStatsView）、URL 参数路由、导航标签修复、面包屑一致性 | 每项 2-30 行 | 无 | **Sprint 1 零散修复** — 先做作为基础 |
| **第二层：复杂 IA** | DockCenterView 重构、SyncItemListView 抽取、Settings 四标签重组、仓库详情标签抽屉 | 每项 200-500 行 | 视觉 Comet 共享组件、EFF 深度链接 | **Sprint 2 的 Comet A** — 与视觉 Comet B 并行 |

### 理由

**第一层为何优先：**
- 路由交换仅 `App.tsx` 中 2 行，即时改善 UX，零风险
- URL 参数路由（EFF-003/006）是其他 EFF 修复依赖的基础设施
- 导航标签修复是装饰性的但极其安全
- 每项 <30 分钟，可并行执行并交叉验收

**第二层为何不优先：**
- DockCenterView 重构依赖视觉 Comet 的共享组件（StatusDot、PageHeader）
- Settings 重组涉及 39 项 × 4 标签 — 足够大，应作为 Comet change
- 仓库详情标签抽屉需要视觉 Comet 的 FormField 组件
- 先做复杂 IA 会阻塞约 20 个不依赖 IA 的零散快速胜利

**第二层为何与视觉 Comet 并行而非串行：**
- 视觉 Comet（B）产出共享组件；Comet A（IA）消费它们
- 但视觉 Comet 的 WP-1（图标统一）和 WP-2（主题 token）不依赖 IA
- 因此：视觉 Comet 从基础（共享组件、主题）开始，Comet A 从路由结构开始，当 Comet A 消费视觉 Comet 的共享组件时收敛

### 结论
C5 是"部分优先" — 第一层零散修复是 Sprint 1 的基础项，第二层复杂 IA 是 Sprint 2 的 Comet A，与视觉 Comet B 并行。

---

## 2. 调整后交付路线图概览

```
Sprint 1：零散修复（并行，交叉验收）
├── IA 第一层：路由交换、URL 参数、导航标签、面包屑
├── EFF 快速胜利：Sync All 改名、频率校验、React.memo
├── ERR 快速修复：错误分类映射、toast 队列系统
├── FBR 快速修复：非空目录确认、root_path 松弛（per-item 删除）
├── VIS 快速修复：图标对齐、间距一致性、主题 token 缺口
└── ONB 快速修复：向导步骤校验、空状态文案
           ↓
Sprint 2：Comet 变更（并行领域变更）
├── Comet A：信息架构与导航
├── Comet B：视觉设计大修（10 个工作包）
├── Comet C：错误处理深度（API 分类、SSE、认证引导）
├── Comet D：root_path 松弛与 Dock 安全（完整实现）
├── Comet E：Setup 向导全面修复
└── Comet F：通知中心 MVP
           ↓
Sprint 3：高级功能
├── EFF 延期项（11 项：批量多选、自动刷新等）
├── 通知中心完整实现
├── 仓库详情后端端点（license、description、default_branch）
└── Settings 高级标签打磨
```

---

## 3. Sprint 1：零散修复

### 原则
- 每项修复 <30 分钟，<50 行
- 跨开发者并行执行
- 交叉验收：开发者 A 验证开发者 B 的修复
- 不新增组件、不新增路由、不做结构性变更

### 修复清单

#### 3.1 IA 第一层（4 项）

| ID | 修复 | 文件 | 行数 | 来源 |
|----|------|------|------|------|
| S1-IA-1 | 交换 Dashboard/StorageStats 路由 | `frontend/src/App.tsx` | 2 | analysis-dashboard-strategy.md |
| S1-IA-2 | 添加"Storage Stats"导航项指向 `/storage-stats` | `frontend/src/App.tsx`, `Sidebar.tsx` | 5 | OVR-003, INT-009 |
| S1-IA-3 | 将 Settings 中"Program"标签改名为"Sync & Platforms" | `frontend/src/pages/settings/` | 1 | analysis-settings-redesign.md |
| S1-IA-4 | 添加面包屑一致性：dock 名称 → "Storage Root" tooltip | `frontend/src/components/` | 3 | AMB-002, 用户决策 |

#### 3.2 EFF 快速胜利（5 项）

| ID | 修复 | 文件 | 行数 | 来源 |
|----|------|------|------|------|
| S1-EFF-1 | 将"Sync All"改名为"Sync All Docks" | `frontend/src/` | 1 | EFF-017 |
| S1-EFF-2 | 添加同步频率校验：拒绝 <60s 并显示解释 toast | `frontend/src/pages/settings/` | 10 | EFF-020 |
| S1-EFF-3 | 在 SyncItemTable 行包裹 `React.memo` | `frontend/src/components/SyncItemTable.tsx` | 5 | EFF-015 |
| S1-EFF-4 | 在 SyncItemTable 父组件事件处理添加 `useCallback` | `frontend/src/pages/` | 8 | EFF-015 |
| S1-EFF-5 | 添加克隆 URL 复制到剪贴板 | `frontend/src/components/` | 3 | EFF-009 |

#### 3.3 ERR 快速修复（4 项）

| ID | 修复 | 文件 | 行数 | 来源 |
|----|------|------|------|------|
| S1-ERR-1 | 添加 `enqueueSnackbar` 队列（替换单 toast 模式） | `frontend/src/` (SnackbarProvider) | 5 | analysis-notification-center.md |
| S1-ERR-2 | 将 API 错误码映射为人类可读分类 | `frontend/src/utils/errorMapping.ts` (新建) | 30 | ERR-001 |
| S1-ERR-3 | 为 toast 添加 `severity` 属性：success/info/warning/error | `frontend/src/` | 10 | ERR-002 |
| S1-ERR-4 | 将错误 toast 时长增至 6s（原 3s） | `frontend/src/` | 1 | ERR-002 |

#### 3.4 FBR / Dock 安全快速修复（3 项）

| ID | 修复 | 文件 | 行数 | 来源 |
|----|------|------|------|------|
| S1-FBR-1 | 创建 dock 时添加非空目录确认对话框 | `frontend/src/pages/docks/` | 15 | FBR-002, 用户决策 |
| S1-FBR-2 | 移除 `update_dock` 中的 `root_path` 唯一性检查 | `src/db/dock_repo.rs` | -10 | analysis-root-path-relaxation.md |
| S1-FBR-3 | 将 `delete_dock` 从 `remove_dir_all` 改为 per-item 删除 | `src/sync/` 或 `src/db/` | 25 | analysis-root-path-relaxation.md, 用户决策 |

#### 3.5 VIS 快速修复（4 项）

| ID | 修复 | 文件 | 行数 | 来源 |
|----|------|------|------|------|
| S1-VIS-1 | 在主题中添加 `@keyframes pulse`（状态点动画） | `frontend/src/theme.ts` | 8 | analysis-visual-consolidation.md |
| S1-VIS-2 | 修复图表 tooltip 颜色使用主题 token | `frontend/src/components/charts/` | 5 | VIS-005 |
| S1-VIS-3 | 将 `fontMono` token 应用到所有代码/路径显示 | `frontend/src/` | 5 | analysis-visual-consolidation.md |
| S1-VIS-4 | 添加 warning/danger 状态的浅色背景 | `frontend/src/theme.ts` | 4 | analysis-visual-consolidation.md |

#### 3.6 ONB 快速修复（2 项）

| ID | 修复 | 文件 | 行数 | 来源 |
|----|------|------|------|------|
| S1-ONB-1 | 在 setup 向导中添加逐步校验（校验通过才能 Next） | `frontend/src/pages/setup/` | 10 | ONB-003 |
| S1-ONB-2 | 改善空状态文案："还没有 dock。创建你的第一个 dock 来开始同步仓库。" | `frontend/src/components/EmptyState.tsx` | 2 | ONB-005 |

### Sprint 1 汇总
- **22 项修复**，覆盖 6 个类别
- **预估总改动量：** ~150 行
- **交叉验收：** 每项修复由不同开发者验证
- **修复间无依赖**（全部独立）

---

## 4. Sprint 2：Comet 变更

### Comet A：信息架构与导航

**范围：** 需要协调结构性工作的复杂 IA 变更。

| 工作项 | 描述 | 关键文件 | 预估行数 |
|--------|------|----------|----------|
| A-1：DockCenterView 重构 | 抽取 dock 中心视图，URL 参数 `/docks/:dockId` | `App.tsx`、新建 `DockCenterView.tsx` | 200 |
| A-2：SyncItemListView 抽取 | 专用同步项页面，含筛选/排序/持久化 | 新建 `SyncItemListView.tsx` | 150 |
| A-3：Settings 四标签重组 | General / Sync & Platforms / Docks / Advanced | `settings/index.tsx` + 4 个标签文件 | 300 |
| A-4：仓库详情标签抽屉 | Overview / Sync Items / Tasks / Storage 标签 | `RepoDetailDrawer.tsx` | 250 |
| A-5：URL 路由基础设施 | 深度链接、筛选持久化、面包屑组件 | `App.tsx`、`useUrlState.ts` | 100 |

**依赖：** 消费 Comet B 的共享组件（StatusDot、PageHeader、FormField、EmptyState）。

**验证：** 路由交换（S1-IA-1）必须先完成。URL 参数基础设施（A-5）阻塞 Sprint 3 的 EFF-003/006。

---

### Comet B：视觉设计大修

**范围：** 来自 `analysis-visual-consolidation.md` 的 10 个工作包。

| WP | 描述 | 预估行数 |
|----|------|----------|
| WP-1 | 图标统一（Lucide 标准化） | 80 |
| WP-2 | 主题 token 合规（5 个缺口） | 30 |
| WP-3 | 共享组件提取（StatusDot、EmptyState、PageHeader、FormField） | 200 |
| WP-4 | 布局间距一致性 | 60 |
| WP-5 | 按钮模式标准化 | 40 |
| WP-6 | 抽屉现代化（MUI Drawer 替换自定义 div） | 100 |
| WP-7 | 状态与加载模式 | 80 |
| WP-8 | 数据呈现（表格、卡片、徽章一致性） | 120 |
| WP-9 | Setup 向导视觉打磨 | 40 |
| WP-10 | 可点击 affordance（悬停、光标、下划线） | 30 |

**依赖：** WP-3（共享组件）必须先完成，Comet A 才能消费。WP-6（抽屉现代化）阻塞 Comet A-4（仓库详情抽屉）。

**实施顺序：** WP-3 → WP-2 → WP-1 → WP-4 → WP-5 → WP-6 → WP-7 → WP-8 → WP-9 → WP-10

---

### Comet C：错误处理深度

**范围：** 需要前后端协调的深度错误处理改进。

| 工作项 | 描述 | 预估行数 |
|--------|------|----------|
| C-1：API 错误分类 | 后端返回 `error_category` 字段（auth/network/quota/not_found/server） | 50 |
| C-2：SSE 错误流 | 通过 Server-Sent Events 实时推送错误 | 80 |
| C-3：认证失败引导 | 当 401/403 时显示"在 Settings → Sync & Platforms 检查凭证" | 30 |
| C-4：速率限制处理 | 429 响应 → toast "被 {platform} 限流。下次窗口：{time}。" | 40 |
| C-5：磁盘空间监控 | 同步前磁盘空间检查 + 低空间告警 | 60 |
| C-6：批量同步摘要 | 批量同步后：摘要卡片含成功/失败/部分计数 | 80 |
| C-7：异常详情视图 | 点击异常 → 详情模态框含完整上下文 | 100 |
| C-8：Git 超时处理 | 可配置超时 + 用户友好超时错误 | 40 |

**依赖：** S1-ERR-1（toast 队列）和 S1-ERR-2（错误映射）必须先完成。

---

### Comet D：root_path 松弛与 Dock 安全

**范围：** root_path 约束松弛的完整实现及安全措施。

| 工作项 | 描述 | 预估行数 |
|--------|------|----------|
| D-1：移除唯一性检查 | 已在 S1-FBR-2 完成（零散修复） | — |
| D-2：Per-item 删除 | 已在 S1-FBR-3 完成（零散修复） | — |
| D-3：Dock 大小迁移 | 将 create/update 改用 `get_dock_sizes()` SQL 而非文件夹扫描 | 30 |
| D-4：跨 dock 路径警告 | 当 dock B 的根在 dock A 的根内时显示警告横幅 | 40 |
| D-5：路径重叠检测 API | `GET /api/docks/:id/overlaps` 返回重叠的 dock | 50 |
| D-6：删除安全 UI | 确认对话框显示：待删除文件、共享路径、重叠警告 | 80 |

**依赖：** S1-FBR-2 和 S1-FBR-3 必须先完成。D-4/D-5/D-6 可并行。

---

### Comet E：Setup 向导全面修复

**范围：** 首次运行体验的完整改进。

| 工作项 | 描述 | 预估行数 |
|--------|------|----------|
| E-1：步骤校验 | 已在 S1-ONB-1 完成（零散修复） | — |
| E-2：进度指示器 | 视觉步骤进度含完成勾选 | 40 |
| E-3：平台凭证内联校验 | 允许 Next 前校验 token | 50 |
| E-4：跳过并稍后配置 | 允许跳过步骤并显示"稍后配置"横幅 | 30 |
| E-5：帮助文本扩展 | 每个字段的上下文帮助 | 20 |
| E-6：错误恢复 | 失败时：重试按钮 + 诊断信息 | 40 |

**依赖：** S1-ONB-1 和 S1-ONB-2 必须先完成。消费 Comet B WP-3 的 FormField。

---

### Comet F：通知中心 MVP

**范围：** 铃铛图标 + 抽屉 + 10 种持久通知类型。

| 工作项 | 描述 | 预估行数 |
|--------|------|----------|
| F-1：铃铛图标 + 徽章 | 顶栏铃铛含未读计数徽章 | 30 |
| F-2：通知抽屉 | 滑出抽屉含通知列表 | 100 |
| F-3：通知 store | Zustand store 含已读/未读状态 + 持久化 | 60 |
| F-4：10 种通知类型 | 同步失败、批量删除、license 变更、校验和不匹配、认证失败、磁盘低、速率限制、同步异常、计划同步完成、dock 大小异常 | 150 |
| F-5：后端事件发射 | SSE 端点用于实时通知推送 | 80 |
| F-6：通知操作按钮 | 重试同步、查看 dock、关闭 | 40 |

**依赖：** S1-ERR-1（toast 队列）必须先完成。F-5（SSE）与 Comet C-2 共享基础设施。

---

## 5. Sprint 3：高级功能

### EFF 延期项（11 项）

| ID | 条目 | 依赖 | 预估工作量 |
|----|------|------|------------|
| EFF-001 | Dashboard 活动流 | Comet A 路由结构 | 中 |
| EFF-002 | 侧边栏响应式折叠 | Comet B 布局间距 | 小 |
| EFF-007 | 键盘快捷键 | Comet A 路由结构 | 中 |
| EFF-010 | 拖拽分配 dock | Comet A DockCenterView | 中 |
| EFF-011 | 高级筛选组合 | Comet A SyncItemListView | 中 |
| EFF-012 | 导出同步任务历史 | 无 | 小 |
| EFF-014 | 每仓库同步计划 | Comet A 仓库详情 | 中 |
| EFF-016 | Dock 分组/文件夹 | Comet A DockCenterView | 大 |
| EFF-018 | 批量暂停/恢复 | Comet A SyncItemListView | 小 |
| EFF-019 | 同步任务优先队列 | 仅后端 | 大 |

### 其他高级

| 条目 | 描述 | 依赖 |
|------|------|------|
| 仓库详情后端 | `GET /api/repositories/:id` 含 license、description、default_branch | Comet A-4 |
| 通知中心 v2 | 已读/未读筛选、通知设置、邮件摘要 | Comet F |
| Settings 高级打磨 | 主题编辑器、数据生命周期、性能调优 | Comet A-3 |

---

## 6. 依赖图

```
Sprint 1（零散修复）
─────────────────────────────
S1-IA-1（路由交换）──────────────────┐
S1-ERR-1（toast 队列）────────────┐   │
S1-ERR-2（错误映射）──────────┐   │   │
S1-FBR-2（唯一性移除）───────┐  │   │   │
S1-FBR-3（per-item 删除）──┐  │  │   │   │
S1-VIS-1（pulse 动画）─────┼──┼──┼───┼───┤
S1-ONB-1（向导校验）───────┼──┼──┼───┼───┤
                            │  │  │   │   │
Sprint 2（Comet 变更）       ▼  ▼  ▼   ▼   ▼
─────────────────────────────
Comet B WP-3（共享组件）──────► Comet A（所有项）
Comet B WP-6（抽屉现代化）────► Comet A-4（仓库详情抽屉）
S1-ERR-1/2 ──► Comet C（所有项）
S1-FBR-2/3 ──► Comet D（D-3 至 D-6）
S1-ONB-1/2 ──► Comet E（E-2 至 E-6）
S1-ERR-1 ──► Comet F（所有项）
Comet C-2（SSE）──┬──► Comet F-5（通知 SSE）
                  └──► Comet C-5（磁盘空间实时）
```

---

## 7. 实施顺序汇总

### Sprint 1：第 1 周（22 项修复，并行）

**开发者 A：** S1-IA-1、S1-IA-2、S1-IA-3、S1-IA-4、S1-EFF-1、S1-EFF-5
**开发者 B：** S1-EFF-2、S1-EFF-3、S1-EFF-4、S1-ERR-1、S1-ERR-2、S1-ERR-3、S1-ERR-4
**开发者 C：** S1-FBR-1、S1-FBR-2、S1-FBR-3、S1-VIS-1、S1-VIS-2、S1-VIS-3、S1-VIS-4
**开发者 D：** S1-ONB-1、S1-ONB-2

交叉验收：A↔B，C↔D

### Sprint 2：第 2-4 周（6 个 Comet，并行含依赖）

**第 2 周：**
- Comet B：WP-3（共享组件）→ WP-2（主题 token）→ WP-1（图标）
- Comet D：D-3（大小迁移）、D-4（跨 dock 警告）
- Comet E：E-2（进度指示器）、E-3（凭证校验）

**第 3 周：**
- Comet A：A-5（URL 路由）→ A-1（DockCenterView）→ A-2（SyncItemListView）
- Comet B：WP-4（间距）→ WP-5（按钮）→ WP-6（抽屉）
- Comet C：C-1（API 分类）→ C-2（SSE）
- Comet D：D-5（重叠 API）→ D-6（删除安全 UI）

**第 4 周：**
- Comet A：A-3（Settings 重组）→ A-4（仓库详情抽屉）
- Comet B：WP-7 → WP-8 → WP-9 → WP-10
- Comet C：C-3 至 C-8
- Comet E：E-4 至 E-6
- Comet F：F-1 至 F-6

### Sprint 3：第 5 周及以后（高级功能，按需）

EFF 延期项、仓库详情后端、通知中心 v2、Settings 打磨。

---

## 8. 交叉引用：审计发现 → 修复映射

### 第一轮（设计一致性）发现

| 发现 ID | 类别 | 修复位置 | Sprint |
|---------|------|----------|--------|
| OVR-001 | Dashboard 孤立 | S1-IA-1 | 1 |
| OVR-002 | StorageStats 路由错误 | S1-IA-1 | 1 |
| OVR-003 | 缺少导航项 | S1-IA-2 | 1 |
| FOOL-001 | Dock 术语 | S1-IA-4 | 1 |
| FOOL-002 | "Program"标签名 | S1-IA-3 | 1 |
| AMB-001 | root_path 唯一性 | S1-FBR-2、Comet D | 1+2 |
| AMB-002 | Dock vs Storage Root | S1-IA-4 | 1 |
| USA-001 | 图标不一致 | Comet B WP-1 | 2 |
| USA-002 | 主题 token 缺口 | S1-VIS-1/4、Comet B WP-2 | 1+2 |
| USA-003 | 间距不一致 | Comet B WP-4 | 2 |
| JOUR-001 | Setup 向导校验 | S1-ONB-1、Comet E | 1+2 |
| JOUR-002 | 空状态文案 | S1-ONB-2 | 1 |
| INT-001 | 路由结构 | Comet A | 2 |
| INT-002 | URL 参数路由 | Comet A-5 | 2 |
| INT-003 | 面包屑一致性 | S1-IA-4 | 1 |
| INT-009 | 二级页面策略 | Comet A-4 | 2 |

### 第二轮（产品体验）发现

| 发现 ID | 类别 | 修复位置 | Sprint |
|---------|------|----------|--------|
| ONB-001 | 向导无校验 | S1-ONB-1 | 1 |
| ONB-002 | 无空状态引导 | S1-ONB-2 | 1 |
| ONB-003 | 跳过未配置 | Comet E-4 | 2 |
| IAM-001 | root_path 唯一性 | S1-FBR-2、Comet D | 1+2 |
| IAM-002 | 非空目录阻止 | S1-FBR-1 | 1 |
| IAM-003 | 删除级联 | S1-FBR-3、Comet D | 1+2 |
| FBR-001 | root_path 约束 | S1-FBR-2、Comet D | 1+2 |
| FBR-002 | 非空目录 | S1-FBR-1 | 1 |
| ERR-001 | 通用错误消息 | S1-ERR-2、Comet C-1 | 1+2 |
| ERR-002 | Toast 过短 | S1-ERR-3/4 | 1 |
| ERR-003 | 无认证引导 | Comet C-3 | 2 |
| ERR-004 | 无速率限制处理 | Comet C-4 | 2 |
| VIS-001 | 图标不一致 | Comet B WP-1 | 2 |
| VIS-002 | 间距不一致 | Comet B WP-4 | 2 |
| VIS-003 | 按钮不一致 | Comet B WP-5 | 2 |
| VIS-004 | 抽屉自定义 div | Comet B WP-6 | 2 |
| VIS-005 | 图表 tooltip 颜色 | S1-VIS-2 | 1 |
| EFF-001 | 无活动流 | Sprint 3 | 3 |
| EFF-002 | 无响应式侧边栏 | Sprint 3 | 3 |
| EFF-003 | 无深度链接 | Comet A-5 | 2 |
| EFF-004 | 无批量多选 | Sprint 3 | 3 |
| EFF-005 | 无自动刷新 | Sprint 3 | 3 |
| EFF-006 | 无筛选持久化 | Comet A-5 | 2 |
| EFF-007 | 无键盘快捷键 | Sprint 3 | 3 |
| EFF-008 | 按钮杂乱 | Comet B WP-5 | 2 |
| EFF-009 | 无复制克隆 URL | S1-EFF-5 | 1 |
| EFF-010 | 无拖拽 | Sprint 3 | 3 |
| EFF-011 | 无高级筛选 | Sprint 3 | 3 |
| EFF-012 | 无导出历史 | Sprint 3 | 3 |
| EFF-013 | 无同步预览 | **放弃**（与镜像自动化理念冲突） | — |
| EFF-014 | 无每仓库计划 | Sprint 3 | 3 |
| EFF-015 | 无 React.memo | S1-EFF-3/4 | 1 |
| EFF-016 | 无 dock 分组 | Sprint 3 | 3 |
| EFF-017 | "Sync All"误导 | S1-EFF-1 | 1 |
| EFF-018 | 无批量暂停 | Sprint 3 | 3 |
| EFF-019 | 无优先队列 | Sprint 3 | 3 |
| EFF-020 | 无频率校验 | S1-EFF-2 | 1 |

---

## 9. 工作量估算

| Sprint | 条目数 | 预估行数 | 预估周期 |
|--------|--------|----------|----------|
| Sprint 1 | 22 项修复 | ~150 | 1 周 |
| Sprint 2 | 6 个 Comet（36 个工作项） | ~2,400 | 3 周 |
| Sprint 3 | 15 个延期项 | ~1,500 | 2-3 周 |
| **合计** | **73 项** | **~4,050** | **6-7 周** |

---

## 10. 风险评估

| 风险 | 缓解措施 |
|------|----------|
| Comet A 与 B 依赖死锁 | 先启动 B WP-3（共享组件），A 从不需要共享组件的路由结构开始 |
| root_path 松弛导致数据丢失 | 先做 S1-FBR-3 per-item 删除；Comet D-6 删除安全 UI 先于允许重叠路径 |
| Settings 重组破坏现有配置 | 保留所有现有字段，仅重组标签/区域；为存储的标签索引添加迁移 |
| SSE 基础设施在 C-2 和 F-5 间共享 | 先构建 SSE 作为共享工具，两个 Comet 消费它 |
| Setup 向导变更破坏现有流程 | E-4（跳过并稍后配置）提供逃生通道；现有向导路径保持可用 |
