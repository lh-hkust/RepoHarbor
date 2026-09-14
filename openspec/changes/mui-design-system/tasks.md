## 1. 基础设施搭建

- [ ] 1.1 安装 MUI v6 依赖（@mui/material、@mui/icons-material、@emotion/react、@emotion/styled、@mui/x-tree-view），验证 `npm install` 成功且 package.json 更新
- [ ] 1.2 创建 `theme/index.ts`，定义 MUI `createTheme()` 配置（Material Design 默认调色板、排版、spacing 基准 4px、borderRadius 6px），验证主题配置可被导入
- [ ] 1.3 创建 `ColorModeContext` 和 `useColorMode` hook，验证 light/dark 模式可切换
- [ ] 1.4 创建 `ThemeProvider` 包装组件（包含 CssBaseline、ColorModeContext、createTheme），验证在 App 根节点注入成功
- [ ] 1.5 重写 `useChartTheme` hook（从 MutationObserver DOM 监听改为读取 ColorModeContext），根据 palette.mode 返回 Okabe-Ito 色板和坐标轴颜色，验证 hook 返回正确的色板数组且主题切换时图表色板正确更新
- [ ] 1.6 更新 `main.tsx`：移除 `theme.css` 导入，用 ThemeProvider 包裹 App 组件，验证应用启动且 CssBaseline 生效
- [ ] 1.7 更新 `test-setup.ts`：添加全局 ThemeProvider wrapper，确保所有测试用例自动获得 MUI 主题上下文，验证现有测试在 MUI 上下文下可运行

## 2. 主题系统迁移

- [ ] 2.1 重写 App.tsx，用 MUI ThemeProvider 替换 Radix TooltipProvider，验证应用正常启动且 CssBaseline 生效
- [ ] 2.2 实现 dark/light 主题切换逻辑（读取 settings.theme、检测 prefers-color-scheme、切换时调用 PUT /api/settings），验证主题切换功能正常
- [ ] 2.3 实现字体大小三档切换（small/base/large，通过切换 MUI createTheme 的 typography.fontSize 基准值），验证三档切换后所有 MUI 组件字体正确调整
- [ ] 2.4 移除 `@radix-ui/react-dialog` 和 `@radix-ui/react-tooltip` 依赖，验证 package.json 中不再包含这两个包
- [ ] 2.5 重构 `ConfigContext.tsx`：将 DOM 属性操作（document.documentElement.setAttribute）替换为 MUI ColorModeContext 方案，验证主题状态通过 React Context 传递而非 DOM 操作

## 3. App 骨架与侧边栏迁移

- [ ] 3.1 迁移 Sidebar 组件为 MUI Drawer + List + ListItem，验证导航链接和路由高亮功能正常
- [ ] 3.2 迁移 Sidebar 底部的主题切换和语言切换按钮为 MUI IconButton + Tooltip，验证按钮功能正常
- [ ] 3.3 迁移 Sidebar 的 Dock 列表区域为 MUI 组件，验证拖拽功能和 Dock 显示正常
- [ ] 3.4 验证拖拽功能（Dock 列表排序）在 MUI DOM 结构下行为正常，必要时调整拖拽库配置或事件绑定

## 4. 表格组件迁移

- [ ] 4.1 迁移 RepoTable 为 MUI TableContainer + Table + TableHead + TableBody，验证表格渲染和排序功能正常
- [ ] 4.2 迁移 RepoRow 为 MUI TableRow + TableCell，验证行点击、拖拽、hover 显示操作按钮功能正常
- [ ] 4.3 迁移 SortableHeader 为 MUI TableCell + TableSortLabel，验证排序指示器显示和点击排序功能正常
- [ ] 4.4 迁移 StatusCell 为 MUI Chip/Badge 组件，验证状态标签（success/failed/pending/never）显示正常
- [ ] 4.5 迁移 FileChangesCell 为 MUI 组件，验证 +/~/- 统计数字显示正常
- [ ] 4.6 迁移 ErrorCell 为 MUI Tooltip + Dialog 组件（替代 Radix UI），验证错误详情弹窗和工具提示功能正常
- [ ] 4.7 迁移 ConfigSnapshotCell 为 MUI 组件，验证快照信息显示和交互正常

## 5. 模态框迁移

- [ ] 5.1 迁移 RepositoryModal 为 MUI Dialog，验证表单输入、验证和提交功能正常
- [ ] 5.2 迁移 RepoDeleteModal 为 MUI Dialog，验证确认删除交互正常
- [ ] 5.3 迁移 ConfirmDeleteModal 为 MUI Dialog，验证确认交互正常
- [ ] 5.4 迁移 ReleaseSyncPreviewModal 为 MUI Dialog，验证预览内容和操作功能正常
- [ ] 5.5 迁移 FolderPickerModal 为 MUI Dialog + TreeView（@mui/x-tree-view），验证目录浏览和选择功能正常
- [ ] 5.6 迁移 DockEditPreviewModal 为 MUI Dialog，验证 Dock 编辑和预览功能正常
- [ ] 5.7 迁移 AddSyncItemModal 为 MUI Dialog，验证批量添加同步源功能正常

## 6. 其他组件迁移

- [ ] 6.1 迁移 RepoToolbar 为 MUI Toolbar/Box + Button + TextField，验证搜索和操作按钮功能正常
- [ ] 6.2 迁移 InteractiveUrl 为 MUI Link + Tooltip，验证点击打开和 Ctrl+点击复制功能正常
- [ ] 6.3 迁移 InteractivePath 为 MUI Button + Tooltip，验证点击复制和 Ctrl+点击打开文件夹功能正常
- [ ] 6.4 迁移 DiskUsageBar 为 MUI LinearProgress，验证进度条显示正常
- [ ] 6.5 迁移 Toast 为 MUI Snackbar + Alert，验证 success/error 通知显示和自动关闭功能正常
- [ ] 6.6 迁移 StatusPopover 为 MUI Popover，验证状态详情弹出显示正常
- [ ] 6.7 迁移 SizePopover 为 MUI Popover，验证大小详情弹出显示正常

## 7. 视图页面迁移

- [ ] 7.1 迁移 DashboardView 为 MUI 组件，验证概览页面渲染和所有子组件正常
- [ ] 7.2 迁移 StorageStatsView 为 MUI Tabs + Box + Card 组件，验证 Tab 切换、图表渲染和数据加载功能正常
- [ ] 7.3 迁移 RepositoryView 为 MUI 组件，验证仓库列表、详情抽屉和所有交互功能正常
- [ ] 7.4 迁移 TaskHistoryView 为 MUI Table + Pagination 组件，验证任务历史表格、排序和分页功能正常
- [ ] 7.5 迁移 SettingsView 为 MUI Tabs + Box + TextField + Switch 组件，验证设置页面所有 Tab 和表单功能正常
- [ ] 7.6 迁移 SetupWizard 为 MUI Stepper + Dialog 组件，验证设置向导步骤导航和完成功能正常

## 8. CSS 变量内联引用替换

- [ ] 8.1 审计全部 144+ 处内联 CSS 变量引用（`var(--font-size-*)`、`var(--surface-*)`、`var(--space-*)`、`var(--radius)`、`var(--text-*)` 等），生成替换清单
- [ ] 8.2 替换 `var(--font-size-*)` 引用为 MUI `theme.typography.*` 值或 MUI 组件属性，验证字体大小三档切换在所有文本上生效
- [ ] 8.3 替换 `var(--surface-*)`、`var(--space-*)`、`var(--radius)`、`var(--text-*)` 等引用为 MUI `theme.palette.*`、`theme.spacing(*)`、`theme.shape.borderRadius` 值，验证视觉一致性

## 9. 页面内布局调整

- [ ] 9.1 调整 StorageStatsView 内部布局：将 CSS 间距/网格替换为 MUI `Box` + `sx` 间距系统，验证布局密度与迁移前一致
- [ ] 9.2 调整 SettingsView 内部布局：将 CSS 间距/对齐替换为 MUI `Stack`/`Box` + `sx` 间距系统，验证表单布局和对齐正常
- [ ] 9.3 调整 RepositoryView 内部布局：将 CSS 间距/布局替换为 MUI `Box`/`Grid` + `sx` 间距系统，验证表格、抽屉和工具栏布局正常

## 10. 清理与验证

- [ ] 10.1 删除 `theme.css` 文件，验证应用不依赖任何自定义 CSS 类
- [ ] 10.2 更新所有测试用例（更新组件引用和查询方式），验证 `npx vitest run` 全部通过
- [ ] 10.3 运行 `npm run build`（tsc + vite build），验证 TypeScript 编译和构建无错误
- [ ] 10.4 验证 dark/light 主题切换在所有页面正常工作
- [ ] 10.5 验证字体大小三档切换在所有页面正常工作（包括非 MUI 组件已全部替换）
- [ ] 10.6 验证窄屏幕响应式布局正常（MUI Breakpoints: xs/sm/md/lg/xl）
- [ ] 10.7 验证 recharts 图表在 MUI 主题下渲染正常，色板随主题切换更新
- [ ] 10.8 执行视觉回归验证：逐页对比迁移前后截图，确认无布局错乱、元素丢失或样式异常
- [ ] 10.9 执行可访问性验证：验证键盘导航（Tab/Enter/Esc）、ARIA 标签、WCAG 颜色对比度（≥4.5:1 文本、≥3:1 非文本）
- [ ] 10.10 测量前端 bundle 体积变化，确认 tree-shaking 有效，gzipped 增量在可接受范围内（<200KB）
- [ ] 10.11 验证 i18n（中英文）在 MUI 组件中正常工作，包括 Dialog、Snackbar、Tooltip 等组件文本切换
