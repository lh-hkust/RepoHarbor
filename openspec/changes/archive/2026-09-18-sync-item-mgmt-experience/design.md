## Context

当前 RepoHarbor 同步项管理的前后端实现存在以下技术现状：
- `AddSyncItemModal.tsx` 和 `items.rs` 均硬编码 `"main"` 作为默认分支
- `git_repositories` 表已有 `default_branch: Option<String>` 字段但未实际使用
- `task_manager.rs:740` 的 `decide_dirty_cleanup` 函数根据 `mirror` 字段决定是否自动清理：mirror=true 自动删除旧路径，mirror=false 仅警告
- `ConfigContext.tsx:67-69` 在 `refreshRepositories` 中自动选中第一个仓库并加载同步项
- `SyncItemRow.tsx:102` 使用 `toLocaleString()` 展示绝对时间
- `SyncItemListView.tsx` 工具栏始终完整展示所有筛选控件
- 平台 API 集成层已有 GitHub/Gitee 等平台的 API 调用能力（token 鉴权）

## Goals / Non-Goals

**Goals:**
- 通过平台 API 实时查询仓库 `default_branch` 和分支列表，消除 "main" 硬编码
- 统一 dirty 清理逻辑，无论 mirror 模式与否都自动清理旧缓存
- 抽屉工具栏改为折叠式，减少视觉噪音
- 修复仓库列表页自动打开抽屉的行为
- 记录并展示同步项活跃度时间，支持相对时间格式

**Non-Goals:**
- 不修改同步引擎核心流程（clone/sparse-checkout/preview/execute）
- 不改变 sync_items 表的现有字段语义
- 不实现全局铺平管理视图（已拆分为独立 Change 2）
- 不修改调度器的调度逻辑和频率策略

## Decisions

### Decision 1: 分支查询 — 创建同步项时实时查询平台 API

**选择**：在用户打开 AddSyncItemModal 时，前端调用新端点 `GET /api/repositories/:id/branches`，后端通过平台 API 实时查询分支列表。

**理由**：
- 仓库的分支可能随时变化（新建/删除分支），预存到 DB 会过期
- 创建同步项是低频操作，实时查询的延迟可接受
- `git_repositories` 表的 `default_branch` 字段可用于缓存上次查询结果作为 fallback

**备选方案**：
- 仓库入库时预存分支列表 → 分支列表会过期，需要定期刷新机制，复杂度高
- 前端直接调用平台 API → 暴露 token 到前端，安全风险

**API 设计**：
```
GET /api/repositories/:id/branches
Response: { branches: string[], default_branch: string | null }
```
后端调用平台 API（如 GitHub: `GET /repos/{owner}/{repo}/branches`），返回分支列表。查询失败时返回空数组，不阻塞创建流程。前端 fallback 到手动输入。

### Decision 2: dirty 清理统一化 — 移除 mirror 条件判断

**选择**：修改 `decide_dirty_cleanup` 函数，当 `dirty=true` 时始终返回 `DeletePath`，不再区分 mirror 模式。

**理由**：
- 旧缓存目录对应的是旧分支/旧路径，对新同步完全无用
- `prepare_source` 在 `reuse_cache=false` 时会 `remove_dir_all` 整个缓存目录，但 dirty 标记的旧路径可能在缓存目录之外（如 `local_path_override`）
- 非 mirror 模式下保留旧文件只会浪费磁盘空间

**代码变更点**：
- `task_manager.rs`: `decide_dirty_cleanup` 函数简化为 `dirty → DeletePath, !dirty → Skip`
- 移除 `KeepDirtyWarn` 变体（或保留但不再使用）

### Decision 3: 抽屉工具栏 — 折叠式状态管理

**选择**：在 `SyncItemListView` 中新增 `showFilters` 状态（默认 false），点击"更多筛选"按钮切换。同步项数量 > 10 时自动展示搜索框。

**理由**：
- 大多数仓库只有 1-3 个同步项，完整工具栏是视觉噪音
- 折叠式保留了高级筛选能力，不牺牲功能
- 阈值 10 可后续调整

### Decision 4: 抽屉激活修复 — 移除 ConfigContext 中的自动选中

**选择**：在 `ConfigContext.tsx` 的 `refreshRepositories` 中移除 `setSelectedRepo(repos[0].id)` 和 `refreshSyncItems(repos[0].id)` 调用。

**理由**：
- 用户访问仓库列表页的意图不一定是查看某个仓库的同步项
- 自动打开抽屉会遮挡仓库列表，影响浏览体验
- 抽屉应仅在用户主动点击仓库名时打开

### Decision 5: 活跃度时间 — DB 新增字段 + 同步时记录

**选择**：
- `sync_items` 表新增 `last_commit_date: Option<String>` 和 `latest_release_date: Option<String>` 列
- Source 同步完成后，从 `git log -1 --format=%cI` 获取最新提交日期并写入
- Release 同步完成后，从最新 Release 的 `published_at` 字段获取日期并写入
- 前端新增 `formatRelativeTime(date: string, lang: 'en' | 'zh')` 工具函数

**理由**：
- 同步时记录到本地避免前端实时查询平台 API 的延迟
- 字段存储为 ISO 8601 字符串，与现有 `last_synced_at` 格式一致
- 相对时间格式化在前端完成，支持中英文

**DB 迁移**：
```sql
ALTER TABLE sync_items ADD COLUMN last_commit_date TEXT;
ALTER TABLE sync_items ADD COLUMN latest_release_date TEXT;
```

### Decision 6: 布局间距优化

项目使用 MUI `spacing: 4`（1 unit = 4px），当前抽屉内 `p: 3` = 12px 偏紧。优化方向为增加关键区域间距至 16px（`p: 4`），并统一各区域间距。

**选择**：调整抽屉内 padding：
- 抽屉头部 `p: 3` (12px) → `p: 4` (16px)，增加标题区呼吸感
- Tab 栏 `px: 3` (12px) → `px: 4` (16px)，与头部对齐
- 内容区 `p: 3` (12px) → `p: 4` (16px)，文字与边缘距离更舒适
- 列表项 `px: 3` (12px) → `px: 4` (16px)，与内容区一致
- 工具栏 `px: 3` (12px) → `px: 4` (16px)，与列表项对齐
- 工具栏底部间距 `pb: 1.5` (6px) → `pb: 2` (8px)

**理由**：560px 宽抽屉中 12px padding 导致文字过于贴近边缘，16px 更符合视觉舒适度，且与 MUI Card 的 16px padding 保持一致。

## Frontend Visual Design

### Design Token 参考

本项目设计系统基于 MUI `createTheme`，核心 token：

| Token | 值 | 用途 |
|-------|-----|------|
| `spacing` | 4 (px/unit) | 基础间距单位，`p: 4` = 16px |
| `shape.borderRadius` | 6px | 圆角 |
| `palette.primary.main` | `#5e6ad2` | 强调色 |
| `palette.custom.surface1` | dark: `#0f0f10` / light: `#fafafa` | 背景层 1 |
| `palette.custom.surface2` | dark: `#161618` / light: `#f4f4f5` | 背景层 2 |
| `palette.custom.surface3` | dark: `#1c1c20` / light: `#e8e8ea` | 背景层 3 |
| `palette.custom.border` | dark: `#232327` / light: `#e4e4e7` | 标准边框 |
| `palette.custom.borderSubtle` | dark: `#1a1a1d` / light: `#f0f0f1` | 次要边框 |
| `palette.text.secondary` | dark: `#9b9b9b` / light: `#6b6b6b` | 次要文字 |
| `palette.text.disabled` | dark: `#5e5e5e` / light: `#9b9b9b` | 禁用文字 |
| `typography.body2` | 0.8125rem / 400 | 列表项正文 |
| `typography.caption` | 0.6875rem / 400 | 辅助信息 |
| `typography.h4` | 1rem / 600 | 抽屉标题 |

### Mockup 1: AddSyncItemModal — 分支选择优化

**Before**（当前）:
```
┌─────────────────────────────────────────────────┐
│  Add Sync Item                              [×] │
├─────────────────────────────────────────────────┤
│                                                  │
│  Type: [○ Source  ○ Release]                    │
│                                                  │
│  Branch: [main              ]  ← 硬编码文本输入  │
│                                                  │
│  Subdirectory: [             ]                   │
│                                                  │
│  Dock: [Select Dock        ▼]                    │
│                                                  │
└─────────────────────────────────────────────────┘
```

**After**（优化后）:
```
┌─────────────────────────────────────────────────┐
│  Add Sync Item                              [×] │
├─────────────────────────────────────────────────┤
│                                                  │
│  Type: [● Source  ○ Release]                    │
│                                                  │
│  Branch: [▼ develop        ]  ← 下拉选择         │
│           ├ main (default)                      │
│           ├ develop                             │
│           ├ feature/v2                          │
│           └ release/1.0                        │
│                                                  │
│  Subdirectory: [             ]                   │
│                                                  │
│  Dock: [Select Dock        ▼]                    │
│                                                  │
└─────────────────────────────────────────────────┘
```

- 分支下拉框使用 MUI `Autocomplete` 或 `Select` 组件
- 打开 Modal 时调用 `GET /api/repositories/:id/branches` 加载选项
- `default_branch` 排在列表首位并默认选中
- 加载中显示 `CircularProgress`（size=20）
- 加载失败 fallback 为 `TextField` 手动输入

### Mockup 2: SyncItemListView — 折叠式工具栏

**Before**（当前 — 始终展示全部）:
```
┌─────────────────────────────────────────────────┐
│ [Size▼][Desc▼] [All Sizes][<1GB][1-5GB]... │ [🔍]│
│ [Status▼] [Type▼]                               │
├─────────────────────────────────────────────────┤
│ ☐ [item-1] source / main  ●  2.3GB  [Sync]      │
│ ☐ [item-2] release / latest ● 1.1GB [Sync]      │
└─────────────────────────────────────────────────┘
```

**After — 折叠状态**（默认，≤10 个同步项）:
```
┌─────────────────────────────────────────────────┐
│ [Size▼] [Desc▼]              [More Filters ▼]  │
├─────────────────────────────────────────────────┤
│ [item-1] source / main  ●  2.3GB  [Sync]         │
│ [item-2] release / latest ● 1.1GB  [Sync]        │
└─────────────────────────────────────────────────┘
```

**After — 展开状态**（点击 "More Filters"）:
```
┌─────────────────────────────────────────────────┐
│ [Size▼] [Desc▼]              [Collapse ▲]       │
│ [🔍 Search items...        ]                    │
│ [Status: All ▼]  [Type: All ▼]                  │
│ [All Sizes][<1GB][1-5GB][5-20GB][20GB+]         │
├─────────────────────────────────────────────────┤
│ ☐ [item-1] source / main  ●  2.3GB  [Sync]      │
│ ☐ [item-2] release / latest ● 1.1GB [Sync]      │
└─────────────────────────────────────────────────┘
```

**After — 自适应状态**（>10 个同步项，折叠时也显示搜索）:
```
┌─────────────────────────────────────────────────┐
│ [Size▼] [Desc▼] [🔍 Search...] [More ▼]         │
├─────────────────────────────────────────────────┤
│ ...                                              │
```

- "More Filters" / "Collapse" 按钮使用 MUI `Button` variant="text" size="small"
- 折叠/展开使用 `Collapse` 组件实现平滑动画
- 工具栏 padding: `px: 4, pb: 2`（16px 水平，8px 底部）

### Mockup 3: RepositoryView 抽屉 — 布局间距优化

**Before**（当前 p:3 = 12px）:
```
┌──────────────────────────────────┐
│┌────────────────────────────────┐│  ← p:3 (12px)
││ repo-name           [+ Sync][×]││
│├────────────────────────────────┤│  ← px:3 (12px)
││ [Overview] [Sync Items] [Tasks]││
│├────────────────────────────────┤│  ← p:3 (12px)
││                                ││
││  content...                    ││
││                                ││
│└────────────────────────────────┘│
└──────────────────────────────────┘
```

**After**（优化后 p:4 = 16px）:
```
┌──────────────────────────────────┐
│┌────────────────────────────────┐│  ← p:4 (16px)
││                                ││
││ repo-name           [+ Sync][×]││
││                                ││
│├────────────────────────────────┤│  ← px:4 (16px)
││ [Overview] [Sync Items] [Tasks]││
│├────────────────────────────────┤│  ← p:4 (16px)
││                                ││
││  content...                    ││
││                                ││
│└────────────────────────────────┘│
└──────────────────────────────────┘
```

- 所有区域 padding 从 12px 增加到 16px
- 与 MUI `CardContent` 的 16px padding 保持一致
- 使用 `palette.custom.border` 作为分隔线颜色

### Mockup 4: SyncItemRow — 相对时间展示

**Before**（当前）:
```
┌──────────────────────────────────────────────────┐
│ source / main                          [Sync Now] │
│ ──────────────────────────────────────────────── │
│ Last Synced: 9/18/2026, 11:30:00 AM              │
└──────────────────────────────────────────────────┘
```

**After**（优化后）:
```
┌──────────────────────────────────────────────────┐
│ source / main                          [Sync Now] │
│ ──────────────────────────────────────────────── │
│ Last Synced: 3 minutes ago  ·  Branch: 2h ago   │
└──────────────────────────────────────────────────┘
```

- "Last Synced" 使用 `last_synced_at` 的相对时间
- "Branch: 2h ago" 使用 `last_commit_date` 的相对时间（Source 类型）
- Release 类型展示 "Release: 3d ago" 使用 `latest_release_date`
- 相对时间使用 `typography.caption` (0.6875rem) + `palette.text.secondary`
- 分隔符 `·` 使用 `palette.text.disabled`
- 超过 4 周展示绝对日期 `YYYY-MM-DD`

## Risks / Trade-offs

- **[平台 API 速率限制]** 分支查询可能触发 rate limit → 查询失败时返回空数组，前端 fallback 到手动输入分支名，不阻塞创建流程
- **[DB 迁移兼容性]** 新增字段不影响现有数据 → 使用 `ALTER TABLE ADD COLUMN`（SQLite 支持），旧数据新字段为 NULL
- **[dirty 清理误删]** 自动删除旧路径可能误删用户手动放置的文件 → dirty 仅在配置变更时触发，旧路径确实是变更前的同步产物，非用户手动放置
- **[相对时间精度]** 相对时间在长时间运行后会失真 → 每次同步完成后更新 `last_commit_date`/`latest_release_date`，确保数据新鲜
