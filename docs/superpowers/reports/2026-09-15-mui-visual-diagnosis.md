# MUI 迁移视觉诊断报告

> 日期: 2026-09-15 | 分支: `comet/mui-design-system` | 方法: 4 个 subagent 交叉分析

## 结论摘要

MUI 迁移后界面"变丑"的根因是 **4 个维度的系统性退化**：色彩身份丢失、布局结构断裂、组件样式缺失、排版层级错位。不是单一问题，而是迁移时只做了"结构替换"而未做"视觉对齐"。

| 维度 | 严重度 | 核心问题 |
|------|--------|---------|
| 色彩与调色板 | 🔴 严重 | Linear 薰衣草色 `#5e6ad2` → Material 默认蓝 `#1976d2`，视觉身份完全丢失 |
| 布局与间距 | 🔴 严重 | `app-shell`/`main-content` CSS 类无样式，侧边栏与主内容垂直堆叠 |
| 组件样式 | 🔴 严重 | 仅 3 个 trivial override，焦点环/卡片悬浮/导航高亮等全部缺失 |
| 排版与字体 | 🔴 严重 | Inter 字体丢失，基准字号 +2px 膨胀，12 处组件字号不匹配 |

---

## 1. 色彩与调色板诊断

### 1.1 强调色丢失 — 视觉身份毁灭

| Token | 原始 CSS | MUI 主题 | 影响 |
|-------|---------|---------|------|
| 主强调色 | `#5e6ad2` (Linear 薰衣草) | `#1976d2` (Material 默认蓝) | 品牌识别度归零 |
| 悬停色 | `#6b78de` | 未定义 | 交互反馈缺失 |
| 强调文字色 | `#a4adff` | 未定义 | 活跃状态文字色缺失 |
| 强调底色 | `rgba(94,106,210,0.12)` | 未定义 | 活跃/选中背景缺失 |

原始的 `#5e6ad2` 是 Linear 标志性的去饱和蓝紫色，传达"高端工具"的视觉语言。MUI 的 `#1976d2` 是 Material Design 2 的默认蓝色，被数百万模板应用使用。**这一改动单独就抹除了产品的视觉身份。**

### 1.2 表面层级深度丢失

```
原始暗色:  #08090a → #0f0f10 → #161618 → #1c1c20   (4 级, 起始近黑, delta=20)
MUI 暗色:  #1a1a1a → #242424 → #2a2a2a → #333333   (4 级, 起始中灰, delta=25)
```

原始画布 `#08090a` 亮度仅 3%，创造 OLED 级无限深度感。MUI 的 `#1a1a1a` 亮度 10%，整个界面浮高 3 倍，失去"无限画布"感。

### 1.3 文字对比度下降

| 层级 | 原始 (hex) | MUI (opacity) | 在 #1a1a1a 上的等价 hex | 差值 |
|------|-----------|---------------|------------------------|------|
| 主文字 | `#f7f7f7` (254) | `rgba(255,255,255,0.87)` → `#d8d8d8` (216) | **-38** |
| 次文字 | `#9b9b9b` (155) | `rgba(255,255,255,0.6)` → `#9a9a9a` (154) | ≈0 |
| 三级文字 | `#5e5e5e` (94) | `rgba(255,255,255,0.38)` → `#737373` (115) | **+21** |

MUI 的主文字比原始暗 38 级，看起来灰蒙蒙的。三级文字反而亮了 21 级，削弱了视觉层级。

### 1.4 边框系统坍塌

| 类型 | 原始 | MUI 等价 | 问题 |
|------|------|---------|------|
| 默认 | `#232327` | `rgba(255,255,255,0.08)` → `#343434` | 更亮, 更杂乱 |
| 细微 | `#1a1a1d` | `rgba(255,255,255,0.08)` → `#343434` | 与默认合并 |
| 强 | `#333338` | `rgba(255,255,255,0.2)` → `#4a4a4a` | 过亮 |

原始 3 级边框 → MUI 2 级，且 opacity 方式让边框与背景混合，产生泥泞边缘。

---

## 2. 布局与间距诊断

### 2.1 致命: 应用骨架断裂

`main.tsx` 未导入任何 CSS。原始 `theme.css` 被删除，但 `App.tsx` 仍引用 CSS 类名：

```tsx
// App.tsx — 这些类名现在没有任何样式
<div className="app-shell">       // 原本: display:flex; height:100vh; overflow:hidden
  <Sidebar />
  <main className="main-content"> // 原本: flex:1; overflow-y:auto
```

**结果**：
- 无 `display: flex` → 侧边栏和主内容**垂直堆叠**，不是左右并排
- 无 `height: 100vh` → 应用不填满视口
- 无 `overflow: hidden` → 整页滚动而非内部滚动
- 无 `flex: 1` → 主内容不占剩余宽度

### 2.2 缺失的全局样式

| 缺失样式 | 影响 |
|---------|------|
| `* { box-sizing: border-box }` | padding/border 计算偏差 |
| `body { margin: 0 }` | 默认 8px body 外边距 |
| `html, body, #root { height: 100% }` | flex 子元素高度坍塌 |
| `::-webkit-scrollbar` 样式 | 浏览器默认粗滚动条 |
| body `background/color` | 白色间隙, 默认文字色 |
| MUI `CssBaseline` 未使用 | 以上全部问题未补偿 |

### 2.3 间距尺度 — 匹配 (唯一好消息)

| 原始 px | MUI spacing(n) | 匹配 |
|---------|---------------|------|
| 4px | spacing(1) | ✅ |
| 8px | spacing(2) | ✅ |
| 16px | spacing(4) | ✅ |
| 24px | spacing(6) | ✅ |

间距尺度数学等价，但前提是开发者使用了正确的乘数。

---

## 3. 组件样式诊断

### 3.1 当前 MUI 主题的组件覆写 — 仅 3 个 trivial

```tsx
components: {
  MuiButton: { defaultProps: { disableElevation: true } },
  MuiDialog: { defaultProps: { maxWidth: 'sm', fullWidth: true } },
  MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
},
```

### 3.2 缺失的组件覆写清单

| 组件 | 缺失内容 | 严重度 |
|------|---------|--------|
| **MuiButton** | borderRadius, fontSize:13, fontWeight:500, textTransform:none, danger/ghost 变体 | 🔴 高 |
| **MuiOutlinedInput** | borderRadius:6, 背景色, 焦点环 `box-shadow: 0 0 0 3px accent-subtle` | 🔴 致命 |
| **MuiCard** | borderRadius:6, 边框色, 悬浮 `translateY(-1px)` + 背景变化 + transition | 🔴 致命 |
| **MuiChip** | borderRadius:99 (药丸形), fontSize:11, fontWeight:500, accent 变体 | 🟡 高 |
| **MuiListItemButton** | borderRadius:6, fontSize:13, fontWeight:500, 活跃/悬停颜色 | 🟡 高 |
| **MuiTableCell** | 表头 uppercase/11px/letter-spacing, 单元格 13px/12px padding, 边框色 | 🟡 高 |
| **MuiCardContent** | paddingBottom 修正 (去除 :last-child 24px) | 🟠 中 |
| **MuiPaper** | borderRadius:6, 边框色 | 🟠 中 |

### 3.3 关键样式差异

**焦点环丢失**：原始 CSS 有 `box-shadow: 0 0 0 3px var(--accent-subtle)`，MUI 默认仅改变边框颜色，无 3px 焦点环。

**卡片悬浮丢失**：原始 CSS 有 `transform: translateY(-1px)` + 背景变化 + 边框增强，MUI Card 无任何悬浮效果。

**导航活跃状态**：原始用 `accent-subtle` 背景 + `accent-text` 文字色，MUI 用 `action.selected`（通用蓝色调），颜色不匹配。

**表格表头**：原始 11px/500/uppercase/letter-spacing:0.04em，MUI 默认 14px/700/无大写/无间距。

---

## 4. 排版与字体诊断

### 4.1 Inter 字体丢失 — 致命

| 项 | 原始 | MUI |
|---|------|-----|
| 主字体 | `'Inter'` (专为 UI 设计) | `-apple-system` (系统回退) |
| 回退链 | Inter → system → sans-serif | system → Roboto → Arial |

Inter 是专为屏幕 UI 设计的字体，有一致的 x 高度和表格数字。`-apple-system` 在 macOS 渲染为 San Francisco，Windows 渲染为 Segoe UI — 两种完全不同的字体，跨平台一致性丢失。

### 4.2 字号膨胀 — 所有文字 +2px

| 设置 | 原始 | MUI | 增幅 |
|------|------|-----|------|
| small | 12px | 14px | +17% |
| base | 14px | 16px | +14% |
| large | 16px | 18px | +13% |

每段文字比设计大 14-17%。导致：侧边栏项截断、表格行更高、信息密度降低、"专业仪表板"感变成"消费级应用"感。

### 4.3 组件排版错位 — 12 处中 11 处不匹配

| 组件 | 原始 | MUI 变体 | MUI 默认 | 问题 |
|------|------|---------|---------|------|
| 应用标题 | 24px/700/-0.02em | h6 | 20px/500 | -4px, -200 weight |
| 标语 | 11px | caption | 12px | +1px |
| 仓库名 | 15px/700/-0.02em | subtitle2 | 14px/600 | -1px, wrong weight |
| 统计标签 | 11px/uppercase/0.04em | caption | 12px/400 | +1px, 无大写 |
| **统计数值** | **18px/700/-0.02em** | — | **28px/700** | **+10px!** |
| 表头 | 11px/500/uppercase | 默认 th | 14px/700 | +3px, +200 weight |
| 表格单元格 | 13px | body2 | 14px | +1px |
| 徽章 | 11px/500 | caption | 12px/400 | +1px, -100 weight |
| 按钮 | 13px/500 | button | 14px/500 | +1px |

### 4.4 字间距与字体平滑丢失

- **字间距**: 原始大文字用 `-0.02em` 收紧（紧凑专业感），大写标签用 `+0.04em` 加宽（可读性）。MUI 全部为 0。
- **字体平滑**: 原始设 `antialiased` + `grayscale`，MUI 未设。macOS 上文字略显模糊。
- **字重**: 原始有 600 (semibold) 用于标题，MUI 默认无 600 变体。

---

## 5. 修复优先级

### P0 — 致命 (界面基本不可用)

1. **修复布局骨架**: `App.tsx` 用 MUI `Box sx` 替换 `className="app-shell"/"main-content"`，或添加 `CssBaseline` + 全局 CSS
2. **恢复强调色**: `primary.main` 改为 `#5e6ad2`，添加 `primary.dark`/`primary.light`
3. **恢复 Inter 字体**: `fontFamily` 首选 `'Inter'`，通过 `@fontsource/inter` 加载
4. **修正基准字号**: `typography.fontSize` 从 16 改为 14

### P1 — 高 (视觉严重退化)

5. **深化暗色画布**: `background.default` 改为 `#08090a`，`background.paper` 改为 `#0f0f10`
6. **恢复表面层级**: 使用原始 hex 值定义 4 级表面
7. **恢复文字颜色**: 用 hex 值替代 opacity 值
8. **添加组件覆写**: Button, Card, Input, Chip, ListItemButton, TableCell 的 styleOverrides
9. **恢复焦点环**: OutlinedInput 添加 `box-shadow` 焦点环
10. **恢复卡片悬浮**: Card 添加 `translateY(-1px)` + transition

### P2 — 中 (细节打磨)

11. **恢复字间距**: Typography 变体添加 `letterSpacing`
12. **恢复字体平滑**: CssBaseline 或全局 CSS 添加 `font-smoothing`
13. **恢复 3 级边框**: 用 hex 值定义 borderSubtle/border/borderStrong
14. **恢复语义色**: success/error/warning 用原始策展色值
15. **添加 600 字重**: 定义 `fontWeightSemiBold: 600`
16. **恢复滚动条样式**: 全局 CSS 添加 `::-webkit-scrollbar` 规则
