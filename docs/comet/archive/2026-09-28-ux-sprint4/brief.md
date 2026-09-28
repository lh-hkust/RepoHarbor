# Outcome

修复用户报告的第二轮 5 个问题，涵盖根路径唯一性限制、仓库管理 bug、同步项 URL 显示、侧边栏调度器开关可见性、拖拽渡口面板 UX。通过并行 subagent 开发，所有变更已 squash 合并到 `fix/ux-audit-sprint` 分支（commit `ad9d02e`）。

# Scope

## 问题覆盖映射

| 问题 ID | 描述 | 修复状态 |
| --- | --- | --- |
| Issue 1 | 根路径唯一性限制应移除（不同渡口可使用相同路径） | fixed |
| Issue 2-1 | 删除仓库时 403 错误（缺少 X-Confirm-Delete header） | fixed |
| Issue 2-2 | 从渡口移除仓库无反应（使用 URL param 而非 repo.dock_ids） | fixed |
| Issue 2-3 | 批量添加仓库入口缺失 | fixed |
| Issue 2-4 | 仓库 URL 输入校验缺失（允许换行符和无效格式） | fixed |
| Issue 3 | 同步项 URL 显示问题（无效地址导致布局变形） | fixed |
| Issue 4 | 侧边栏调度器开关不显示（条件渲染导致未加载时隐藏） | fixed |
| Issue 5 | 拖拽渡口面板 UX 问题（未居中、全局展示、侧边栏重叠） | fixed |

### 子任务划分

| 子任务 | 名称 | 覆盖问题 |
| --- | --- | --- |
| Subagent 1 | Root path uniqueness removal | Issue 1 |
| Subagent 2 | Repository management fixes | Issue 2-1/2/3/4 |
| Subagent 3 | Sync item URL display | Issue 3 |
| Subagent 4 | Sidebar scheduler toggle | Issue 4 |
| Subagent 5 | DockBar UX refactor | Issue 5 |

# Non-goals

- 无额外范围

# Acceptance examples

- Issue 1: 不同渡口可使用相同根路径，不再返回 409 冲突错误
- Issue 2-1: 删除仓库（deleteFiles=true）时请求包含 X-Confirm-Delete header
- Issue 2-2: 从渡口移除仓库时使用 repo.dock_ids 动态渲染菜单
- Issue 2-3: RepoToolbar 显示"Add Repos"按钮，打开 BatchAddReposModal
- Issue 2-4: RepositoryModal URL 输入拒绝换行符和无效前缀
- Issue 3: SyncItemTableRow 仓库列 maxWidth 200 + 省略号，操作列 nowrap
- Issue 4: 侧边栏调度器开关始终渲染，未加载时 50% 透明度
- Issue 5: DockBar 无拖拽时返回 null，position: sticky，居中显示

# Constraints and invariants

- 后端修改仅限 `crates/server/src/routes/docks.rs`
- 前端修改在 `frontend/src/`
- 保持 i18n 双语支持
- 前端构建和测试必须通过
- Rust 构建和 lint 必须通过
- 不直接在 main 分支提交
- 使用 Squash 合并

# Decisions

- D1: 使用 5 个并行 subagent 按问题分组修复
- D2: Issue 1 直接移除 create_dock 中的路径唯一性检查循环，update_dock 无此类检查
- D3: Issue 5 将 DockBar 从 position: fixed 改为 position: sticky，移入 main content 区域

# Verification expectations

- `cargo test` — 通过
- `cd frontend && npm test` — 189/189 通过
- `cargo clippy -- -D warnings` — 通过
- `cargo fmt --check` — 通过
- `cd frontend && npx tsc --noEmit && npx vite build` — 通过
- ESLint: 0 errors
