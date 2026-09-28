# 设置页宽度与布局修复 — 完整目标规格

## §1 PageContainer 共享组件

### Scenario: 创建 PageContainer 组件 (A1)

当开发者创建 `frontend/src/components/shared/PageContainer.tsx` 时
则组件提供响应式 maxWidth: `{ xs: '100%', sm: 720, md: 960, lg: 1200, xl: 1400 }`，统一 padding (`px: { xs: 2, sm: 3 }`) 和 `mx: 'auto'`，并导出为 `PageContainer`。
组件接受 `children`、可选 `maxWidth` (覆盖默认响应式值)、可选 `sx` prop。

### Scenario: 在 shared/index.ts 导出 PageContainer (A1)

当开发者检查 `frontend/src/components/shared/index.ts` 时
则该文件导出 `PageContainer`，与 `EmptyState`、`PageHeader` 等共享组件并列。

## §2 SettingsView 宽度修复

### Scenario: 移除外层 maxWidth: 800 (A2)

当用户打开 Settings 页面时
则 SettingsView 外层 Box 不再使用 `maxWidth: 800`，而是使用 `PageContainer` 组件包裹内容。

### Scenario: 移除内层 maxWidth: 600 (A2)

当用户浏览 Settings 各 tab panel 时
则所有 tab panel 内层的 `maxWidth: 600` 约束被移除，内容宽度由 PageContainer 统一控制。

### Scenario: 双重 padding 优化 (A3)

当用户打开 Settings 页面时
则外层 Box `p: 3` 和 CardContent 的 padding 不再叠加为 40px。PageContainer 提供统一 padding，Card 仍保留 CardContent 默认 padding 但不再额外添加外层 padding。

### Scenario: 搜索字段和 tab 栏统一 (A4)

当用户打开 Settings 页面时
则搜索字段、tab 栏和内容区都在 PageContainer 内，左边缘对齐，不再有 4 个独立 Box 不同 padding 导致的参差。

## §3 Advanced tab 按钮修复

### Scenario: 保存并重启按钮跨满宽 (A5)

当用户打开 Settings > Advanced tab 时
则端口和数据路径行的"保存并重启"按钮行使用 `gridColumn: '1 / -1'` 跨满宽，或改为垂直堆叠，不再被挤压变形。

## §4 DashboardView 统一

### Scenario: DashboardView 使用 PageContainer (A6)

当用户打开 Dashboard 页面时
则 DashboardView 的 `maxWidth: 1200` Box 替换为 PageContainer，与 Settings 页面宽度标准一致。

## §5 Card hover 效果修复

### Scenario: Settings 表单页禁用 Card hover (A7)

当用户在 Settings 页面 hover 表单 Card 时
则 Card 不执行 `transform: translateY(-1px)` 上移效果。通过在 SettingsView 的 Card 上添加 `sx={{ transition: 'none', '&:hover': { transform: 'none' } }}` 或在主题中为 Settings 页面禁用 hover 效果。
