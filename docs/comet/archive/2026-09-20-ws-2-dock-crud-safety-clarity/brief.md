# Outcome

改进渡口（Dock）CRUD 操作的安全性和概念清晰化，覆盖 Settings/Modals 前端组件。通过统一术语、增强路径验证、改进模态框行为和添加导航守卫，使渡口管理更安全、更清晰、更一致。

# Scope

## Source coverage

来源：`D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\dock-management-audit-report.md`，"WS-2: 渡口 CRUD 安全与概念清晰化" 章节（第 1176-1205 行）。

| 来源条目与位置 | 读取状态 | 需要保留的内容 | Spec 位置 | 验收 ID | 覆盖状态 | 理由 |
| --- | --- | --- | --- | --- | --- | --- |
| S1：2-A 统一 zh-CN 翻译为"渡口" | complete | zh-CN 中所有 "Dock" 替换为"渡口" | specs/dock-crud-safety/spec.md §术语统一 | A1 | covered | 当前有效需求 |
| S2：2-B 向导渡口步骤添加可视化图示 + 命名策略字段 + 预览 | complete | 向导显示命名策略输入和实时预览图示 | specs/dock-crud-safety/spec.md §向导增强 | A2 | covered | 当前有效需求 |
| S3：2-C 向导添加路径验证 | complete | 向导复用 SettingsView 路径验证逻辑 | specs/dock-crud-safety/spec.md §向导增强 | A3 | covered | 当前有效需求 |
| S4：2-D SettingsView 创建按钮在 pathStatus 为 invalid 时禁用 | complete | pathStatus=invalid/drive_not_exist 时创建按钮禁用 | specs/dock-crud-safety/spec.md §创建安全 | A4 | covered | 当前有效需求 |
| S5：2-E 命名策略警告阻止创建或要求确认 | complete | namingWarnings 包含 unknown_var 时阻止或确认 | specs/dock-crud-safety/spec.md §创建安全 | A5 | covered | 当前有效需求 |
| S6：2-F SettingsView 显示命名策略解析路径预览 | complete | 优化现有命名策略预览（加路径前缀和示例标注），提取共享函数 | specs/dock-crud-safety/spec.md §创建安全 | A6 | covered | 预览已存在，本任务为优化 |
| S7：2-G DockDeleteConfirmModal deleteFiles 默认 false | complete | 模态框打开时 deleteFiles=false | specs/dock-crud-safety/spec.md §删除安全 | A7 | covered | 当前有效需求 |
| S8：2-H DockDeleteConfirmModal 预览失败显示错误 + 禁用删除 | complete | preview 获取失败时显示 Alert 并禁用删除按钮 | specs/dock-crud-safety/spec.md §删除安全 | A8 | covered | 当前有效需求 |
| S9：2-I DockEditPreviewModal 移除成功自动关闭 | complete | 迁移成功后保持打开，显示结果摘要 | specs/dock-crud-safety/spec.md §编辑预览 | A9 | covered | 当前有效需求 |
| S10：2-J DockEditPreviewModal 禁用背景点击关闭 | complete | 使用 onClose reason 参数替代 MUI v6 已移除的 disableBackdropClick | specs/dock-crud-safety/spec.md §编辑预览 | A10 | covered | MUI v6 兼容修正 |
| S11：2-K SettingsView 编辑表单导航守卫 | complete | 使用 beforeunload + 自定义 Tab 拦截替代 useBlocker（HashRouter 不支持） | specs/dock-crud-safety/spec.md §编辑安全 | A11 | covered | React Router v6 兼容修正 |
| S12：2-L SettingsView 编辑预览加载旋转器 + 禁用表单 | complete | previewLoading 时显示 CircularProgress 且表单禁用 | specs/dock-crud-safety/spec.md §编辑安全 | A12 | covered | 当前有效需求 |
| S13：2-M dock 创建/删除专用 toast 消息 | complete | 创建显示 dockCreated，删除显示 dockDeleted | specs/dock-crud-safety/spec.md §反馈改进 | A13 | covered | 当前有效需求 |
| S14：2-N 配置导入预览对话框 | complete | 导入前显示确认对话框和备份选项 | specs/dock-crud-safety/spec.md §配置导入安全 | A14 | covered | 前端仅实现：确认对话框+备份导出，diff 预览待 WS-1 |
| S15：2-O pathOverlap.ts 扩展检测相同路径 | complete | 两个 dock 相同 root_path 时检测到并显示信息提示 | specs/dock-crud-safety/spec.md §路径重叠 | A15 | covered | 当前有效需求 |
| S16：2-P SettingsView 显示共享路径指示器 | complete | 共享路径 dock 显示指示器和命名策略对比 | specs/dock-crud-safety/spec.md §路径重叠 | A16 | covered | 当前有效需求 |
| S17：2-Q ConfirmDeleteModal 本地化 item_type 标签 | complete | item_type "repo"→t('source')，"release"→t('releases')（复用现有 key） | specs/dock-crud-safety/spec.md §删除安全 | A17 | covered | 实际值为 repo/release，不存在 mirror |

## 涉及文件

- `frontend/src/components/SettingsView.tsx` — 创建安全、编辑安全、反馈改进、配置导入、路径重叠
- `frontend/src/components/SetupWizard.tsx` — 向导增强
- `frontend/src/components/DockDeleteConfirmModal.tsx` — 删除安全
- `frontend/src/components/DockEditPreviewModal.tsx` — 编辑预览
- `frontend/src/components/ConfirmDeleteModal.tsx` — 删除安全
- `frontend/src/utils/pathOverlap.ts` — 路径重叠
- `frontend/src/components/AddSyncItemModal.tsx` — 命名策略预览
- `frontend/src/i18n.ts` — 术语统一（与 WS-4 协调）

# Non-goals

- 不修改后端 Rust 代码（`docks.rs`、`items.rs`、`config.rs` 等）— 属于 WS-1 范围
- 不修改 `DockCenterView.tsx`、`RepoRow.tsx`、`SyncItemRow.tsx` — 属于 WS-3 范围
- 不修改 `Sidebar.tsx`、`App.tsx` — 属于 WS-4 范围
- 不实现完整的配置导入 diff 预览（需要 WS-1 后端 API 变更）
- 不重构 SettingsView 标签页顺序 — 属于 WS-4 范围

# Acceptance examples

Scenario: zh-CN 翻译统一为"渡口"
当用户查看中文界面时
则 i18n.ts zh 对象中所有原为 "Dock" 的翻译均显示为"渡口"，不再出现混用的 "Dock" 英文词。

Scenario: 向导渡口步骤增强
当用户首次使用设置向导到达渡口创建步骤时
则向导显示命名策略输入字段、命名策略实时预览和路径验证状态，路径无效时 Next 按钮禁用。

Scenario: SettingsView 创建安全
当用户在 Settings → Docks 中创建渡口且 pathStatus 为 invalid 或 drive_not_exist 时
则创建按钮禁用，当命名策略包含未知变量时创建按钮禁用并显示内联错误，当路径为非空目录时显示确认对话框，表单显示命名策略解析路径预览（标注为示例值）。

Scenario: 删除确认安全
当用户删除渡口时
则 DockDeleteConfirmModal 和 ConfirmDeleteModal 打开时 deleteFiles 默认为 false，预览获取失败时显示错误 Alert 并禁用删除按钮（Cancel 保持可用），ConfirmDeleteModal 中 item_type 显示本地化标签（如"源码"而非"repo"）。

Scenario: 编辑预览安全
当用户编辑渡口并预览迁移时
则 DockEditPreviewModal 禁用背景点击关闭（使用 onClose reason 参数），迁移成功后模态框保持打开并显示结果摘要（moved/skipped/failed 计数），用户需手动点击 Close 关闭。

Scenario: 编辑表单导航守卫
当用户编辑渡口表单并修改了字段（dockName/dockPath/dockStrategy/dockGroupName）且未保存时尝试切换 Tab 或关闭浏览器
则显示未保存更改确认对话框，点击 Cancel 按钮退出编辑时不触发守卫。

Scenario: 编辑预览加载状态
当用户点击 Preview Changes 时
则按钮显示 CircularProgress 旋转器（size=20）且表单字段禁用，Cancel 按钮保持可用。

Scenario: 专用 toast 消息
当用户创建渡口成功时显示"渡口已创建"toast，当用户删除渡口成功时显示"渡口已删除"toast（非通用 "Settings saved"）。

Scenario: 配置导入安全
当用户导入配置文件时
则导入前显示确认对话框（含文件名），可导出当前配置作为备份（导出后对话框保持打开），确认后执行导入。

Scenario: 路径重叠检测增强
当两个渡口使用相同的 root_path 时
则 pathOverlap.ts 检测到相同路径（same_path 关系），SettingsView 显示蓝色 Info Alert 和命名策略对比，父子路径保持黄色 Warning Alert。

# Constraints and invariants

- 前端技术栈：React + MUI v6 + react-router-dom v6（HashRouter）
- i18n：中英文双语支持，所有新增 key 同时添加到 `i18n.ts` 的 `en` 和 `zh` 对象
- 不修改后端 Rust 代码
- 使用 MUI 组件（如 `CircularProgress`、`Alert`、`Switch`）而非原生 HTML 元素
- 遵循现有错误处理模式：try/catch + `onToast({ message, type })`
- 使用 `logger` 工具而非 `console.*`
- 提交信息遵循 `<type>(<scope>): <subject>` 格式
- MUI v6 兼容：不使用已移除的 `disableBackdropClick` prop，改用 `onClose` 的 `reason` 参数
- React Router v6 兼容：不使用 `useBlocker`（项目使用 `HashRouter` 非 Data Router），改用 `beforeunload` + 自定义 Tab 拦截

# Decisions

- D1: 使用 worktree 隔离，因为当前目录有其他团队并行开发
- D2: i18n.ts 修改在 worktree 中独立进行，与 WS-4 的 i18n.ts 修改在 merge 时解决冲突
- D3: 路径验证逻辑从 SettingsView 提取为可复用 hook `usePathValidation`，供 SetupWizard 调用
- D4: 配置导入预览（2-N）仅实现前端部分：导入前确认对话框 + 备份导出当前配置。完整 diff 预览待 WS-1 后端 API 变更完成后增强
- D5: 导航守卫（2-K）使用 `beforeunload` 事件 + 自定义 Tab 切换拦截替代 `useBlocker`，因项目使用 `HashRouter` 而非 `createBrowserRouter`，`useBlocker` 不可用
- D6: i18n key 复用策略——2-I 编辑预览结果复用 `migrationResult`/`itemsMoved`/`itemsSkipped`/`itemsFailed`，2-Q item_type 映射复用 `source`/`releases`，2-E 命名策略警告复用 `namingStrategySeparator`/`namingStrategyTooLong`/`namingStrategyUnknownVar`，不新增冗余 key
- D7: 命名策略警告对话框优先级（2-E）：`unknown_var` → 禁用创建按钮；`non_empty` → 确认对话框；`separator`/`too_long` → 内联 warning 文本。多种 warning 同时存在时先处理 `non_empty` 对话框，对话框内列出所有 warning

# Open questions

无阻塞问题。全部 17 个任务的来源、范围和验收标准已明确。

# Verification expectations

- `cd frontend && npm run build` 编译通过
- `cd frontend && npm test` 测试通过
- 所有新增 i18n key 同时存在于 en 和 zh 对象
- 不引入新的 npm 依赖
- 不修改后端 Rust 代码
