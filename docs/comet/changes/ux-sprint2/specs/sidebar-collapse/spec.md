# 侧边栏折叠增强 — 完整目标规格

## §1 大屏折叠开关

### Scenario: 添加手动折叠/展开开关 — userCollapsed 状态 (A17)

当用户在大屏 (lg+ breakpoint 及以上) 查看侧边栏时
则侧边栏顶部或底部显示 `ChevronLeft` / `ChevronRight` `IconButton`，点击切换 `userCollapsed` 状态（新增状态，独立于现有 `isMediumOnly`）。`userCollapsed` 控制大屏下的折叠行为，`isMediumOnly` 仍控制小屏下的 temporary drawer 行为。大屏折叠时 Drawer 变为 `variant="permanent"` width 缩窄为 64px（仅图标）。

### Scenario: 折叠状态不限于断点 — 小屏仍用 temporary drawer (A17)

当用户在任何屏幕尺寸下点击折叠开关时
则侧边栏切换为折叠模式，无论当前屏幕宽度。展开时恢复到完整宽度（默认 240px 或 280px）。小屏 (md 以下) 仍使用 `variant="temporary"` 抽屉模式，`userCollapsed` 状态不影响小屏的 temporary drawer 行为——小屏点击汉堡按钮仍弹出 temporary drawer。

## §2 状态持久化

### Scenario: localStorage 持久化 (A18)

当用户点击折叠/展开开关时
则折叠状态写入 `localStorage` key `repoharbor:sidebar-collapsed`（值为 `"true"` / `"false"`）。页面刷新后读取该 key 恢复折叠状态。首次访问（无 localStorage 值）默认为展开。

## §3 折叠后底部按钮

### Scenario: 底部按钮折叠时保留语言文字 (A19)

当侧边栏处于折叠状态时
则底部按钮调整如下：
- 语言切换：保留"中"/"EN"文字（文字足够紧凑，64px 宽可容纳），不改为图标，避免丢失当前语言状态信息
- 主题切换：保持现有 `DarkModeOutlined` / `LightModeOutlined` 图标 + Tooltip
- 其他按钮：移除文字 label，仅保留图标 + Tooltip

### Scenario: 调度器 Switch Tooltip (A20)

当侧边栏处于折叠状态时
则调度器 `Switch` 组件外包 `Tooltip`，内容为明确操作描述（如"启用调度器" / "禁用调度器"，根据当前状态）。Tooltip 在 hover 时显示。Switch 本身保持可见但缩窄宽度。

### Scenario: 折叠时调度器 Switch 改为状态色圆点 (A21)

当侧边栏处于折叠状态时
则底部按钮区域布局优化，减少 64px 宽内的拥挤感：
- 按钮垂直排列，使用紧凑间距（`gap: 0.5`）
- 调度器 Switch 替换为状态色圆点（`Avatar` 或 `Box` 组件，直径 12px）：绿色=启用、灰色=禁用，点击圆点切换状态，Tooltip 显示"启用调度器"/"禁用调度器"。减少 Switch 在 64px 宽内的视觉占用
- 不采用将调度器开关移到 DockList 区头的方案（保持全局开关在侧边栏底部）

## §4 i18n

### Scenario: 新增 i18n key 双语支持

当开发者添加新的 UI 文案时
则所有新增 i18n key 同时添加到 en.json 和 zh-CN.json，包括：折叠/展开 Tooltip、调度器 Tooltip、语言切换 Tooltip 等。
