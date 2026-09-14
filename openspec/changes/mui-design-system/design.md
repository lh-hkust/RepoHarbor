## Context

当前前端使用 React 18 + Vite + TypeScript，28 个自定义组件和 ~2400 行 `theme.css`（Linear/Vercel/Raycast 风格的自定义设计系统）。UI 库仅使用 `@radix-ui/react-dialog` 和 `@radix-ui/react-tooltip`（仅在 ErrorCell 和 App.tsx 中使用）。图表使用 recharts。

前一个变更 `task-history-ux-optimization` 的设计文档明确记录"不做全局 MUI 迁移（另行创建 change）"，本变更即为该遗留项的实现。

## Goals / Non-Goals

**Goals:**
- 引入 MUI v6 作为统一设计系统
- 全量迁移 28 个自定义组件为 MUI 组件
- 采用 Material Design 默认视觉风格
- 保留 recharts 图表库，适配 MUI 主题
- 保留现有 dark/light 主题切换和字体大小三档切换功能
- 保留现有路由结构和页面/视图划分

**Non-Goals:**
- 不修改后端 API 或数据模型
- 不迁移到 @mui/x-charts（保留 recharts）
- 不修改路由结构或页面/视图划分
- 不引入 MUI X Pro 组件（使用社区版即可）

## Decisions

### D1: MUI v6 + Emotion（非 Pigment CSS）

**选择**: MUI v6 默认 Emotion 方案
**理由**: Emotion 是 MUI v6 默认且最稳定的样式方案，生态成熟、文档丰富，与现有 Vite 项目兼容性好。Pigment CSS 仍在实验阶段，文档和社区支持较少。
**备选**: Pigment CSS（静态提取零运行时开销，但成熟度不足）、styled-components（与 MUI v6 兼容但非首选）

### D2: Material Design 默认风格（非复刻现有风格）

**选择**: 采用 MUI 默认 Material Design 3 视觉风格
**理由**: 用户明确要求采用 Material Design 风格。复刻现有 Linear/Vercel 风格需要大量 theme 自定义，违背了引入设计系统的初衷。Material Design 默认风格成熟、可访问性好、用户认知度高。
**备选**: 将现有设计令牌映射到 MUI createTheme 以复刻 Linear/Vercel 风格（被否决，因为自定义成本高且失去 MUI 的开箱即用优势）

### D3: MUI Table 替代 DataGrid

**选择**: 使用 MUI `Table` 组件替代自定义表格
**理由**: MUI `DataGrid`（@mui/x-data-grid）是 Pro 组件，社区版功能受限。现有表格功能（排序、分页）可通过 MUI `Table` + 自定义排序逻辑实现，与现有实现方式一致。
**备选**: @mui/x-data-grid（Pro 组件，社区版分页和排序功能受限）

### D4: MUI Snackbar 替代自定义 Toast

**选择**: 使用 MUI `Snackbar` + `Alert` 替代自定义 Toast 组件
**理由**: MUI Snackbar 提供定位、自动关闭、堆叠等开箱即用功能，Alert 组件提供 success/error 图标和颜色。完全覆盖现有 Toast 需求。
**备选**: 保留自定义 Toast（违背全量迁移目标）

### D5: MUI Drawer 替代自定义 Drawer 和 Sidebar

**选择**: 使用 MUI `Drawer` 组件实现侧边栏和详情抽屉
**理由**: MUI Drawer 支持 persistent、temporary、permanent 三种变体，可分别用于侧边栏（permanent）和详情面板（temporary/persistent）。自带滑动动画和遮罩层。
**备选**: 使用 MUI Box + 自定义 CSS（增加自定义代码，违背迁移目标）

### D6: 保留 recharts

**选择**: 保留 recharts，通过 `useChartTheme` hook 适配 MUI 主题
**理由**: recharts 功能完善且稳定，@mui/x-charts 仍在成熟中。保留 recharts 减少迁移风险和组件重写工作量。通过 hook 读取 MUI palette.mode 返回对应色板，实现主题适配。
**备选**: 迁移到 @mui/x-charts（功能不如 recharts 丰富，增加迁移工作量）

### D7: 字体大小三档通过 typography + 主题切换实现

**选择**: 通过切换 MUI `createTheme()` 的 `typography.fontSize` 基准值实现字体大小三档（small=14px、base=16px、large=18px），每次切换生成新的 theme 对象传入 ThemeProvider
**理由**: MUI typography 的 fontSize 属性影响所有使用 typography variant 的 MUI 组件。但现有代码中存在 144+ 处内联 `var(--font-size-*)` CSS 变量引用，这些不会被 MUI typography 自动覆盖，必须在全量迁移时替换为 MUI 组件或 `theme.typography.*` 引用。因此字体大小切换需要两步：(1) 切换 MUI theme.typography.fontSize（影响 MUI 组件），(2) 确保所有文本均使用 MUI 组件或 `sx={{ typography: '...' }}`（消除内联 CSS 变量依赖）。
**备选**: 使用 CSS 媒体查询（与 MUI 主题系统不兼容）；仅依赖 MUI typography 而不替换内联变量（会导致非 MUI 组件字体不随切换变化）

### D8: MUI spacing 和 shape 自定义

**选择**: 将 MUI `createTheme()` 的 `spacing` 基准设为 4px（`spacing(1) = 4px`），`shape.borderRadius` 设为 6px
**理由**: 现有设计系统使用 4px 间距网格和 6px 圆角（见 `theme.css` 中 `--space-1` 到 `--space-12` 和 `--radius`）。MUI 默认 spacing 为 8px、borderRadius 为 4px。通过自定义保持与现有布局密度的一致性，减少迁移时的视觉偏移。
**备选**: 使用 MUI 默认值（8px spacing、4px radius）——会导致布局变松、圆角变小，与现有设计密度不一致

### D9: CssBaseline 延迟启用

**选择**: 迁移期间不渲染 `<CssBaseline />`，最终清理阶段（删除 theme.css 后）才启用
**理由**: CssBaseline 的全局 reset（body font-size: 1rem=16px、background、color）与 theme.css 的 reset（body font-size: 14px、自定义背景色）冲突。迁移期间保留 theme.css 的 reset 确保未迁移组件正常工作。迁移完成后删除 theme.css 并启用 CssBaseline 接管全局 reset。
**备选**: 立即启用 CssBaseline（导致 body font-size 从 14px 跳到 16px，影响所有未迁移组件）

### D10: Emotion 注入顺序控制

**选择**: 使用 `CacheProvider` + `createCache({ insertionPoint })` 控制 Emotion 样式注入位置
**理由**: Emotion 默认将 `<style>` 标签追加到 `<head>` 末尾，可能覆盖 theme.css 的样式。通过 `insertionPoint` 指定注入位置在 theme.css 之后，确保 MUI 样式可以覆盖 theme.css（对于已迁移组件），而 theme.css 的样式对未迁移组件仍然生效。
**备选**: 不控制注入顺序（可能导致样式优先级不确定，调试困难）

### D11: 兼容层过渡方案

**选择**: 创建 `mui-bridge.css` 临时文件，将原有 CSS 变量映射到 MUI 主题值，迁移期间作为新旧系统桥梁
**理由**: 144 处内联 `var()` 引用不可能一次性替换。兼容层允许逐组件迁移，迁移期间应用始终可用。硬性退出条件：`grep "var(--" --include="*.tsx"` 返回 0 结果时强制删除。
**备选**: Big Bang 全量替换（风险集中，回退困难）；逐组件同步替换无兼容层（迁移期间部分组件样式断裂）

### D12: 保留原生 HTML5 DnD

**选择**: 保留原生 HTML5 Drag and Drop API，适配到 MUI 组件 DOM 结构
**理由**: 当前 DnD 极简（4 个 handler，无排序、无嵌套拖放），原生 API 在 MUI 组件上完全可用（MUI 组件就是标准 HTML 元素）。`.drag-over` CSS 类改用 `sx` prop 实现。引入 @dnd-kit/core 增加依赖且该库处于维护模式，对简单场景不值得。
**备选**: 引入 @dnd-kit/core（增加 ~20KB gzipped，需重写拖拽逻辑，库处于维护模式）

### D13: useChartTheme 渐进迁移

**选择**: 迁移期间 ColorModeContext 继续设置 `data-theme` 属性（useChartTheme 的 MutationObserver 依赖），最终阶段将 useChartTheme 改为从 `useTheme()` 读取并移除 MutationObserver
**理由**: useChartTheme 通过 MutationObserver 监听 `data-theme` 属性变化来更新图表色板。如果迁移期间停止设置 `data-theme`，图表颜色不会随主题切换更新。渐进迁移确保迁移期间图表主题适配功能不中断。
**备选**: 立即重写 useChartTheme（需先完成 ColorModeContext 实现，但迁移期间其他组件可能尚未迁移完成）

## Risks / Trade-offs

- **[Bundle 体积增大]** MUI 库体积较大（~300KB gzipped），需通过 tree-shaking 和按需导入控制。→ 缓解：使用 `@mui/material` 的 named import，Vite 的 tree-shaking 能力较好
- **[视觉风格突变]** 从 Linear/Vercel 风格切换到 Material Design，用户可能不适应。→ 缓解：Material Design 是主流设计语言，用户认知度高
- **[迁移范围大]** 28 个组件 + 2400 行 CSS 全量替换，工作量大。→ 缓解：按组件类别分批迁移（基础设施 → 表格 → 模态框 → 其他），每批完成后运行测试验证
- **[recharts 与 MUI 样式冲突]** recharts 使用 SVG 渲染，与 MUI 的 CSS-in-JS 样式系统独立。→ 缓解：通过 useChartTheme hook 桥接，不依赖 MUI 的 styled API
- **[测试用例需更新]** 现有测试使用 @testing-library/react 查询自定义类名和结构。→ 缓解：测试逻辑不变，只更新组件引用和查询方式（如 getByRole 替代 getByClassName）
- **[CRITICAL: CSS 变量内联引用断裂]** 现有代码中有 144+ 处内联 `var(--font-size-*)`、`var(--surface-*)`、`var(--space-*)` 等 CSS 变量引用，删除 `theme.css` 后这些引用将全部失效。→ 缓解：在全量迁移时必须逐一替换为 MUI 主题值（`theme.typography.*`、`theme.palette.*`、`theme.spacing(*)`）或 MUI 组件属性，不能遗漏
- **[字体大小系统不匹配]** MUI `typography.fontSize` 仅影响使用 MUI typography variant 的组件，非 MUI 组件或内联样式中的 `var(--font-size-*)` 不会自动跟随。→ 缓解：D7 方案要求全量替换内联 CSS 变量引用，确保所有文本均通过 MUI 主题系统控制
- **[拖拽功能视觉回归]** 现有拖拽功能（Dock 列表、RepoRow 拖拽）依赖特定 DOM 结构和 CSS 类名（`.drag-over`），迁移到 MUI 组件后 DOM 结构变化可能导致拖拽行为异常。→ 缓解：保留原生 HTML5 DnD，`.drag-over` 改用 `sx` prop，迁移每个含拖拽的组件后立即验证
- **[布局密度规范违规]** MUI 默认 spacing（8px）和 borderRadius（4px）与现有设计系统（4px spacing、6px radius）不一致，直接使用默认值会导致布局变松、圆角变小。→ 缓解：D8 通过 `createTheme()` 自定义 spacing 和 shape.borderRadius
- **[测试基础设施缺少 ThemeProvider]** 现有测试未包裹 MUI ThemeProvider，迁移后组件在测试中无法访问 MUI 主题上下文，将抛出错误。→ 缓解：在 `test-setup.ts` 中添加全局 ThemeProvider wrapper，确保所有测试用例自动获得 MUI 主题上下文
- **[main.tsx 入口点未更新]** `main.tsx` 当前导入 `theme.css` 并直接渲染 App，迁移后需移除 CSS 导入并注入 ThemeProvider。若遗漏，应用将无法获得 MUI 主题。→ 缓解：在任务清单中明确包含 main.tsx 更新任务
- **[useChartTheme 重写复杂度]** 现有 `useChartTheme` hook 使用 MutationObserver 监听 DOM 属性变化来检测主题切换，迁移后需改为读取 MUI ColorModeContext。重写涉及监听机制的根本性变化，可能引入时序问题。→ 缓解：D13 渐进迁移方案，迁移期间保留 data-theme 属性，最终阶段再重写
- **[CRITICAL: CssBaseline 与 theme.css 全局 reset 冲突]** CssBaseline 设置 body font-size: 1rem(16px)，theme.css 设置 14px。两者同时启用会导致未迁移组件字体跳变。→ 缓解：D9 延迟启用 CssBaseline，迁移完成后才启用
- **[Emotion 样式注入顺序]** Emotion 默认注入 `<head>` 末尾，可能与 theme.css 选择器优先级冲突。→ 缓解：D10 使用 CacheProvider + insertionPoint 控制注入顺序
- **[兼容层固化]** 临时兼容层文件可能变成永久文件。→ 缓解：D11 设定硬性退出条件（grep var(-- 在 .tsx 中返回 0）
