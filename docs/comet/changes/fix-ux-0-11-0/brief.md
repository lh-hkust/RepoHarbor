# Outcome

修复 RepoHarbor UX 审计报告 v0.7.0 中 v0.11.0 路标的全部 P2/P3 体验打磨项及交叉审视发现的跨模块共性问题（共 54 项需处理，覆盖 M1-M6 六个模块 + 4 项跨模块修复），提升细节体验、无障碍性和代码质量。

# Scope

## 来源覆盖

来源文档：`D:\GitRepo\l00511986\RepoHarbor-audit\docs\audit\ux-audit-v0.7.0-*.zh-CN.md`（7 个文件）

| 来源文件 | 覆盖状态 | 说明 |
|---------|---------|------|
| `ux-audit-v0.7.0-overview.zh-CN.md` | complete | 总览报告，版本路标规划 |
| `ux-audit-v0.7.0-m1-sync-items.zh-CN.md` | complete | M1 模块 P2/P3 共 9 项 |
| `ux-audit-v0.7.0-m2-docks-dnd.zh-CN.md` | complete | M2 模块 P2/P3 共 10 项 |
| `ux-audit-v0.7.0-m3-repositories.zh-CN.md` | complete | M3 模块 P2/P3 共 3 项（3 项已在 v0.10.0 修复） |
| `ux-audit-v0.7.0-m4-layout-theme.zh-CN.md` | complete | M4 模块 P2/P3 共 11 项（1 项已修复） |
| `ux-audit-v0.7.0-m5-installer-desktop.zh-CN.md` | complete | M5 模块 P2/P3 共 8 项（2 项已修复） |
| `ux-audit-v0.7.0-m6-settings-cache-notifications.zh-CN.md` | complete | M6 模块 P2/P3 共 10 项（1 项已修复） |

## 已修复项（排除范围）

以下 7 项在 v0.9.0/v0.10.0 开发过程中已被修复，不在本次范围内：
- M3-P2-1: Drawer 标题已使用 RepoLabel 组件
- M3-P2-2: BatchAddReposModal 预览表格已增加列宽控制
- M3-P2-3: RepoRow 展开行已使用 InteractiveUrl
- M4-P2-1: PageContainer 已增加 pt/pb 垂直内边距
- M5-P2-1: 向导已增加安装路径显示和修改
- M5-P3-3: Linux .desktop 文件已增加中文 Comment
- M6-P2-6: 通知抽屉已增加滚动区域高度限制

## 需处理项（54 项）

### M1 同步项管理与任务历史（9 项）

- M1-P2-1: SyncItemListView 空状态缺少"添加同步项"操作按钮
- M1-P2-2: 搜索框在 ≤10 项时隐藏，影响发现性
- M1-P2-3: keepVersions 输入框可能产生 NaN
- M1-P2-4: ConfigSnapshotCell 显示原始 item_type 字符串未国际化
- M1-P2-5: 批量确认对话框缺少选中项数量显示
- M1-P2-6: 同步项列表仓库短名区分度不足（缺平台标识）
- M1-P3-1: StatusPopover 缺少分页/虚拟化
- M1-P3-2: ReleaseSyncPreviewModal 文件列表缺少表头
- M1-P3-3: ErrorCell Tooltip 与点击行为冗余

### M2 渡口管理与拖拽交互（10 项）

- M2-P2-1: DockBar 仅拖拽时可见（部分缓解，需完善引导）
- M2-P2-2: RepoRow 拖拽手柄可发现性低（无 hover/Tooltip）
- M2-P2-3: DockListView 搜索仅支持名称
- M2-P2-4: DockFormModal 缺少名称唯一性校验
- M2-P2-5: DockListView 排序手柄 Tooltip 语义错误
- M2-P3-1: 拖拽激活距离不一致（全局 8px vs 渡口排序 5px）
- M2-P3-2: DockCenterView 存储统计获取失败静默吞错
- M2-P3-3: DockList 分组排序仅支持上下移动按钮
- M2-P3-4: DockCenterView 渡口不存在的空状态引导不足（部分缓解）
- M2-P3-5: DockBar Tooltip 信息密度过高

### M3 仓库管理与标识策略（3 项）

- M3-P2-4: 批量操作缺少进度反馈和撤销机制
- M3-P2-5: 仓库搜索/筛选功能不完善（状态筛选 UI 缺失）
- M3-P2-6: RepositoryModal 添加成功提示用词不当（显示"同步完成"）

### M4 布局导航与主题外观（11 项）

- M4-P2-2: 侧边栏折叠状态下功能按钮拥挤（gap 仅 4px）
- M4-P2-3: 侧边栏中屏行为不持久化（刷新后回到折叠）
- M4-P2-4: 小屏幕下汉堡按钮可能遮挡页面内容
- M4-P3-1: 侧边栏导航项缺少活跃任务/同步状态 Badge
- M4-P3-2: ColorModeContext 是 ConfigContext 的别名，命名误导
- M4-P3-3: 路由级错误边界缺少图标和空状态视觉
- M4-P3-4: 错误边界重试逻辑缺少计数反馈
- M4-P3-5: EmptyState 组件缺少垂直居中
- M4-P3-6: PageHeader 标题使用 variant="h2" 而非 "h1"
- M4-P3-7: Breadcrumbs 组件未在所有页面统一使用
- M4-P3-8: 设置页 Tab 在小屏下缺少 scrollable 配置（部分缓解）

### M5 安装向导与桌面端启动（8 项）

- M5-P2-2: "打开桌面版"菜单项未实现但已暴露（已禁用，需移除或实现）
- M5-P2-3: 卸载时不清理安装目录中的旧文件
- M5-P2-4: 向导错误信息显示技术细节
- M5-P2-5: Git 检测仅在向导中，后续不提醒
- M5-P2-6: Linux 自启仅 Stub 实现
- M5-P2-7: 便携版 README 使用过时术语
- M5-P3-1: 托盘消息循环使用 10ms 轮询
- M5-P3-2: 桌面端 crate 仅为占位符

### M6 设置与缓存通知（10 项）

- M6-P2-1: 设置保存行为不一致（即时 vs 手动）
- M6-P2-2: 设置搜索结果映射不精确
- M6-P2-3: 日志清理区域放置在"危险区域"不直观
- M6-P2-4: emailDigest 通知设置无后端实现（"假按钮"）
- M6-P2-5: 通知设置仅过滤显示，不阻止通知创建（已恶化为完全未使用）
- M6-P2-7: FolderPickerModal 缺少文件夹搜索和最近访问路径
- M6-P2-8: 配置导入预览显示原始 JSON
- M6-P3-1: SizePopover 无加载骨架屏
- M6-P3-2: SortableHeader 无 aria-sort 无障碍属性
- M6-P3-3: Toast 队列可能堆叠过多，无最大显示数量限制

### 跨模块共性问题（4 项，交叉审视发现）

- 主题 info 色与 primary 色相同（#5e6ad2），无法区分
- RepoLabel 平台品牌色未适配暗色模式，对比度不足
- 前端代码中硬编码的 maxWidth/width px 值未使用 theme spacing 或响应式断点
- localStorage key 命名不统一（dockBarPromptShown vs repoharbor:sidebar-collapsed）

# Non-goals

- 不修改 v0.9.0 和 v0.10.0 已修复的 P0/P1 问题
- 不新增功能特性（仅打磨现有体验）
- 不重构核心架构（仅局部优化）
- 不修改后端 API 接口（除非修复 bug 需要）
- M5-P3-2（桌面端 crate 占位符）移除该 crate，不实现完整桌面端功能
- M5-P2-6（Linux 自启）实现基本的 .desktop 文件方式，不实现 systemd user unit

# Acceptance examples

- SyncItemListView 空状态包含"添加同步项"按钮，点击后打开添加弹窗；无可用渡口时按钮禁用并显示提示文案
- 搜索框始终显示，不再受 syncItems.length > 10 条件控制；空状态（0 项）时不显示搜索框，仅显示 EmptyState 和添加按钮
- keepVersions 输入值无法变为 NaN 或 Infinity，非正整数输入被处理为 0，清空输入时保持 0
- ConfigSnapshotCell 的 item_type 通过 t() 国际化显示，未知值 fallback 显示原始字符串
- 批量确认对话框显示选中同步项数量（SyncItemListView 和 SyncItemManagementView 两处均需修改）
- 同步项列表仓库短名包含平台标识图标（16px size，非 24px Avatar）；截断时显示仓库名后缀（使用共享 suffix truncation 工具函数，如 owner/rea… 而非 owner/long…）；repo 对象不可用时显示 repo_id 且无平台标识
- StatusPopover 在 100+ 项时支持搜索过滤（非虚拟列表），搜索框位于 Popover 顶部，搜索结果为空时显示"无匹配项"
- ReleaseSyncPreviewModal 文件列表表格包含 TableHead 列标题，空列表时仍显示表头
- ErrorCell 长文本（≥500 字符）时 Tooltip 显示"点击查看详情"，短文本时 Tooltip 仍显示完整消息
- DockBar 在首次拖拽时显示脉冲动画引导（使用 framer-motion，target 为 DockBar 容器 boxShadow 而非子元素 scale，避免干扰 dnd-kit drag transform），通过 localStorage 记录已展示状态（key 使用 repoharbor: 前缀统一命名），2 秒后自动消失
- RepoRow 拖拽手柄有 hover 效果和 Tooltip 提示，点击区域增大到 48px
- DockListView 搜索支持 root_path 和 group_name，为 null 或空字符串时不导致搜索崩溃
- DockFormModal 提交前检查名称唯一性（大小写不敏感，trim 空格），编辑模式排除自身名称，重名时禁用提交按钮并显示 FormHelperText 错误提示
- DockListView 排序手柄 Tooltip 显示排序相关文案
- 拖拽激活距离全局统一为 8px
- DockCenterView 存储统计获取失败时记录 warn 级别日志（含 dockId），统计区域显示 '—'，不显示用户错误提示
- DockList 分组排序支持拖拽（使用 dnd-kit useSortable），拖拽手柄靠左在 hover 时显示，上下移动按钮靠右保留作为辅助，两者视觉分离避免拥挤
- DockCenterView 渡口不存在的空状态使用 EmptyState 组件，包含图标、标题、描述文案和"返回渡口列表"操作按钮
- DockBar Tooltip 使用多行布局，每行一个属性（名称、存储大小、调度状态），调度状态用颜色区分（启用=success，禁用=default 灰色而非 error 红色，因禁用非错误状态），设置 enterDelay=200
- 批量删除/编辑操作有逐项进度展示（LinearProgress + 每行状态 Chip），接入 BatchDeleteConfirmModal 和 BatchEditPropertiesModal（使用 Promise.allSettled + abort 机制），支持中途取消，部分失败时显示失败项
- 仓库搜索有状态筛选 UI 控件（ToggleButtonGroup，3 项：全部/已同步/失败，size="small"，exclusive 模式），放置于 RepoToolbar 中 dock 筛选与操作按钮之间；筛选值同步到 URL 参数 filter（值为 all/synced/failed，缺省为 all）；小屏下依赖 toolbar 现有 flexWrap: wrap 自然换行
- RepositoryModal 添加成功提示显示"仓库已添加"而非"同步完成"
- 侧边栏折叠状态下功能按钮间距≥8px
- 侧边栏中屏展开/折叠状态刷新后保持（localStorage 持久化）
- 小屏幕下（< md 断点）主内容区域 Box component="main" 添加 paddingLeft: { xs: 7, md: 0 }（56px）避让固定定位的汉堡按钮（position: fixed, left: 8，IconButton 默认宽 48px）；汉堡按钮 z-index 使用 theme.zIndex.drawer + 1（=1201），高于 Drawer（1200）低于 Dialog/Modal（1300）、Snackbar（1400）、Tooltip（1500），不与任何叠加层冲突
- 侧边栏导航项有活跃任务/同步状态 Badge，任务数从 api.listTasksFiltered 获取，同步状态从 has_dirty_items 获取；Badge 值为 0 时不显示，值过大时显示"99+"，折叠状态下 Badge 显示在图标右上角
- ColorModeContext 添加文档注释说明其是 ConfigContext 的兼容性别名，建议新代码直接使用 useConfig
- 路由级错误边界统一使用居中空状态视觉（大图标 + 标题 + 描述 + 重试按钮 + 返回首页按钮），暗色模式下视觉正常；重试按钮显示计数反馈（如"重试 1/3"），超过 MAX_RETRIES 后显示"已达到最大重试次数"并禁用重试按钮；handleRetry 不再调用 window.location.reload()，改为递增 retryCount 并重置 hasError；路由变化时 hasError 和 retryCount 同时重置
- EmptyState 组件支持垂直居中（添加 fullHeight prop），不强制所有场景垂直居中
- PageHeader 标题使用 h1 语义标签
- Breadcrumbs 组件在所有页面统一使用（DashboardView 不需要，FolderPickerModal 内的路径导航不在范围内）
- 设置页 Tab 使用 variant="scrollable" + scrollButtons="auto"，移除外层 Box 的 overflowX
- 移除"打开桌面版"菜单项及相关代码
- 卸载时清理安装目录中不再需要的过时版本程序文件，保留用户数据（config/db/logs）
- 向导错误信息不显示技术细节（显示友好提示），技术细节可通过"查看详情"折叠区域获取，友好提示按错误类型分类（网络/权限/磁盘/未知）
- Git 检测在设置页面同步 Tab 的 git_path 设置项旁显示检测状态（可用/不可用+版本）
- Linux 自启实现创建 .desktop 文件到 ~/.config/autostart/ 目录，macOS 继续 Stub，headless Linux 环境日志警告并优雅降级
- 便携版 README 使用当前 UI 术语（Dock/Repository）
- 托盘消息循环使用 recv_timeout 替代 10ms 轮询，recv_timeout 超时值为 50ms，菜单点击响应延迟不超过 50ms
- 移除 crates/desktop 目录，从 workspace Cargo.toml members 中删除；无其他 crate 依赖该 crate，移除后 cargo build 和 cargo test 正常通过
- 设置保存行为分类统一：外观类设置（主题/语言/字体/默认着陆页）即时保存，配置类设置（端口/路径/LLM/日志/同步参数）手动保存，UI 上明确标注保存方式
- 设置搜索结果精确映射到各设置项唯一 elementId，搜索点击后高亮目标设置项
- 日志清理区域与日志保留设置合并为"日志管理"区域，移出"危险区域"，危险区域仅保留恢复出厂设置
- 移除 emailDigest 前端 UI 选项，后端字段保留但标记为 deprecated
- 通知设置在前端 SSE 事件处理和历史通知加载两个入口都生效，被禁用的通知类型不添加到通知列表
- FolderPickerModal 有文件夹搜索功能，搜索为空时显示全部条目，搜索无结果时显示空状态提示
- 配置导入预览以表格形式展示（设置名 | 旧值 | 新值），按 Tab 分组，敏感信息脱敏显示，大量变更项可滚动
- SizePopover 加载时显示 Skeleton 骨架屏，布局与实际数据行一致，显示 3 行占位
- SortableHeader 的 TableCell 有 aria-sort 属性，值为 ascending/descending/none，与 TableSortLabel 状态一致
- Toast 队列最大显示 5 条，超出时丢弃最旧的 toast（FIFO），error 类型优先保留
- Theme info 色使用独立色值（与 primary 区分），当前 info 与 primary 均为 #5e6ad2 无法区分，info 改用 #0288d1 或项目自定义独立色值
- RepoLabel 平台品牌色适配暗色模式，暗色下使用降低饱和度的变体或添加半透明背景，确保对比度满足 WCAG AA 标准（≥4.5:1）
- 前端代码中硬编码的 maxWidth/width px 值（如 200px/300px/320px）替换为 theme spacing 函数或 sx 响应式断点
- localStorage key 统一使用 repoharbor: 前缀命名（如 repoharbor:dockBarPromptShown、repoharbor:sidebarCollapsed），现有 key 在接触时同步迁移

# Constraints and invariants

- 基于公共分支 `feature/ux-optimization` 开发，可创建开发分支
- worktree 位于 `.worktrees` 目录
- 不允许直接在 `main` 分支提交和推送
- 提交和推送前 fetch 远程更新，将 main 分支内容 merge/rebase 到公共分支
- 所有合并使用 Squash 合并
- 提交和推送前检查所处分支
- 所有成果必须合入 `feature/ux-optimization` 分支并推送
- 遵循项目 i18n 策略（中英双语）
- 遵循项目日志标准（structured fields, lowercase past-tense）
- 遵循提交信息格式（conventional commits, English only）
- 前端使用 `logger` 工具而非 `console.*`
- 不添加代码注释（除非用户要求）

# Decisions

- D1: 采用 Supervisor Change 拆分为 6 个子任务（child-m1 到 child-m6），按模块独立实现和验证
- D2: 已修复的 7 项排除出范围
- D3: 部分修复的 5 项纳入范围，补全剩余工作
- D4: M6-P2-4（emailDigest）和 M6-P2-5（通知设置）如后端实现成本过高，可选择在 UI 中移除无效选项而非实现后端功能
- D5: M5-P3-2（桌面端 crate 占位符）移除该 crate，不实现完整功能
- D6: M5-P2-6（Linux 自启）实现 .desktop 文件方式，不实现 systemd user unit
- D7: M4-P3-2（ColorModeContext）选择重命名或添加文档说明，不改变其导出内容
- D8: 用户确认拆分为 6 个子任务（child-m1 到 child-m6），无依赖可并行执行，采用多会话协作推进
- D9: 采纳交叉审视的 9 项修改建议（A6 图标尺寸+截断、A10 动画 target、A17 手柄布局、A19 禁用色、A20 接入 Modal、A21 筛选具体方案、A25 paddingLeft+z-index、A26 Badge 数据源、A35 清理范围）
- D10: A28+A29 合并为一个验收项（同一文件 ErrorBoundary.tsx、同一组件 ErrorFallback、同一子任务 child-m4，视觉与逻辑紧耦合）
- D11: A41 桌面端 crate 移除（A34 已移除引用方，crate 完全孤立，无功能无依赖）
- D12: 跨模块共性问题纳入本次路标修复（info 色、品牌色暗色模式、硬编码 px、localStorage key 命名），新增 4 项验收标准

# Open questions

（无阻塞问题，用户已确认拆分方案和推进方式）

# Verification expectations

- 前端改动：`cd frontend && npm ci && npm run build` 通过
- 前端测试：`cd frontend && npm test` 通过
- Rust 改动：`cargo build --release -p repoharbor-server` 通过
- Rust 测试：`cargo test` 通过
- 格式化：`cargo fmt --check` 通过
- Lint：`cargo clippy -- -D warnings` 通过
- 无硬编码字符串（i18n 覆盖）
- 无 `console.log` / `dbg!` / `println!` 残留
