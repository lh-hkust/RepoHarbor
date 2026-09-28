# Outcome

修复 Sprint 1-4 UX 审计验证报告中发现的 24 项缺陷。涵盖后端导出测试失败、前端交互确认缺失、视觉一致性、ESLint 合规等问题。通过并行 subagent 开发，所有变更已 squash 合并到 `fix/ux-audit-sprint` 分支（commit `81890ac`）。

# Scope

## Source coverage

来源文档（用户提供本地路径）：

`D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\ux-sprint1-4-verification-fix-ux-audit-sprint-20260928.md` — 25 项新增缺陷（排除 P0-4 showDirectoryPicker，用户自行处理）

### 缺陷覆盖映射

| 缺陷 ID | 严重度 | 描述 | 修复状态 |
| --- | --- | --- | --- |
| P0-5 | P0 | export_test.rs 3 项测试失败：serde default 缺失、MergeMode Skip variant 缺失、docks group 未注册 | fixed |
| P1-9 | P1 | AddSyncItemModal buildPatch 未发送 item_type diff | fixed |
| P1-10 | P1 | DashboardView/SettingsView 调度器开关切换无运行任务确认 | fixed |
| P1-11 | P1 | DockCenterView "停止全部"按钮无确认对话框 | fixed |
| P2-9 | P2 | DashboardView/StorageStatsView 使用错误的 i18n key `settingsDocks` | fixed |
| P2-10 | P2 | DockCenterView 批量删除/移动无确认对话框 | fixed |
| P2-11 | P2 | RepoRow dock_names 不可点击导航 | fixed |
| P2-12 | P2 | AddSyncItemModal sync_timeout_seconds 验证不一致 | fixed |
| P2-13 | P2 | ESLint 3 errors + 56 warnings | fixed (0 errors, 6 warnings) |
| P2-14 | P2 | 测试覆盖率 ~19% | not addressed |
| P2-15 | P2 | DockBar colorHash 未处理 undefined preset name | fixed |
| P2-16 | P2 | 文档截图过时 | not addressed |
| P3-1 | P3 | SetupWizard 工作流步骤间距过小 | fixed |
| P3-2 | P3 | SetupWizard toast 超时过短 (1500ms) | fixed |
| P3-3 | P3 | SetupWizard dock 子文件夹缩进不一致 | fixed |
| P3-4 | P3 | DashboardView Getting Started 清单不可持久化 | fixed |
| P3-5 | P3 | FolderPickerModal 列表项无 hover 反馈 | fixed |
| P3-6 | P3 | FolderPickerModal 面包屑最后一段不可区分 | fixed |
| P3-7 | P3 | DockListView 拖拽手柄无视觉反馈 | fixed |
| P3-8 | P3 | DockFormModal 验证消息使用 Typography 而非 FormHelperText | fixed |
| P3-9 | P3 | DockCenterView 同步项列表间距不足 | fixed |
| P3-10 | P3 | Sidebar 折叠状态 Tooltip 无延迟 | fixed |
| P3-11 | P3 | RepositoryView 标签文本溢出 | fixed |
| P3-12 | P3 | SettingsView TabPanel 无过渡动画 | fixed |
| P3-13 | P3 | DockBar 预设颜色文字对比度不足 | fixed |
| P3-14 | P3 | EmptyState 插图颜色不正确 | fixed |

### 子任务划分

| 子任务 | 名称 | 覆盖缺陷 |
| --- | --- | --- |
| Subagent A | P0-5 backend export_test | P0-5 |
| Subagent B | P1-9, P2-12 AddSyncItemModal | P1-9, P2-12 |
| Subagent C | P1-11, P2-10, P3-9 DockCenterView | P1-11, P2-10, P3-9 |
| Subagent D | P1-10, P2-9, P3-4, P3-12 Dashboard/Settings | P1-10, P2-9, P3-4, P3-12 |
| Subagent E | P2-11, P2-15, P3-13, P3-14 DockBar/RepoRow/EmptyState | P2-11, P2-15, P3-13, P3-14 |
| Subagent F | P3-1, P3-2, P3-3 SetupWizard | P3-1, P3-2, P3-3 |
| Subagent G | P3-5, P3-6, P3-7, P3-8 FolderPicker/DockList/DockForm | P3-5, P3-6, P3-7, P3-8 |
| Subagent H | P3-10, P3-11 Sidebar/RepositoryView | P3-10, P3-11 |
| Subagent I | P2-13 ESLint fixes | P2-13 |

# Non-goals

- P0-4 showDirectoryPicker 问题由用户自行处理
- P2-14 测试覆盖率提升未在本次范围内
- P2-16 文档截图更新未在本次范围内

# Acceptance examples

- P0-5: `cargo test --package repoharbor-server --test export_test` 全部 12 项通过
- P1-9: AddSyncItemModal 编辑模式下 item_type 变更会包含在 buildPatch diff 中
- P1-10: 调度器开关切换时若有运行中任务，弹出确认对话框
- P1-11: "停止全部"按钮点击后弹出确认对话框，需确认才执行
- P2-13: ESLint 0 errors（从 3 errors + 56 warnings 改善至 0 errors + 6 warnings）

# Constraints and invariants

- 所有前端修改仅限 `frontend/src/`
- 后端修改仅限 `crates/core/src/` 和 `crates/server/src/`
- 保持 i18n 双语支持（en + zh-CN）
- 前端构建和测试必须通过
- Rust 构建和 lint 必须通过
- 不直接在 main 分支提交
- 使用 Squash 合并

# Decisions

- D1: 使用 8 个并行 subagent 按文件分组修复，避免冲突
- D2: P0-5 根因分析发现 3 个独立问题（serde default、enum variant、valid group），一并修复
- D3: P2-13 ESLint 修复作为独立 subagent，因为涉及大量文件
- D4: P3-4 Getting Started 清单使用 localStorage 持久化，全完成时自动消失

# Verification expectations

- `cargo test` — 12/12 export tests 通过
- `cd frontend && npm test` — 189/189 前端测试通过
- `cargo clippy -- -D warnings` — 通过
- `cargo fmt --check` — 通过
- `cd frontend && npx tsc --noEmit && npx vite build` — 通过
- ESLint: 0 errors, 6 warnings
