# Outcome

修复 UX 审计报告 Sprint 1 中的 4 个 P0 交叉热点问题，涵盖设置页宽度与布局、渡口 tab 视觉分离、添加入口补全、空状态操作引导。通过 Supervisor Change 拆分为 4 个独立子任务，使用 subagent 并行开发。

# Scope

## Source coverage

来源文档（用户提供本地路径）：

`D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\RepoHarbor-UX-Audit-fix-v0.6.0-20260923.md` — 120 条审计发现，10 个交叉热点，Sprint 1 包含 4 个 Change

### Sprint 1 来源条目覆盖映射

| 来源条目与位置 | 读取状态 | 需要保留的内容 | Spec 位置 | 验收 ID | 覆盖状态 | 理由或替代关系 |
| --- | --- | --- | --- | --- | --- | --- |
| S1: 审计报告 §Sprint 1 Change 1 (INT-001, INT-005, VIS-001, VIS-002, VIS-010, VIS-016, VIS-012) | complete | 设置页双重 maxWidth 约束、响应式宽度、PageContainer 组件、去除双重 padding、Card hover 禁用、搜索与 tab 布局碎片化 | specs/settings-width-layout/spec.md | A1-A7 | covered | 当前有效需求 |
| S2: 审计报告 §Sprint 1 Change 2 (INT-002, VIS-003, VIS-004, VIS-014, IAM-008, IAM-019) | complete | 渡口 tab 添加表单折叠、视觉分离、SortableDockList Card 样式、渡口名称 typography 层次、Settings tab 命名 | specs/settings-docks-visual/spec.md | A8-A13 | covered | 当前有效需求 |
| S3: 审计报告 §Sprint 1 Change 3 (IAM-001, IAM-003, IAM-017, JOUR-001, JOUR-002, JOUR-009, ONB-008) | complete | /docks 页面添加渡口按钮、inline 创建 modal、/sync-items 添加同步项按钮、侧边栏 DockList 添加入口 | specs/add-entry-points/spec.md | A14-A20 | covered | 当前有效需求 |
| S4: 审计报告 §Sprint 1 Change 4 (ONB-008, ONB-009, ONB-017, JOUR-005, JOUR-006, INT-016, VIS-007) | complete | EmptyState 组件增强、SyncItemManagementView 空状态 action、TaskHistoryView 空状态描述、RepoTable 使用 EmptyState、DockCenterView 同步项空状态 action | specs/empty-state-guidance/spec.md | A21-A27 | covered | 当前有效需求 |
| S5: 审计报告 §用户反馈 1 (设置页内容窄) | complete | 设置页 maxWidth 800+600 双重约束、按钮变形 | specs/settings-width-layout/spec.md | A1, A5 | covered | 与 S1 重叠，合并处理 |
| S6: 审计报告 §用户反馈 2 (渡口 tab 表单) | complete | 添加表单始终展开、无视觉分离 | specs/settings-docks-visual/spec.md | A8, A9 | covered | 与 S2 重叠，合并处理 |
| S7: 审计报告 §用户反馈 4 (没有添加渡口入口) | complete | /docks 无添加按钮、空状态跳转 Settings | specs/add-entry-points/spec.md | A14, A15 | covered | 与 S3 重叠，合并处理 |
| S8: 审计报告 §用户反馈 6 (同步项管理页缺少添加入口) | complete | /sync-items 无添加按钮、空状态无 action | specs/add-entry-points/spec.md, specs/empty-state-guidance/spec.md | A18, A21 | covered | 与 S3/S4 重叠，合并处理 |

### 子任务划分

| 子任务 | 名称 | 依赖 | 覆盖验收项 |
| --- | --- | --- | --- |
| Change 1 | settings-width-layout | 无 | A1-A7 |
| Change 2 | settings-docks-visual | 无 | A8-A13 |
| Change 3 | add-entry-points | 无 | A14-A20 |
| Change 4 | empty-state-guidance | 无 | A21-A27 |

# Non-goals

- Sprint 2 及后续 Sprint 的内容不在本次范围内
- AddSyncItemModal 重构（Sprint 2 Change 5）
- FolderPickerModal 改造（Sprint 2 Change 6）
- 侧边栏折叠增强（Sprint 2 Change 7）
- 跨实体导航补全（Sprint 2 Change 8）
- 渡口管理架构统一迁移（Sprint 2 Change 9）— 本次仅在 Settings 内做视觉分离，不迁移 CRUD
- MUI 标准组件对齐（Sprint 3 Change 10）
- 向导引导增强（Sprint 3 Change 11）
- 后端 API 新增（如 fs/drives 端点）

# Acceptance examples

- A1: 创建共享 PageContainer 组件 (frontend/src/components/shared/PageContainer.tsx)，提供响应式 maxWidth、统一 padding 和 mx auto。SettingsView 和 DashboardView 使用 PageContainer 替代各自的 Box 容器。
- A2: SettingsView 外层 Box maxWidth 800 移除，替换为 PageContainer。所有 tab panel 内层 maxWidth 600 移除。
- A3: SettingsView 双重 padding (外层 Box p 3 + CardContent padding) 优化为单一 padding 层级。
- A4: SettingsView 搜索字段和 tab 栏统一在 PageContainer 内，消除布局碎片化（4 个独立 Box 不同 padding 的问题）。
- A5: SettingsView Advanced tab 的保存并重启按钮行跨满宽 (gridColumn 1 / -1)，不再被挤压。
- A6: DashboardView 的 maxWidth 1200 替换为 PageContainer。
- A7: 主题 Card hover 效果 (transform translateY -1px) 在 SettingsView 表单页禁用，避免表单 jitter。
- A8: Settings Docks tab 的添加编辑表单默认折叠，点击添加渡口按钮展开。展开时使用独立 Card 和不同背景色 (bgcolor action hover)。
- A9: SortableDockList 条目从 borderBottom Box 改为 Card 样式，与 docks 页面的渡口卡片视觉一致。
- A10: 渡口名称 typography 从 variant h5 改为 variant h6，section 标题保留 variant h5，建立排版层次。
- A11: Settings Docks tab 的 SortableDockList 和添加表单之间有清晰的视觉间距和分隔。
- A12: Settings tab 命名 Docks 保持不变（架构迁移是 Sprint 2 的范围），但添加表单折叠后减少混淆。
- A13: 折叠表单的展开折叠状态在当前会话内保持一致。
- A14: DockListView 工具栏添加持久的添加渡口按钮，点击打开 inline 创建 modal（类似 RepositoryModal），不再跳转到 settings。
- A15: 创建 DockFormModal 组件 (frontend/src/components/DockFormModal.tsx)，包含渡口名称、根路径（带 FolderPickerModal）、命名策略（带预览）、分组名称字段，复用 SettingsView 中的渡口创建逻辑。
- A16: DockListView 空状态的添加渡口按钮改为打开 DockFormModal，不再 navigate 到 settings。
- A17: 侧边栏 DockList 有渡口时，在区头添加加号按钮打开 DockFormModal。
- A18: SyncItemManagementView 添加添加同步项按钮，打开 AddSyncItemModal（当前版本使用已有 repoId 上下文或导航到 repositories 选择仓库）。
- A19: SyncItemManagementView 空状态的 EmptyState 添加 action 按钮导航到 repositories（因为当前 AddSyncItemModal 需要 repoId）。
- A20: DockFormModal 创建成功后刷新渡口列表并显示成功 toast。
- A21: EmptyState 组件增强：添加可选 illustration prop（大装饰图标，默认 64px），增加 maxWidth prop 控制最大宽度，间距优化（图标与标题 gap 2，标题与描述 gap 1）。
- A22: SyncItemManagementView 空状态使用增强后的 EmptyState，添加图标 (SyncOutlined)、描述和 action 按钮（导航到 repositories）。
- A23: TaskHistoryView 空状态使用增强后的 EmptyState，添加图标 (HistoryOutlined)、描述（解释任务是同步时自动生成的）和 action 按钮（导航到 repositories）。
- A24: RepoTable 空状态从 inline Box 替换为 EmptyState 组件，添加图标 (FolderOffOutlined) 和描述。
- A25: DockCenterView 同步项空状态从 inline Box 替换为 EmptyState 组件，添加图标和添加同步项 action 按钮。
- A26: DockCenterView 同步项空状态的 action 按钮触发 showAddSyncItem（打开 AddSyncItemModal）。
- A27: DashboardView 空状态已完整（有图标、标题、描述、action），保持不变作为参考标准。

# Constraints and invariants

- 所有修改仅限前端代码 (`frontend/src/`)
- 不修改后端 API 或 Rust 代码
- 保持现有 i18n 双语支持（en + zh-CN），新增 i18n key 需同时添加两种语言
- 保持 MUI 组件库一致性，不引入新的第三方 UI 库
- 前端构建必须通过：`cd frontend && npm run build`
- 前端测试必须通过：`cd frontend && npm test`
- 不直接在 main 分支提交；所有变更通过 fix/ux-audit-sprint 分支
- 使用 Squash 合并
- 提交和推送前 fetch 远程更新，将 main 合入 change 分支
- 子任务使用独立 worktree 隔离开发
- 提交消息遵循 `<type>(<scope>): <subject>` 格式，英文，imperative mood

# Decisions

- D1: 采用 Supervisor Change 拆分为 4 个子任务，因为 4 个 Change 相互独立、可并行实现和验证
- D2: 推进方式为多会话协作（用户明确要求"用 subagent 开发"），当前会话负责统筹，子任务由 subagent 执行
- D3: 公共分支名称为 `fix/ux-audit-sprint`，基于 main 创建，用于所有 Sprint 的并行处理
- D4: Change 1 创建 PageContainer 共享组件，统一所有页面的 maxWidth 标准
- D5: Change 2 仅做视觉分离和表单折叠，不迁移 CRUD 到 /docks（架构迁移是 Sprint 2 的范围）
- D6: Change 3 创建 DockFormModal inline modal，复用 SettingsView 中的渡口创建逻辑
- D7: Change 4 增强 EmptyState 组件而非创建新组件，保持向后兼容
- D8: 子任务间无依赖，可全部并行启动

# Open questions

无阻塞问题。所有需求来自审计报告，范围明确。

# Verification expectations

- 前端构建通过：`cd frontend && npm run build`
- 前端测试通过：`cd frontend && npm test`
- 各验收项可通过代码审查和前端构建验证
- PageContainer 组件被 SettingsView 和 DashboardView 使用
- DockFormModal 组件可独立创建渡口
- EmptyState 组件增强后向后兼容（现有调用不受影响）
- 所有新增 i18n key 同时包含 en 和 zh-CN

# Post-verification fixes

- FolderPickerModal native picker removal (2026-09-28): After Sprint 1 verification, user reported that `tryNativePicker()` causes C drive lock and browser permission popup. Fix applied on `fix/ux-audit-sprint` branch: removed `showDirectoryPicker()` call, simplified to pure custom modal. See `docs/superpowers/specs/2026-09-28-folder-picker-modal-fix-design.md`. This fix is outside Sprint 1 scope but applied to the shared branch. Sprint 2 Change 6 spec updated accordingly.
