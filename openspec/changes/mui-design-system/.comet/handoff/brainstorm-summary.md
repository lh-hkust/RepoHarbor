# Brainstorm Summary

- Change: mui-design-system
- Date: 2026-09-14

## 确认的技术方案

1. **兼容层过渡**：创建 mui-bridge.css 将原有 CSS 变量映射到 MUI 主题值，逐组件迁移时移除 var() 引用，最后删除兼容层。硬性退出条件：grep "var(--" 在 .tsx 中返回 0。
2. **独立 ColorModeContext（修复循环依赖）**：ColorModeContext 在外层只管 colorMode/fontSize state + MUI ThemeProvider。ConfigContext 通过 useColorMode() 获取 setter，在 settings 加载后单向同步初始值。不产生重复 API 调用。
3. **useMemo 重建 theme**：在 ThemeProvider 中用 useMemo 根据 colorMode + fontSize 计算 theme 对象。MUI 官方推荐模式。
4. **保留原生 HTML5 DnD**（撤销 @dnd-kit）：当前 DnD 极简（4 个 handler，无排序），原生 API 在 MUI 组件上完全可用。.drag-over CSS 类改用 sx prop。
5. **CssBaseline 延迟启用**：迁移期间不渲染 CssBaseline，避免与 theme.css 全局 reset 冲突。最终清理阶段才启用。
6. **Emotion 注入顺序控制**：使用 CacheProvider + insertionPoint 确保 MUI 样式在 theme.css 之后注入。
7. **CSS 变量替换改为每组件子任务**：每个组件迁移时同步替换该组件内的 var() 引用。任务组 8 改为审计。
8. **useChartTheme 渐进迁移**：迁移期间保留 data-theme 属性，最终阶段改为从 useTheme() 读取。
9. **测试基础设施升级**：基础设施阶段创建 test-utils.tsx 导出 renderWithTheme，升级 test-setup.ts。
10. **完整翻译模板**：CSS 变量 → MUI 主题值映射表，注意非线性 spacing 映射（--space-5: 24px → spacing(6), --space-6: 32px → spacing(8)）。

## 关键取舍与风险

- CRITICAL: CssBaseline 与 theme.css 全局 reset 冲突 → 迁移期间不启用
- CRITICAL: 144 处内联 CSS 变量引用断裂 → 兼容层 + 每组件同步替换
- HIGH: ColorModeContext 循环依赖 → ConfigContext 消费 ColorModeContext setter
- MEDIUM: Emotion 样式注入顺序 → CacheProvider + insertionPoint
- MEDIUM: useChartTheme MutationObserver 失效 → 保留 data-theme 属性
- MEDIUM: 兼容层固化 → 硬性退出条件
- MEDIUM: Bundle 体积增长 ~67% → tree-shaking + 按需导入

## 测试策略

- 基础设施阶段升级 test-setup.ts + 创建 test-utils.tsx（renderWithTheme）
- 每组件迁移后运行 npx vitest run
- 最终阶段：视觉回归验证、可访问性验证（WCAG）、Bundle 体积测量、i18n 验证

## Spec Patch

在 mui-design-system/spec.md 的"MUI 主题配置"需求中补充两个验收场景：
1. CssBaseline 延迟启用场景（迁移期间不渲染，完成后启用）
2. 兼容层过渡场景（迁移期间映射 CSS 变量，完成后删除）
