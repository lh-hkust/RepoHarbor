# 目标

升级 DockCenterView 的管理能力，使其具备完整的加载状态、乐观 UI 更新、交互修复和批量操作功能。解决审计报告中 48 个发现（FBR/INT/IAM/DNR/BAT/VIS 六个维度），覆盖三个任务层：基础层（加载/反馈/导航）、交互修复层（图标/布局/控件规范化）、批量操作层（复选框选择/上下文工具栏/批量模态框）。

# 范围

## Source coverage

来源文件：`dock-management-audit-report.md` WS-3 章节（行 1208-1258），含 35 个步骤（3-A~3-II）和 48 个审计发现。

| 来源条目与位置 | 读取状态 | 需要保留的内容 | Spec 位置 | 验收 ID | 覆盖状态 | 理由或替代关系 |
|---|---|---|---|---|---|---|
| 3-A: DockCenterView 添加加载状态（FBR-001） | complete | 加载骨架/旋转器，区分空状态 | specs/dock-center-view/spec.md §加载状态 | A1 | covered | 当前有效需求 |
| 3-B: stop/pause/resume 添加乐观 UI 更新（FBR-002） | complete | 乐观 UI 更新，失败回滚 | specs/dock-center-view/spec.md §乐观UI | A2 | covered | 当前有效需求 |
| 3-C: 删除 sync item toast 修正为 itemDeleted（FBR-003） | complete | toast 消息键修正 | specs/dock-center-view/spec.md §删除反馈 | A3 | covered | 当前有效需求 |
| 3-D: 同步进度芯片显示本地化阶段名称（FBR-006） | complete | 进度芯片本地化 | specs/dock-center-view/spec.md §进度显示 | A4 | covered | 当前有效需求 |
| 3-E: 移动按钮添加 loading 状态（FBR-013） | complete | 移动按钮 loading | specs/dock-center-view/spec.md §移动操作 | A5 | covered | 当前有效需求 |
| 3-F: REST 轮询槽耗尽时显示警告 toast（FBR-009） | complete | 轮询槽耗尽警告 | specs/dock-center-view/spec.md §轮询警告 | A6 | covered | 当前有效需求 |
| 3-G: sync item 数据添加"最后刷新"时间戳 + 手动刷新按钮（FBR-018） | complete | 最后刷新时间戳和手动刷新 | specs/dock-center-view/spec.md §刷新控制 | A7 | covered | 当前有效需求 |
| 3-H: 两阶段同步显示中间阶段反馈（FBR-016） | complete | 两阶段同步中间反馈 | specs/dock-center-view/spec.md §两阶段同步 | A8 | covered | 当前有效需求 |
| 3-I: 同步异常 toast 包含异常类型和描述（FBR-017） | complete | 异常 toast 详情 | specs/dock-center-view/spec.md §异常反馈 | A9 | covered | 当前有效需求 |
| 3-J: "Add Sync Item" 改为两步流程（IAM-009, INT-018） | complete | 先选 repo 再配置 | specs/dock-center-view/spec.md §添加同步项 | A10 | covered | 当前有效需求 |
| 3-K: 返回按钮改为 navigate(-1) 或导航到 /docks（IAM-013, INT-009） | complete | 返回按钮导航修正 | specs/dock-center-view/spec.md §导航控制 | A11 | covered | 当前有效需求 |
| 3-L: 页面标题添加面包屑（IAM-020, IAM-005） | complete | 面包屑"渡口 / [分组] / [渡口名]" | specs/dock-center-view/spec.md §面包屑 | A12 | covered | IAM-005 实体层次可视化 |
| 3-M: 添加紧凑信息栏（DNR-005, DNR-012） | complete | 命名策略预览、存储大小、sync item 计数、调度器状态 | specs/dock-center-view/spec.md §信息栏 | A13 | covered | 当前有效需求 |
| 3-N: 存储统计标注"文件夹大小" vs "同步内容大小"（DNR-005） | complete | 存储统计标注 | specs/dock-center-view/spec.md §存储标注 | A14 | covered | 当前有效需求 |
| 3-O: repo 级操作显示影响的 sync items 计数（IAM-016） | complete | repo 级操作影响计数 | specs/dock-center-view/spec.md §仓库操作计数 | A15 | covered | 当前有效需求 |
| 3-P: RepoRow 删除图标改为 DeleteOutline（INT-001, VIS-006） | complete | DeleteOutline 图标 | specs/dock-center-view/spec.md §仓库行交互 | A16 | covered | 当前有效需求 |
| 3-Q: RepoRow 添加悬停背景（INT-011） | complete | 悬停背景色 | specs/dock-center-view/spec.md §仓库行交互 | A17 | covered | 当前有效需求 |
| 3-R: InteractivePath 普通点击改为打开文件夹（INT-002） | complete | 普通点击打开，单独复制按钮 | specs/dock-center-view/spec.md §交互路径 | A18 | covered | 当前有效需求 |
| 3-S: InteractiveUrl 与 InteractivePath 交互模式对齐（INT-003） | complete | 交互模式对齐 | specs/dock-center-view/spec.md §交互URL | A19 | covered | 当前有效需求 |
| 3-T: 排序控件改为 TableSortLabel（INT-004, VIS-018） | complete | TableSortLabel | specs/dock-center-view/spec.md §排序控件 | A20 | covered | 当前有效需求 |
| 3-U: 大小范围过滤改为 Select 或 Chip（INT-005） | complete | Select/Chip 过滤 | specs/dock-center-view/spec.md §过滤控件 | A21 | covered | 当前有效需求 |
| 3-V: SyncItemRow 按钮添加 flexWrap（INT-006, VIS-012） | complete | flexWrap 或溢出菜单 | specs/dock-center-view/spec.md §同步项行布局 | A22 | covered | 当前有效需求 |
| 3-W: 移动菜单原生 radio 替换为 MUI Radio（INT-007, VIS-004） | complete | MUI Radio | specs/dock-center-view/spec.md §移动菜单 | A23 | covered | 当前有效需求 |
| 3-X: 移动菜单改为 MUI Popover（INT-013, IAM-017） | complete | MUI Popover | specs/dock-center-view/spec.md §移动菜单 | A24 | covered | IAM-017 移动功能一致性 |
| 3-Y: 行点击连接到有意义操作或移除（INT-017） | complete | 行点击行为修正 | specs/dock-center-view/spec.md §行点击行为 | A25 | covered | 当前有效需求 |
| 3-Z: RepoTable 添加复选框列 + selectedRepoIds 状态（BAT-011） | complete | 仓库复选框选择 | specs/dock-center-view/spec.md §批量选择 | A26 | covered | 当前有效需求 |
| 3-AA: SyncItemRow 添加复选框 + selectedSyncItemIds 状态（BAT-011） | complete | 同步项复选框选择 | specs/dock-center-view/spec.md §批量选择 | A27 | covered | 当前有效需求 |
| 3-BB: 选中时显示上下文工具栏（BAT-011, BAT-012, BAT-008, BAT-009） | complete | 仓库：移除/删除/同步/暂停/恢复；同步项：暂停/恢复/移动/删除/同步 | specs/dock-center-view/spec.md §上下文工具栏 | A28 | covered | BAT-008 批量同步、BAT-009 批量移动 |
| 3-CC: 实现"停止全部"按钮（BAT-006） | complete | 遍历 activeTaskIds 调用 cancelTask | specs/dock-center-view/spec.md §停止全部 | A29 | covered | 当前有效需求 |
| 3-DD: 实现"从渡口移除" vs "删除仓库"（BAT-004, BAT-012） | complete | 移除 vs 删除两个操作 | specs/dock-center-view/spec.md §仓库移除删除 | A30 | covered | 当前有效需求 |
| 3-EE: 新增 BatchAddReposModal（BAT-001, BAT-002, BAT-003） | complete | 多行 URL、预览表、进度、source 默认 | specs/dock-center-view/spec.md §批量添加仓库 | A31 | covered | 当前有效需求 |
| 3-FF: 新增 BatchDeleteConfirmModal（BAT-005, BAT-013, VIS-013） | complete | 并行预览、聚合摘要、运行中任务阻止 | specs/dock-center-view/spec.md §批量删除确认 | A32 | covered | VIS-013 加载状态一致性 |
| 3-GG: 新增 BatchProgressDialog（BAT-015） | complete | 可复用进度条、失败列表、重试 | specs/dock-center-view/spec.md §批量进度对话框 | A33 | covered | 当前有效需求 |
| 3-HH: 批量暂停/恢复复用 SyncItemManagementView 模式（BAT-007） | complete | 复用 handleBatchAction 模式 | specs/dock-center-view/spec.md §批量暂停恢复 | A34 | covered | 当前有效需求 |
| 3-II: 新增 BatchEditPropertiesModal（BAT-014） | complete | 频率、优先级、代理——仅修改填写字段 | specs/dock-center-view/spec.md §批量编辑属性 | A35 | covered | 当前有效需求 |
| FBR-007: 侧边栏调度器切换无成功/错误反馈 | complete | — | — | — | background | 修复在 WS-4 步骤 4-H，WS-3 需了解上下文 |
| FBR-008: 拖放到侧边栏 dock 错误时静默失败 | complete | — | — | — | background | 修复在 WS-4 步骤 4-K，WS-3 需了解上下文 |
| FBR-019: NotificationContext 轮询错误时静默丢弃任务 | complete | — | — | — | background | 修复在 WS-4 步骤 4-EE，WS-3 需了解上下文 |
| BAT-010: API 设计——前端顺序调用 vs 后端批量端点 | complete | — | — | — | background | 决策项：阶段 1 使用 Promise.all 模式，见 Decisions |

# 非目标

- 后端 API 变更（WS-1 已冻结 API 契约）
- 侧边栏/导航架构（WS-4 负责）
- 新增后端批量端点（阶段 2，如需要再添加）
- 调度器逻辑变更
- SyncItemManagementView 重构（仅复用其批量操作模式）
- FBR-007/FBR-008/FBR-019 的修复（属于 WS-4 范围）

# 验收示例

- A1: 打开 DockCenterView 时，数据加载期间显示骨架屏或旋转器；无数据时显示空状态提示，而非空白页面
- A2: 点击 stop/pause/resume 后，UI 立即反映状态变化（乐观更新）；操作失败时回滚到原状态并显示 toast
- A3: 删除 sync item 后，toast 显示正确的 `itemDeleted` 消息（非 `itemUpdated`）
- A4: 同步进度芯片显示本地化的阶段名称（如"预览中"、"同步中"、"完成"）
- A5: 点击移动按钮后，按钮显示 loading 状态，直到操作完成
- A6: 当 REST 轮询槽耗尽时，显示警告 toast 提示用户部分任务进度可能无法实时更新
- A7: 每个 sync item 显示"最后刷新"时间戳；提供手动刷新按钮
- A8: 两阶段同步流程中，preview 阶段和 execute 阶段分别显示中间反馈
- A9: 同步异常时，toast 包含异常类型和描述信息
- A10: "Add Sync Item" 按钮点击后，先弹出 repo 选择步骤，再进入配置
- A11: 返回按钮点击后导航到 `/docks` 或浏览器历史上一页
- A12: 页面标题区域显示面包屑"渡口 / [分组] / [渡口名]"
- A13: 页面显示紧凑信息栏，包含命名策略预览、存储大小、sync item 计数、调度器状态
- A14: 存储统计区分标注"文件夹大小"和"同步内容大小"
- A15: repo 级操作（如删除仓库）显示将影响的 sync items 计数
- A16: RepoRow 删除按钮使用 `DeleteOutline` 图标（非 `CloseIcon`）
- A17: RepoRow 悬停时显示背景色
- A18: InteractivePath 普通点击打开文件夹，提供单独的复制按钮
- A19: InteractiveUrl 交互模式与 InteractivePath 对齐
- A20: 排序控件使用 MUI `TableSortLabel`
- A21: 大小范围过滤使用 MUI `Select` 或 `Chip`
- A22: SyncItemRow 按钮容器使用 `flexWrap` 或溢出菜单，窄屏不溢出
- A23: 移动菜单使用 MUI `Radio`（非原生 HTML radio）
- A24: 移动菜单使用 MUI `Popover`（内置点击外部关闭）
- A25: 行点击展开内联详情面板（repo 元数据、sync item 频率/优先级/路径），选择仅通过复选框
- A26: RepoTable 每行添加复选框列，选中状态存储在 `selectedRepoIds`
- A27: SyncItemRow 添加复选框，选中状态存储在 `selectedSyncItemIds`
- A28: 选中项时显示上下文工具栏（仓库：移除/删除/同步/暂停/恢复；同步项：暂停/恢复/移动/删除/同步）
- A29: "停止全部"按钮遍历 activeTaskIds 调用 cancelTask
- A30: "从渡口移除"和"删除仓库"是两个独立操作，分别确认
- A31: BatchAddReposModal 支持多行 URL 输入、预览表、进度显示、source 默认值
- A32: BatchDeleteConfirmModal 并行预览、聚合摘要、运行中任务阻止删除
- A33: BatchProgressDialog 提供可复用进度条、失败列表、重试功能
- A34: 批量暂停/恢复复用 SyncItemManagementView 的 handleBatchAction 模式
- A35: BatchEditPropertiesModal 支持频率、优先级、代理编辑，仅修改填写字段

# 约束与不变量

- 必须使用 MUI 组件库（Radio, Popover, TableSortLabel, Select, Chip, CircularProgress, Checkbox）
- 必须使用 `ConfigContext.updateSyncItemState` 进行乐观 UI 更新
- 必须使用 `NotificationContext.acquirePollSlot`/`releasePollSlot` 管理轮询槽
- 必须使用 `logger` 工具（`frontend/src/utils/logger.ts`），不使用 `console.*`
- 必须使用 toast 通知，不使用 `alert()`
- 批量操作使用 `Promise.all` 遍历单 item API（阶段 1 决策）
- 前端构建必须通过：`cd frontend && npm run build`
- 前端测试必须通过：`cd frontend && npm test`
- 不修改后端 API 或数据库 schema
- 不修改 `SyncItemManagementView.tsx`（仅复用其模式）
- i18n 键必须添加到 `frontend/src/i18n.ts` 的 en 和 zh-CN 两个语言
- 依赖 WS-1 API 契约冻结（批量操作 API、路径冲突检测 API 可用）
- WS-4 依赖本 change 的 DockCenterView 结构稳定（步骤 3-A~3-K 完成后）

# 决策

- D1: 批量操作使用 `Promise.all` 并发调用单 item API（BAT-010 阶段 1），不新增后端批量端点。配合逐项 `.then()` 回调更新 BatchProgressDialog 进度；失败项通过 `Promise.allSettled` 结果识别并支持重试
- D2: DockCenterView 重构为使用 `useSyncItemOperations` Hook，移除内联的 ~300 行重复逻辑
- D3: InteractivePath 普通点击打开文件夹，单独复制按钮；InteractiveUrl 对齐此模式
- D4: 新增组件：BatchToolbar, BatchAddReposModal, BatchDeleteConfirmModal, BatchProgressDialog, BatchEditPropertiesModal
- D5: 移动菜单从内联 Box 改为 MUI Popover，radio 从原生 HTML 改为 MUI Radio
- D6: FBR-007/FBR-008/FBR-019 修复属于 WS-4 范围，本 change 仅需了解上下文

# 待解决问题

（无阻塞问题。所有需求来自审计报告 WS-3 章节，已完整读取并映射。）

# 验证预期

- `cd frontend && npm run build` 通过，无 TypeScript 或构建错误
- `cd frontend && npm test` 通过，无测试失败
- 浏览器手动验证：加载状态、乐观 UI、toast 修正、批量操作流程
- 验收项 A1-A35 全部通过
