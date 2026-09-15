## 1. 基础设施搭建

- [x] 1.1 安装 MUI v6 依赖（@mui/material、@mui/icons-material、@emotion/react、@emotion/styled、@mui/x-tree-view），验证 `npm install` 成功且 package.json 更新
- [x] 1.2 创建 `theme/index.ts`，定义 MUI `createTheme()` 配置（Material Design 默认调色板、排版、spacing 基准 4px、borderRadius 6px、自定义 surface2/surface3/textTertiary），验证主题配置可被导入
- [x] 1.3 创建 `styles/mui-bridge.css` 兼容层文件，将原有 CSS 变量映射到 MUI 主题值（surface ladder、text、borders、semantic、spacing、typography），在 theme.css 之后导入，验证未迁移组件在 MUI 主题下正常工作
- [x] 1.4 创建 `ColorModeContext` 和 `useColorMode` hook，暴露 colorMode/setColorMode/fontSize/setFontSize/toggleColorMode，验证 light/dark 模式和字体三档可切换
- [x] 1.5 创建 `AppThemeProvider` 包装组件（useMemo 重建 theme、ColorModeContext.Provider、**不渲染 CssBaseline**、迁移期间继续设置 data-theme 属性），验证在 App 根节点注入成功
- [x] 1.6 配置 Emotion CacheProvider + insertionPoint（在 index.html 添加 emotion-insertion-point 元素），验证 MUI 样式在 theme.css 之后注入
- [x] 1.7 重写 `useChartTheme` hook 第一阶段：保留 MutationObserver 监听 data-theme，但色板值改为从兼容层 CSS 变量读取（确保与 MUI 主题一致），验证图表色板随主题切换更新
- [x] 1.8 更新 `main.tsx`：移除 `theme.css` 直接导入改为通过 AppThemeProvider 注入、导入 mui-bridge.css、用 AppThemeProvider 包裹 App，验证应用启动且主题生效
- [x] 1.9 更新 `test-setup.ts`：添加全局 ThemeProvider wrapper + Emotion CacheProvider；创建 `test-utils.tsx` 导出 `renderWithTheme`，验证现有测试在 MUI 上下文下可运行

## 2. 主题系统迁移

- [x] 2.1 重写 App.tsx，用 AppThemeProvider 替换 Radix TooltipProvider，验证应用正常启动且主题生效
- [x] 2.2 实现 dark/light 主题切换逻辑（toggleColorMode 更新状态 + 调用 PUT /api/settings），验证主题切换功能正常
- [x] 2.3 实现字体大小三档切换（setFontSize 更新 useMemo 依赖重建 theme），验证三档切换后所有 MUI 组件字体正确调整
- [x] 2.4 重构 `ConfigContext.tsx`：移除两个 setAttribute useEffect，改为通过 useColorMode() 获取 setter 单向同步 settings.theme 和 settings.font_size，验证主题状态通过 React Context 传递
- [x] 2.5 统一 `toggleTheme` 逻辑到 ColorModeContext（移除 Sidebar.tsx 中的直接 DOM 操作），验证主题切换入口单一
- [ ] 2.6 移除 `@radix-ui/react-dialog` 和 `@radix-ui/react-tooltip` 依赖（在所有组件迁移完成后），验证 package.json 中不再包含这两个包

## 3. App 骨架与侧边栏迁移

- [x] 3.1 迁移 Sidebar 组件为 MUI Drawer + List + ListItem，同步替换该组件内所有 var() 引用为 MUI 主题值，验证导航链接和路由高亮功能正常
- [x] 3.2 迁移 Sidebar 底部的主题切换和语言切换按钮为 MUI IconButton + Tooltip，同步替换 var() 引用，验证按钮功能正常
- [x] 3.3 迁移 Sidebar 的 Dock 列表区域为 MUI 组件，保留原生 HTML5 DnD（draggable 属性放在 MUI ListItem 上，.drag-over 改用 sx prop），同步替换 var() 引用，验证拖拽功能和 Dock 显示正常

## 4. 表格组件迁移

- [x] 4.1 迁移 RepoTable 为 MUI TableContainer + Table + TableHead + TableBody，同步替换 var() 引用，验证表格渲染和排序功能正常
- [x] 4.2 迁移 RepoRow 为 MUI TableRow + TableCell，保留原生 DnD（draggable/onDragStart/onDragEnd 放在 TableRow 上），同步替换 var() 引用，验证行点击、拖拽、hover 功能正常
- [x] 4.3 迁移 SortableHeader 为 MUI TableCell + TableSortLabel，同步替换 var() 引用，验证排序指示器显示和点击排序功能正常
- [x] 4.4 迁移 StatusCell 为 MUI Chip/Badge 组件，同步替换 var() 引用，验证状态标签显示正常
- [x] 4.5 迁移 FileChangesCell 为 MUI 组件，同步替换 var() 引用，验证 +/~/- 统计数字显示正常
- [x] 4.6 迁移 ErrorCell 为 MUI Tooltip + Dialog 组件（替代 Radix UI），同步替换 var() 引用，验证错误详情弹窗和工具提示功能正常
- [x] 4.7 迁移 ConfigSnapshotCell 为 MUI 组件，同步替换 var() 引用，验证快照信息显示和交互正常

## 5. 模态框迁移

- [x] 5.1 迁移 RepositoryModal 为 MUI Dialog，同步替换 var() 引用，验证表单输入、验证和提交功能正常
- [x] 5.2 迁移 RepoDeleteModal 为 MUI Dialog，同步替换 var() 引用，验证确认删除交互正常
- [x] 5.3 迁移 ConfirmDeleteModal 为 MUI Dialog，同步替换 var() 引用，验证确认交互正常
- [x] 5.4 迁移 ReleaseSyncPreviewModal 为 MUI Dialog，同步替换 var() 引用，验证预览内容和操作功能正常
- [x] 5.5 迁移 FolderPickerModal 为 MUI Dialog + TreeView（@mui/x-tree-view），同步替换 var() 引用，验证目录浏览和选择功能正常
- [x] 5.6 迁移 DockEditPreviewModal 为 MUI Dialog，同步替换 var() 引用，验证 Dock 编辑和预览功能正常
- [x] 5.7 迁移 AddSyncItemModal 为 MUI Dialog，同步替换 var() 引用，验证批量添加同步源功能正常

## 6. 其他组件迁移

- [x] 6.1 迁移 RepoToolbar 为 MUI Toolbar/Box + Button + TextField，同步替换 var() 引用，验证搜索和操作按钮功能正常
- [x] 6.2 迁移 InteractiveUrl 为 MUI Link + Tooltip，同步替换 var() 引用，验证点击打开和 Ctrl+点击复制功能正常
- [x] 6.3 迁移 InteractivePath 为 MUI Button + Tooltip，同步替换 var() 引用，验证点击复制和 Ctrl+点击打开文件夹功能正常
- [x] 6.4 迁移 DiskUsageBar 为 MUI LinearProgress，同步替换 var() 引用，验证进度条显示正常
- [x] 6.5 迁移 Toast 为 MUI Snackbar + Alert，同步替换 var() 引用，验证 success/error 通知显示和自动关闭功能正常
- [x] 6.6 迁移 StatusPopover 为 MUI Popover，同步替换 var() 引用，验证状态详情弹出显示正常
- [x] 6.7 迁移 SizePopover 为 MUI Popover，同步替换 var() 引用，验证大小详情弹出显示正常

## 7. 视图页面迁移

- [x] 7.1 迁移 DashboardView 为 MUI 组件，同步替换 var() 引用，验证概览页面渲染和所有子组件正常
- [x] 7.2 迁移 StorageStatsView 为 MUI Tabs + Box + Card 组件，同步替换 var() 引用，验证 Tab 切换、图表渲染和数据加载功能正常
- [x] 7.3 迁移 RepositoryView 为 MUI 组件，同步替换 var() 引用，验证仓库列表、详情抽屉和所有交互功能正常
- [x] 7.4 迁移 TaskHistoryView 为 MUI Table + Pagination 组件，同步替换 var() 引用，验证任务历史表格、排序和分页功能正常
- [x] 7.5 迁移 SettingsView 为 MUI Tabs + Box + TextField + Switch 组件，同步替换 var() 引用，验证设置页面所有 Tab 和表单功能正常
- [x] 7.6 迁移 SetupWizard 为 MUI Stepper + Dialog 组件，同步替换 var() 引用，验证设置向导步骤导航和完成功能正常

## 8. CSS 变量引用审计

- [x] 8.1 全局搜索 `var(--` 在所有 .tsx 文件中的引用，确认每处均已被替换为 MUI 主题值，生成审计报告
- [x] 8.2 删除 `styles/mui-bridge.css` 兼容层文件（硬性退出条件：grep var(-- 在 .tsx 中返回 0 结果），验证应用不依赖任何 CSS 变量

## 9. 页面内布局微调

- [x] 9.1 微调 StorageStatsView 内部布局：确认 MUI Box + sx 间距系统布局密度与迁移前一致，验证 Tab 切换和图表布局正常
- [ ] 9.2 微调 SettingsView 内部布局：确认 MUI Stack/Box + sx 间距系统表单布局和对齐正常
- [ ] 9.3 微调 RepositoryView 内部布局：确认 MUI Box/Grid + sx 间距系统表格、抽屉和工具栏布局正常

## 10. 清理与验证

- [ ] 10.1 删除 `theme.css` 文件，启用 `<CssBaseline />`（在 AppThemeProvider 中渲染），验证 CssBaseline 接管全局 reset
- [ ] 10.2 重写 `useChartTheme` hook 第二阶段：从 `useTheme()` 读取 MUI palette.mode 返回色板，移除 MutationObserver，停止设置 data-theme 属性，验证图表色板随主题切换正确更新
- [ ] 10.3 更新所有测试用例（更新组件引用和查询方式），验证 `npx vitest run` 全部通过
- [ ] 10.4 运行 `npm run build`（tsc + vite build），验证 TypeScript 编译和构建无错误
- [ ] 10.5 验证 dark/light 主题切换在所有页面正常工作
- [ ] 10.6 验证字体大小三档切换在所有页面正常工作
- [ ] 10.7 验证窄屏幕响应式布局正常（MUI Breakpoints: xs/sm/md/lg/xl）
- [ ] 10.8 验证 recharts 图表在 MUI 主题下渲染正常，色板随主题切换更新
- [ ] 10.9 执行视觉回归验证：逐页对比迁移前后截图，确认无布局错乱、元素丢失或样式异常
- [ ] 10.10 执行可访问性验证：验证键盘导航（Tab/Enter/Esc）、ARIA 标签、WCAG 颜色对比度（≥4.5:1 文本、≥3:1 非文本）
- [ ] 10.11 测量前端 bundle 体积变化，确认 tree-shaking 有效，gzipped 增量在可接受范围内（<200KB）
- [ ] 10.12 验证 i18n（中英文）在 MUI 组件中正常工作，包括 Dialog、Snackbar、Tooltip 等组件文本切换
