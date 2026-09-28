# Outcome

修复 UX 审计报告 Sprint 2 中的 5 个 P1 交叉热点问题，涵盖 AddSyncItemModal 重构、FolderPickerModal 改造、侧边栏折叠增强、跨实体导航补全、渡口管理架构统一。通过 Supervisor Change 拆分为 5 个子任务，使用 subagent 并行开发。

# Scope

## Source coverage

来源文档（用户提供本地路径）：

`D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\RepoHarbor-UX-Audit-fix-v0.6.0-20260923.md` — 120 条审计发现，10 个交叉热点，Sprint 2 包含 5 个 Change

### Sprint 2 来源条目覆盖映射

| 来源条目与位置 | 读取状态 | 需要保留的内容 | Spec 位置 | 验收 ID | 覆盖状态 | 理由或替代关系 |
| --- | --- | --- | --- | --- | --- | --- |
| S1: 审计报告 §Sprint 2 Change 5 (JOUR-003, JOUR-004, OVR-004~OVR-011) | complete | AddSyncItemModal 仓库选择器、渡口选择器始终显示、编辑模式 item type 可改、proxy/mirror/exclude_patterns/local_path_override 字段补全、同步频率预设、优先级刻度统一 | specs/add-sync-item-modal/spec.md | A1-A11 | covered | 当前有效需求 |
| S2: 审计报告 §Sprint 2 Change 6 (ONB-001, ONB-002, OVR-001~OVR-003, OVR-017) | complete | FolderPickerModal 移除原生目录选择器、后端 drives API、驱动器列表动态化、system-browse 路径限制放宽、SetupWizard 路径分隔符修复 | specs/folder-picker-modal/spec.md | A12-A16 | covered | 当前有效需求 |
| S3: 审计报告 §Sprint 2 Change 7 (INT-003, INT-004, INT-019, VIS-019) | complete | 侧边栏大屏折叠开关、localStorage 持久化、折叠后底部按钮图标统一、调度器 Switch Tooltip、布局优化 | specs/sidebar-collapse/spec.md | A17-A21 | covered | 当前有效需求 |
| S4: 审计报告 §Sprint 2 Change 8 (JOUR-007, JOUR-008, JOUR-011, JOUR-018~JOUR-020, IAM-006, IAM-010) | complete | TaskHistoryView repo_name 可点击、filter 参数读取、RepositoryView dock_names 可点击、任务行可点击、StorageStatsView 管理渡口链接、DockCenterView 返回按钮确定性链接、查看全部仓库链接 | specs/cross-entity-nav/spec.md | A22-A28 | covered | 当前有效需求 |
| S5: 审计报告 §Sprint 2 Change 9 (IAM-002, IAM-008, IAM-013, IAM-019, JOUR-009) | complete | 渡口 CRUD 从 Settings 迁移到 /docks、Settings > Docks 仅保留配置项、调度器开关统一位置、SortableDockList 移除 | specs/dock-mgmt-unification/spec.md | A29-A34 | covered | 当前有效需求 |
| S6: 审计报告 §用户反馈 3 (FolderPickerModal 驱动器写死 A-Z) | complete | 硬编码 26 个字母、无后端 API、showDirectoryPicker 移除 | specs/folder-picker-modal/spec.md | A12, A13, A14 | covered | 与 S2 重叠，合并处理 |
| S7: 审计报告 §用户反馈 5 (渡口管理与设置-渡口 tab 关系) | complete | /docks 和 /settings/docks 能力重叠、Settings 应仅含配置 | specs/dock-mgmt-unification/spec.md | A29, A30 | covered | 与 S5 重叠，合并处理 |
| S8: 审计报告 §用户反馈 7 (侧边栏折叠/展开) | complete | 大屏无折叠开关、折叠后底部按钮拥挤、语言切换显示文字、状态不持久化 | specs/sidebar-collapse/spec.md | A17, A19, A20, A21 | covered | 与 S3 重叠，合并处理 |

### 子任务划分

| 子任务 | 名称 | 依赖 | 覆盖验收项 |
| --- | --- | --- | --- |
| Change 5 | add-sync-item-modal | 无 | A1-A11 |
| Change 6 | folder-picker-modal | 无 | A12-A16 |
| Change 7 | sidebar-collapse | 无 | A17-A21 |
| Change 8 | cross-entity-nav | 无 | A22-A28 |
| Change 9 | dock-mgmt-unification | sidebar-collapse, cross-entity-nav | A29-A34 |

# Non-goals

- Sprint 3 及后续 Sprint 的内容不在本次范围内
- MUI 标准组件对齐（Sprint 3 Change 10）— Unicode 箭头替换、HTML input 替换等
- 向导引导增强（Sprint 3 Change 11）— 命名策略移除、向导关闭按钮、SyncItem 概念解释等
- 设置项灵活性增强（Sprint 3 Change 12）— 最大并发/超时自由输入、LLM 设置启用等
- 视觉一致性打磨（Sprint 4 Change 13）
- 文档对齐（Sprint 4 Change 14）
- 仓库独立详情页路由（IAM-014）— Sprint 3 范围
- 嵌套路由 /docks/:dockId/sync-items（IAM-012, IAM-016）— Sprint 3 范围
- 侧边栏导航分组或树形结构（IAM-005）— Sprint 3 范围

# Acceptance examples

- A1: AddSyncItemModal 添加仓库 Autocomplete 选择器作为第一个字段，repoId 从必填 prop 变为可选。当从仓库抽屉打开时预选仓库，从 /sync-items 打开时允许独立选择。
- A2: AddSyncItemModal 始终显示渡口选择器，预选 defaultDockId 但允许修改。移除 showDockSelector = !defaultDockId && !isEdit 的隐藏逻辑。
- A3: AddSyncItemModal 编辑模式允许修改 item type（source/release），修改时弹出确认对话框提示将丢失当前类型相关配置。
- A4: AddSyncItemModal 添加 per-item proxy 字段（TextField），预填 dock 的 default_proxy 值。
- A5: AddSyncItemModal 为 source 类型添加 exclude_patterns 字段，使用 chip 输入模式（从多行文本改为 chip）。
- A6: AddSyncItemModal 为 source 类型添加"镜像模式 (bare clone)"复选框，对应 SyncItem.mirror 字段。
- A7: AddSyncItemModal 添加可选"自定义本地路径"字段（local_path_override），为空时使用命名策略生成的路径。
- A8: AddSyncItemModal 同步频率替换为预设下拉（每小时/每6小时/每天/每周）+ "自定义 cron"选项，统一 BatchEditPropertiesModal 的预设值格式。
- A9: AddSyncItemModal 和 BatchEditPropertiesModal 优先级刻度统一为 0-3（Normal/High/Medium/Low），BatchEditPropertiesModal 从 1-5 迁移到 0-3。
- A10: ItemPatch 类型添加 mirror 和 local_path_override 字段，确保前端类型与后端 PATCH 接口一致。
- A11: SyncItemManagementView 的"添加同步项"按钮（Sprint 1 已添加）打开增强后的 AddSyncItemModal，可独立选择仓库和渡口创建同步项。
- A12: FolderPickerModal 移除原生 showDirectoryPicker() 调用，纯用自建 modal 模式。调用方（DockFormModal、SettingsView、SetupWizard）调用方式不变。
- A13: 后端新增 GET /api/fs/drives 端点，返回实际可用驱动器列表（盘符 + 可用空间），用于 FolderPickerModal 驱动器列表。
- A14: FolderPickerModal 使用 GET /api/fs/drives 返回的实际驱动器列表替代硬编码 A-Z。
- A15: system-browse API 在设置/向导场景（无 dock 上下文或 FolderPickerModal 用于 dock 路径选择时）允许浏览文件系统任意路径，不受已有 dock root 限制。
- A16: SetupWizard 路径分隔符使用 navigator.userAgentData?.platform（fallback navigator.platform）确定而非硬编码 `\\`，Linux/macOS 使用 `/`。
- A17: 侧边栏大屏 (lg+) 添加手动折叠/展开开关（ChevronLeft/Right 按钮），折叠状态对所有屏幕尺寸可用。
- A18: 折叠状态持久化到 localStorage，页面刷新后恢复。
- A19: 折叠后底部按钮统一为图标+Tooltip，但语言切换保留"中"/"EN"文字（不改为图标），避免丢失当前语言状态信息。
- A20: 折叠时调度器 Switch 的 Tooltip 改为明确操作描述（如"启用/禁用调度器"），或用图标替代裸 Switch。
- A21: 折叠时底部按钮布局优化，减少 64px 宽内的拥挤感。调度器 Switch 改为状态色圆点（绿色=启用、灰色=禁用），点击切换。
- A22: TaskHistoryView 的 repo_name 单元格可点击，导航到 /repositories（或 /sync-items?repo_id=xxx）。
- A23: TaskHistoryView 读取 URL filter 参数（如 ?filter=failed）初始化 statusFilter，使 Dashboard"查看失败"按钮正确筛选。
- A24: RepositoryView 抽屉中 dock_names 可点击，导航到 /docks/:dockId。
- A25: RepositoryView Tasks tab 的任务行可点击，展开详情或导航到 /tasks?task_id=xxx。
- A26: StorageStatsView 添加"管理渡口"链接，导航到 /docks/:dockId。
- A27: DockCenterView 返回按钮使用确定性链接到 /docks 而非 navigate(-1)，直接访问（书签）时不会退出应用。
- A28: DockCenterView 添加"查看全部仓库"链接到 /repositories。
- A29: Settings > Docks tab 移除 SortableDockList 和内联创建/编辑表单，仅保留渡口配置项（默认命名策略、默认代理、默认同步频率、路径重叠诊断）。
- A30: DockListView 增强为渡口 CRUD 中心：列表 + 创建（DockFormModal）+ 删除 + 调度开关 + 拖拽排序（从 Settings 迁移）。
- A31: DockCenterView 增强渡口属性编辑能力：在渡口详情页可编辑渡口名称、根路径、命名策略、分组名称（通过 DockFormModal 编辑模式或 inline 编辑）。
- A32: 调度器开关统一位置：全局开关仅在侧边栏底部；按渡口开关仅在 /docks DockListView 列表行 Switch。移除 Settings > Docks 中的 SortableDockList 调度开关。全局开关关闭时，各渡口 Switch 禁用并显示 Tooltip 提示。
- A33: Settings tab 命名"Docks"重命名为"渡口默认值"或类似配置导向名称，反映其仅保留配置的定位。
- A34: DockEditPreviewModal（路径/命名预览）保留在 DockCenterView 或 DockFormModal 编辑流程中，不从系统中移除。

# Constraints and invariants

- 前端修改主要在 `frontend/src/`，后端修改在 `crates/server/src/`
- Change 6 涉及后端新增 API 端点（GET /api/fs/drives）和修改 system-browse 路径限制
- Change 5 需要扩展 ItemPatch 类型并确保后端 PATCH 接口支持 mirror 和 local_path_override
- 保持现有 i18n 双语支持（en + zh-CN），新增 i18n key 需同时添加两种语言
- 保持 MUI 组件库一致性，不引入新的第三方 UI 库
- 前端构建必须通过：`cd frontend && npm run build`
- 前端测试必须通过：`cd frontend && npm test`
- Rust 构建必须通过：`cargo build --release -p repoharbor-server`
- Rust lint 必须通过：`cargo clippy -- -D warnings`
- 不直接在 main 分支提交；所有变更通过 fix/ux-audit-sprint 分支
- 使用 Squash 合并
- 提交和推送前 fetch 远程更新，将 main 合入 change 分支
- 子任务使用独立 worktree 隔离开发
- 提交消息遵循 `<type>(<scope>): <subject>` 格式，英文，imperative mood
- Change 9 依赖 Change 7 和 Change 8（文件重叠：Sidebar.tsx、DockCenterView.tsx）

# Decisions

- D1: 采用 Supervisor Change 拆分为 5 个子任务，因为 5 个 Change 相互独立、可并行实现和验证（Change 9 除外，依赖 7 和 8）
- D2: 推进方式为多会话协作（用户明确要求"用 subagent 开发"），当前会话负责统筹，子任务由 subagent 执行
- D3: 公共分支名称为 `fix/ux-audit-sprint`，基于 main 创建，Sprint 1 已使用，Sprint 2 继续使用
- D4: Change 5 通过扩展 ItemPatch 类型和 createSyncItem 后调用 updateSyncItem 的方式补全字段，不修改 createSyncItem API 签名（最小后端改动）
- D5: Change 6 移除 showDirectoryPicker() 原生 picker，纯用自建 modal + 后端 drives API
- D6: Change 7 折叠开关对所有屏幕尺寸可用，折叠后底部按钮统一为图标+Tooltip，但语言切换保留"中"/"EN"文字
- D7: Change 9 将渡口 CRUD 从 Settings > Docks 迁移到 /docks 和 /docks/:dockId，Settings > Docks 仅保留配置项
- D8: Change 9 依赖 Change 7 和 Change 8，因为三者共享 Sidebar.tsx 和 DockCenterView.tsx 文件
- D9: 优先级刻度统一为 0-3（Normal/High/Medium/Low），BatchEditPropertiesModal 从 1-5 迁移

# Open questions

- [resolved] Q1: 优先级刻度统一为 0-3（Normal/High/Medium/Low）。用户确认。BatchEditPropertiesModal 从 1-5 迁移到 0-3，映射：P1→0(Normal)、P2→1(High)、P3→2(Medium)、P4→2(Medium)、P5→3(Low)。

# Verification expectations

- 前端构建通过：`cd frontend && npm run build`
- 前端测试通过：`cd frontend && npm test`
- Rust 构建通过：`cargo build --release -p repoharbor-server`
- Rust lint 通过：`cargo clippy -- -D warnings`
- 各验收项可通过代码审查和构建验证
- AddSyncItemModal 可独立选择仓库和渡口创建同步项
- FolderPickerModal 使用纯自建 modal 模式（不调用 showDirectoryPicker）
- 侧边栏折叠状态在页面刷新后恢复
- 跨实体导航链接均可点击并导航到正确路由
- Settings > Docks 不再包含 SortableDockList 和创建表单
- 所有新增 i18n key 同时包含 en 和 zh-CN
