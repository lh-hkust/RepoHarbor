---
comet_change: settings-batch4
role: technical-design
canonical_spec: openspec
---

## Context

设置模块审计发现 108 个问题，前三批修复了 8 个，部分修复 9 个，仍有 91 个未修复。本批次系统性解决剩余问题，涉及前端 UI（SettingsView.tsx、ConfigContext.tsx、i18n.ts）、后端（settings API、config 模型、repository trait）和新增依赖（toml crate）。当前代码基于 `comet/settings-optimization` 分支最新进展并已合入 origin/main。

现有架构约束：
- 设置存储使用 SQLite `settings` 表（key-value），通过 `ConfigRepository` trait 抽象
- 前端使用 MUI v6（`@mui/material: ^6.5.0`）+ React 18，设置页通过 `ConfigContext` 管理状态。MUI v6 支持 `CssVarsProvider` 用于 CSS 变量主题。
- 配置导入/导出使用 JSON schemaVersion 4 格式
- 设置分三层生效：Tier 1 即时、Tier 2 保存后、Tier 3 需重启

## Goals / Non-Goals

**Goals:**
- 统一设置界面视觉风格（8px 网格、Card 包裹、标题层级、响应式）
- 补全设置字段帮助文本和加载骨架屏
- 事务化批量设置更新，消除部分写入风险
- 补全 ConfigSettings 缺失字段（log_level、webhook_*等）
- 支持选择性导出和 TOML 格式
- 移除 CSS `!important` 声明
- 错误传播而非静默吞掉

**Non-Goals:**
- 不重构设置页为独立路由组件（保持单页 Tab 结构）
- 不引入新的状态管理库（继续使用 ConfigContext）
- 不修改 SQLite schema（不新增表，仅扩展 settings key-value）
- 不实现配置文件热加载（保持重启生效策略）
- 不修改托盘菜单行为

## Decisions

### D1: 8px 间距网格通过 MUI theme 实现

**选择**: 在 MUI theme 中配置 `spacing: 8`，所有间距通过 `theme.spacing(1)` (8px)、`theme.spacing(2)` (16px) 等使用。

**替代方案**: 使用硬编码像素值 — 拒绝，因为无法全局调整且易出错。

**理由**: MUI spacing 函数已在项目中使用，只需统一所有组件使用 `theme.spacing()` 而非硬编码值。

**间距变更**: 当前 theme 的 `spacing: 4`，改为全局 `spacing: 8`。评估对现有组件的影响 — 如果有组件受影响，仅对该组件应用局部覆盖 `theme.spacing(0.5)`（= 4px）。Settings 页面应使用新的 `spacing: 8`（8px）以保持间距一致。

### D2: 设置 Tab 用 Card 包裹，子区域用 Box+Divider

**选择**: 每个设置 Tab 页面（general/sync/advanced/log）用 `<Card>` + `<CardContent>` 包裹作为顶层视觉容器，Card 内 `padding` 使用 `theme.spacing(3)` (24px)。Tab 内的子区域 SHALL 使用 `<Box>` + `<Divider>` 分隔，SHALL NOT 嵌套 Card，避免视觉沉重。

**替代方案**: 所有层级都用 Card — 拒绝，嵌套 Card 导致视觉沉重和阴影叠加。使用 `<Paper>` — 拒绝，Paper 无内置 padding，需手动管理。

**理由**: Card 组件提供一致的阴影、圆角和 padding，语义上适合独立 Tab 内容区域。子区域用 Box+Divider 足够轻量，避免嵌套 Card 的视觉负担。

### D3: CSS Variables 实现动态主题颜色

**选择**: 使用 CSS 自定义属性（variables）实现动态自定义颜色，结合 MUI `createTheme()` 处理静态覆盖。

**替代方案**: 仅使用 `createTheme()` — 拒绝，`createTheme()` 在应用初始化时生成静态主题，用户自定义颜色（`custom_primary`、`custom_secondary`）在运行时变化，无法被静态主题覆盖。仅使用 `sx` prop — 拒绝，`!important` 在全局 `<style>` 标签中，`sx` prop 的内联优先级可能不足以覆盖。

**理由**: `createTheme()` 生成静态主题，无法覆盖运行时动态颜色。CSS 变量提供运行时灵活性，与 `createTheme()` 静态覆盖互补。

**实现**:
1. 在 `document.documentElement.style` 上定义 CSS 变量：
   - `--custom-primary`（默认值：theme primary 颜色）
   - `--custom-secondary`（默认值：theme secondary 颜色）
2. 用户更改颜色时更新 CSS 变量：`document.documentElement.style.setProperty('--custom-primary', newColor)`
3. 在 `createTheme()` 中引用 CSS 变量并设置 fallback：
   ```typescript
   components: {
     MuiButton: {
       styleOverrides: {
         root: {
           '&.custom-primary': { backgroundColor: 'var(--custom-primary, #1976d2)' }
         }
       }
     }
   }
   ```
4. 移除 Settings 组件中所有 `!important` 声明
5. MUI v6（`@mui/material: ^6.5.0`）支持通过 `CssVarsProvider` 使用 CSS 变量主题 — 未来可考虑迁移至 `CssVarsProvider` 获得完整 CSS 变量支持

### D4: 批量设置更新使用 SQLite 事务，定义在 SettingsRepository trait

**选择**: 在 `SettingsRepository` trait 中新增 `batch_set(items: &[(String, String)])` 方法，使用 `BEGIN TRANSACTION` / `COMMIT` / `ROLLBACK` 包裹所有 `INSERT OR REPLACE` 操作。

**替代方案**: 定义在 `ConfigRepository` trait — 拒绝，`ConfigRepository` 负责导入/导出，`SettingsRepository` 负责设置读写，`batch_set` 是设置写操作应属于 `SettingsRepository`。逐条调用 `set()` — 拒绝，无法保证原子性，部分写入失败会导致数据不一致。

**理由**: `SettingsRepository` trait 已有 `set()` 方法，`batch_set()` 是其批量版本，逻辑上属于同一 trait。SQLite 原生事务性能开销极小，且能保证批量写入的原子性。`PUT /api/settings` API 在接收多个设置项时调用 `batch_set()` 而非循环调用 `set()`。

**实现细节**:
- 使用 SeaORM 事务 API：`db.transaction::<_, _, _>(|txn| { ... }).await`
- 空 `items` 向量：直接返回 `Ok(())`，不启动事务
- 单项失败：收集失败项的索引和错误信息，继续处理剩余项，返回聚合错误
- Panic 安全：SeaORM 事务在 panic 时自动回滚（Drop impl）
- 事务隔离级别：默认（Read Committed）

### D5: auto_start 以 OS 注册表为唯一真值源

**选择**: `auto_start` 的读取、写入均直接操作注册表。数据库 `settings` 表中的 `auto_start` 仅作为 UI 加载时的初始缓存，不作为控制自启行为的依据。

**替代方案**: 以数据库为准，定期同步到注册表 — 拒绝，引入双重真值源，存在不一致风险。

**理由**: 注册表是操作系统的权威来源，直接读写注册表消除了一致性问题。数据库缓存仅用于减少 UI 加载时的注册表读取延迟。

**写入顺序**:
1. 先写入注册表/plist
2. 注册表写入成功后，写入数据库
3. 数据库写入失败时，回滚注册表变更（补偿操作：删除注册表项）
4. 注册表写入失败时，立即返回错误，不触碰数据库

### D6: db_path 标记为 Tier 3 需重启

**选择**: `db_path` 修改后系统提示用户重启，不在运行时自动迁移数据。设置 API 接受 `db_path` 修改但标记为"待重启生效"。

**替代方案**: 运行时自动迁移 — 拒绝，数据库连接池和文件锁会导致循环依赖（迁移需要关闭数据库，但关闭数据库需要停止正在运行的服务）。

**理由**: 避免循环依赖是最重要的架构约束。通过标记为 Tier 3，用户明确知道修改需要重启才能生效。

### D7: from_map() 签名变更与调用方错误传播

**选择**: 将 `Settings::from_map()` 签名从 `fn from_map(map: &serde_json::Value) -> Self` 改为 `fn from_map(map: &serde_json::Value) -> Result<Self, SyncException>`。更新全部 11 处调用点以传播错误。

**替代方案**: 保持 `from_map()` 返回 `Self` — 拒绝，当前使用 `unwrap_or_default()` 静默吞掉缺失字段，掩盖配置错误。保持调用方 fallback — 拒绝，违反错误传播要求，用户无法得知配置无效。

**理由**: 当前 `from_map()` 静默使用 `unwrap_or_default()` 处理缺失字段，掩盖配置错误。改为 `Result` 允许将错误正确传播给调用方。

**实现**:
1. 修改 `from_map()` 验证每个字段，无效值时返回 `Err(SyncException::ConfigError(msg))`
2. 更新全部 11 处调用点：
   - `config.rs`：`Settings::from_map(&config_data)?`
   - `settings.rs` 路由：`Settings::from_map(&body)?`
   - 测试：`Settings::from_map(&test_data).unwrap()`
3. 移除不存在的 `unwrap_or_else(|e| Settings::default())` 模式 — 该模式在代码库中不存在
4. 调用方应将错误映射为适当的 HTTP 状态码（用户输入错误 400，内部错误 500）

### D8: TOML 导出使用 toml crate

**选择**: 在 `Cargo.toml` 中添加 `toml = "0.8"` 依赖。导出时根据 `format` 参数选择 JSON 或 TOML 序列化。

**替代方案**: 手动构建 TOML 字符串 — 拒绝，易出错且不支持嵌套结构。使用 `serde_toml` — 拒绝，`toml` crate 已包含 serde 支持。

**理由**: `toml` crate 是 Rust 生态中最成熟的 TOML 库，支持 serde 序列化/反序列化，与现有的 `serde_json` 使用方式对称。

### D9: 键盘快捷键通过 keydown 事件监听

**选择**: 在 SettingsView 组件中添加 `useEffect` 监听 `keydown` 事件，根据按键组合触发保存/取消操作。使用 `event.preventDefault()` 拦截 Ctrl+S。

**替代方案**: 使用 `react-hotkeys-hook` 库 — 拒绝，引入额外依赖且功能过剩。

**理由**: 原生 `keydown` 事件监听足够简单，且不需要额外依赖。Ctrl+S 拦截通过 `preventDefault()` 实现。

**检测方案**:
- 单行输入框：`multiline` prop 为 `false` 或 undefined → Enter 提交表单
- 多行输入框：`multiline` prop 为 `true` → Enter 插入换行，Ctrl+Enter 提交表单
- Modal 对话框打开时：使用 React Context（`DialogContext`）跟踪是否有 Dialog 打开。打开时抑制全局 Enter/Esc 快捷键。
- 受影响的对话框：RepositoryDialog、EditPreviewDialog、ConfirmDialog、TokenVerifyDialog、ColorPickerDialog、HelpDialog

### D10: 骨架屏使用 MUI Skeleton 组件

**选择**: 在设置数据加载状态时渲染 `<Skeleton variant="rectangular" />` 组件，模拟表单布局。

**替代方案**: 使用 CircularProgress — 拒绝，不提供布局占位，用户体验差。使用自定义 CSS 动画 — 拒绝，重复造轮子。

**理由**: MUI Skeleton 组件开箱即用，支持 `variant="rectangular"` 模拟输入框，`variant="text"` 模拟文本，与 MUI 主题集成。

**实现**:
- 数据加载开始时记录 `loadStartTime`
- 加载完成时：如果 `Date.now() - loadStartTime < 300`，使用 `setTimeout(remaining)` 延迟隐藏骨架屏
- 加载失败时：骨架屏以 `transition: opacity 200ms ease-out` 淡出，然后显示错误信息
- 使用 `useState` 管理 `showSkeleton` 和 `showError` 状态

### D11: 拖拽排序使用 @dnd-kit/sortable

**选择**: 在设置页渡口列表中使用 `@dnd-kit/sortable` 实现拖拽排序。

**替代方案**: 使用 `react-beautiful-dnd` — 拒绝，该库已停止维护。使用原生 HTML5 Drag and Drop API — 拒绝，实现复杂且无视觉反馈。

**理由**: `@dnd-kit` 是当前 React 生态中最活跃的拖拽库，支持键盘导航和无障碍访问，bundle size 小。

**依赖**: `@dnd-kit/sortable`（排序列表）+ `@dnd-kit/core`（核心原语，`@dnd-kit/sortable` 的 peer dependency）。两者均需添加到 `package.json`。

**失败处理**:
- 乐观更新：拖拽结束时立即重排 UI
- API 调用：将新顺序发送到服务器
- 失败时：将 UI 恢复到拖拽前的顺序，显示 SnackBar 错误"排序保存失败"
- 边界情况：单项列表（≤1）隐藏拖拽手柄；拖拽过程中组件卸载通过 `AbortController` 取消 API 请求

### D12: Webhook URL SSRF 防护

**选择**: 新增 `validate_webhook_url(url: &str) -> Result<(), ConfigError>` 函数，检查 URL 是否指向内网私有 IP 地址（IPv4: 10.0.0.0/8、172.16.0.0/12、192.168.0.0/16、127.0.0.0/8、0.0.0.0；IPv6: fc00::/7、fe80::/10、::1、::）或 localhost。DNS 解析后再次检查解析结果 IP，防止 DNS rebinding。

**替代方案**: 仅检查协议 — 拒绝，无法防止 SSRF。仅检查 IPv4 — 拒绝，遗漏 IPv6 私有地址和 0.0.0.0。

**理由**: SSRF 是严重安全漏洞，Webhook URL 可能被恶意用户用于探测内网服务。完整的 IP 黑名单和 DNS rebinding 防护是必要的。

**实现细节**:
- DNS rebinding：使用 `tokio::net::lookup_host` 进行异步 DNS 解析，解析后将 IP 与黑名单比较
- IPv4-mapped IPv6：使用 `std::net::IpAddr::to_canonical()` 规范化 IPv6 地址后再比较
- 空 webhook_url：跳过 SSRF 检查（视为"未配置 webhook"）
- 黑名单：127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 0.0.0.0/8, ::1/128, fc00::/7, fe80::/10, ::/128

### D13: 增量导入通过 merge_mode 参数

**选择**: 导入 API 新增 `merge_mode` 查询参数（`full` 或 `incremental`），默认 `full`。`incremental` 模式下仅更新导入文件中包含的配置组，保留其他组的现有数据。

**替代方案**: 始终全量覆盖 — 拒绝，用户可能只想导入部分配置。

**理由**: 增量导入允许用户灵活地迁移部分配置，不影响其他配置组。

**孤儿清理范围**:
- 适用：`repository_id` 在 `repositories` 表中不再存在的同步任务记录
- 适用：`dock_id` 在 `docks` 表中不再存在的同步任务记录
- 不适用：用户设置（Settings 表）
- 不适用：仓库配置（repositories 表）
- 不适用：渡口配置（docks 表）
- 清理在增量导入中执行，在字段写入成功之后运行

### D14: import_config() 事务安全

**选择**: 将 `import_config()` 包裹在数据库事务中。使用 `db.transaction::<_, _, _>(|txn| { ... }).await` 确保原子性。

**替代方案**: 逐字段写入无事务 — 拒绝，任一写入失败会导致数据库处于不一致的部分数据状态。

**理由**: 当前 `import_config()` 逐字段写入无事务保护。任一写入中途失败，数据库将处于不一致的部分数据状态。

**实现**:
1. 开启事务
2. 在事务上下文中写入所有配置字段
3. 成功时提交，失败时自动回滚
4. 成功提交后刷新内存缓存：`settings_store.write().await.update_from(new_settings)`
5. 失败时返回详细错误（哪些字段失败、原因）

### D15: 测试覆盖策略

**选择**:
- 前端：每个新增交互（键盘快捷键、拖拽排序、颜色选择器、骨架屏、响应式）需要 ≥1 个单元测试
- 后端：`from_map()` 签名变更、`batch_set()` 事务回滚、`import_config()` 事务、SSRF 边界情况 — 均需测试
- 集成：Settings 页面端到端保存/加载循环测试
- 目标：新增/修改代码行覆盖率 ≥80%

**理由**: 26 项设计决策涉及前端交互、后端事务、安全防护等多个维度，需要全面的测试覆盖以确保质量。

### D16: config_to_settings() 硬编码字段修复

**选择**: 修复 `config_to_settings()` 中硬编码为 `None` 的 16 个字段，改为从 `ConfigSettings` 正确映射。

**理由**: 当前 `config_to_settings()` 将以下 16 个字段硬编码为 `None`：
- `custom_primary`, `custom_secondary`, `dock_bar_position`, `dock_bar_size`, `dock_orientation`, `dock_sorting`, `dock_theme`, `auto_start`, `minimize_to_tray`, `start_minimized`, `webhook_url`, `webhook_events`, `webhook_payload_template`, `webhook_retry_count`, `webhook_timeout`, `enable_notifications`

全部 16 个字段必须从 `ConfigSettings` 正确映射，而非硬编码。

### D17: TOCTOU 评估

**选择**: 当前代码库的 Settings 中不存在 check-then-write 模式。`set()` 方法直接写入，不做预检查。因此 TOCTOU 防护不适用于当前代码。如果未来引入 check-then-write 模式，必须在同一事务内使用 `SELECT ... FOR UPDATE`。

**理由**: TOCTOU（Time-of-Check to Time-of-Use）漏洞需要先检查再写入的模式才存在。当前 Settings 代码直接写入，无预检查，不存在 TOCTOU 风险。

### D18: 颜色选择器组件

**选择**: 使用 HTML5 `<input type="color">` + `<TextField>` 作为 hex 输入。不使用 MUI X ColorPicker（需要 MUI X Pro 许可证）。

**替代方案**: 使用 MUI X ColorPicker — 拒绝，需要 MUI X Pro 商业许可证。

**理由**: 原生 HTML5 颜色选择器无需额外依赖，`<TextField>` 提供 hex 格式验证。

**组件细节**:
- 颜色选择器弹窗：原生浏览器颜色选择器
- Hex 输入：`<TextField>`，`#RRGGBB` 格式验证
- 无效 hex：显示错误文本，禁用 Save 按钮

### D19: 响应式布局

**选择**: 使用 MUI `useMediaQuery` + `useTheme` 进行断点检测。

**理由**: Settings 页面需要适配不同屏幕尺寸。

**实现**:
- 窄屏（< 600px）：Tabs 水平滚动（`overflowX: 'auto'`），Card 全宽，字段单列
- 宽屏（≥ 960px）：字段双列（`display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2`）
- 中屏（600-959px）：字段单列，Card 全宽

### D20: 危险区域 Alert 容器

**选择**: 使用 `<Alert severity="warning">` 作为容器。将操作按钮作为子元素放置（非 `action` prop）。垂直布局，`sx={{ '& .MuiAlert-message': { width: '100%' } }}`。

**理由**: Alert 组件提供语义化的警告样式，比 Card 更适合危险操作区域。

### D21: i18n 翻译键

**选择**: 为所有设置字段添加帮助文本和占位符翻译。

**翻译键**:
- 帮助文本：`settingsHelp<FieldName>`（如 `settingsHelpWebhookUrl`、`settingsHelpLogLevel`）
- 占位符：`settingsPlaceholder<FieldName>`
- 全部 30+ 设置字段需要帮助文本翻译
- `en` 和 `zh-CN` 翻译均需提供

### D22: log_level 选项

**选择**: 日志级别选项为 `trace`、`debug`、`info`、`warn`、`error`（5 个级别）。`trace` 最详细，`error` 最简略。

### D23: PERSIST-008 设计

**选择**: `batch_set()` 成功后，前端调用 `GET /api/settings` 获取最新服务器状态。确保前端反映实际持久化的值，而非仅提交的表单数据。使用 `useEffect` 在成功保存后触发获取请求。

**理由**: 保存后重新获取服务器数据可防止前端状态与服务器实际状态不一致。

### D24: CFG-011 解决方案

**选择**: 将 `gitlab_instances` 从 Settings 数据库移至环境变量 `REPOHARBOR_GITLAB_INSTANCES`（JSON 数组格式）。启动时读取。如果未设置环境变量，默认为空数组。这从 Settings UI 中移除了非用户面向的参数。

**理由**: `gitlab_instances` 是部署级配置，不应出现在用户设置界面中。

### D25: 版本兼容性设计

**选择**: 导出的配置包含 `schemaVersion: 1`。导入时检查：
- 低版本：尝试迁移（字段重命名、格式变更）
- 高版本：拒绝并提示"请升级应用版本"
- 相同版本：直接导入
- 迁移失败：中止，保持原配置不变

### D26: 非保存类前端异常处理

**选择**: 在 Settings 页面周围使用 React Error Boundary。捕获颜色选择器、拖拽排序、骨架屏等组件的渲染错误。显示降级 UI，包含错误信息和"重试"按钮。将错误记录到控制台以便调试。

### D27: 迁移降级设计

**选择**: 当配置迁移失败时，保持原配置不变，向用户显示错误信息，列出无法迁移的字段。不部分应用迁移结果。

**理由**: 部分迁移可能导致配置不一致，全量回滚更安全。

## Risks / Trade-offs

- **[R1] 批量事务性能**: 大量设置项的事务写入可能比逐条写入慢 → 影响极小，设置项通常不超过 30 个，SQLite 事务开销在毫秒级。

- **[R2] auto_start 注册表读取延迟**: 每次查询自启状态都读注册表可能比读数据库慢 → 注册表读取在 Windows 上通常 < 1ms，可接受。UI 加载时使用数据库缓存值作为初始显示，异步从注册表刷新。

- **[R3] db_path 需重启策略**: 用户修改 db_path 后需要手动重启，体验不如自动迁移 → 安全性优先于便利性。提示信息明确告知用户需要重启。

- **[R4] toml crate 依赖体积**: 新增 toml crate 会增加二进制体积 → toml crate 体积约 200KB，对总体积影响可忽略。

- **[R5] @dnd-kit 新依赖**: 引入前端新依赖 → @dnd-kit tree-shakeable，实际 bundle 增加约 30KB gzip，可接受。

- **[R6] from_map() 签名变更适配**: 将 `from_map()` 签名改为 `Result<Self, SyncException>` 并更新全部 11 处调用点 → 影响范围可控，调用点有限，可一次性全部适配。

## Migration Plan

1. **后端先行**: 先实现 `batch_set()` 事务化方法（在 `SettingsRepository` trait 上）和修复 `from_map()` 调用方错误传播，因为前端依赖 API 行为
2. **配置字段补全**: 在 ConfigSettings 中添加缺失字段，更新 `config_to_settings()` 映射所有新字段，更新 API 的读写逻辑
3. **导出增强**: 添加 TOML 格式支持和选择性导出参数，补全 SSRF 防护
4. **前端视觉打磨**: 统一间距、Card 包裹（Tab 级）、Box+Divider（子区域）、移除 !important（通过 CSS 变量 + createTheme()）
5. **前端效率增强**: 键盘快捷键（Enter 仅单行）、帮助文本、骨架屏（最小 300ms）、拖拽排序（带手柄）
6. **测试验证**: 每个步骤完成后运行 `cargo test` 和 `npm test` 验证

**回滚策略**: 所有变更在 `comet/settings-batch4` 分支上，可通过 `git revert` 回滚。无 DB schema 变更，无需数据迁移回滚。

## Open Questions

- ~~`gitlab_instances` 外部参数是否应存入配置文件还是保持环境变量？（CFG-011）~~ — 已解决：移至环境变量 `REPOHARBOR_GITLAB_INSTANCES`（见 D24）。
- `webhook_payload_template` 是否应包含在导出中？— 默认包含，但用户可通过选择性导出排除。

## Round 2 P1 Findings Coverage

以下 Round 2 P1 审计发现已由本设计覆盖：

| Finding | 设计决策 | 状态 |
|---------|----------|------|
| FBR-003 | D10（骨架屏） | 已覆盖 |
| FBR-004 | SnackBar 确认 | 已覆盖 |
| FBR-005 | SnackBar 错误 | 已覆盖 |
| FBR-006 | D10（加载状态） | 已覆盖 |
| ERR-007 | D7（错误信息） | 已覆盖 |
| ERR-009 | D9（网络重试） | 已覆盖 |
| PERSIST-001 | D14（缓存刷新） | 已覆盖 |
| PERSIST-008 | D23（PERSIST-008） | 已覆盖 |
| PERSIST-010 | D27（迁移降级） | 已覆盖 |
| CFG-011 | D24（CFG-011） | 已覆盖 |
| TOCTOU | D17（不适用） | 已覆盖 |
