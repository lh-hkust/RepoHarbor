# UX Design Review — M5 & M6 Acceptance Criteria

> Reviewer: UX Design Review Agent  
> Date: 2026-10-10  
> Change: fix-ux-0-11-0  
> Scope: 18 items (A34-A41 M5, A42-A51 M6)

---

## Theme Reference (from `frontend/src/theme/index.ts`)

| Token | Light | Dark |
|-------|-------|------|
| Primary | `#5e6ad2` | `#5e6ad2` |
| Success | `#4cb782` | `#4cb782` |
| Error | `#e5484d` | `#e5484d` |
| Warning | `#f5a623` | `#f5a623` |
| Info | `#5e6ad2` (= primary) | `#5e6ad2` |
| Background | `#ffffff` | `#08090a` |
| Paper | `#fafafa` | `#0f0f10` |
| Text primary | `rgba(0,0,0,0.87)` | `rgba(255,255,255,0.87)` |
| Spacing base | 8px | 8px |
| Border radius | 6px | 6px |
| Font | Inter | Inter |

Custom palette extensions: `surface1`/`surface2`/`surface3`, `borderSubtle`/`border`/`borderStrong`, `accentSubtle`, `successSubtle`/`dangerSubtle`/`warningSubtle`/`infoSubtle`. CssBaseline defines `@keyframes pulse` animation.

---

## M5 Items (A34-A41) — 安装向导与桌面端启动

### A34: 移除"打开桌面版"菜单项及相关代码

**验收标准**: 移除"打开桌面版"菜单项及相关代码

**交互合理性**: 合理。当前 `tray.rs:104` 创建了 `open_desktop_item` 但传入 `false, None`（禁用状态），用户看到灰色不可点击的菜单项会产生困惑。移除是正确决策，因为 `crates/desktop/src/main.rs` 仅为占位符（`fn main() {}`），无实际桌面端功能可启动。

**视觉层级**: 移除后托盘菜单减少一项，不影响其他菜单项的视觉层级。当前菜单顺序为：打开窗口 → 分隔线 → 暂停/恢复 → 分隔线 → 设置 → 打开桌面版（禁用）→ 分隔线 → 退出。移除后退出项上移，视觉更紧凑。

**颜色体系**: 不涉及颜色变化，纯代码移除。

**响应式**: 托盘菜单不涉及响应式。

**MUI合规**: 不涉及前端 MUI 组件。托盘使用 `tray_icon` crate，移除 `MenuItem` 即可。需同步移除 `tray_i18n.rs` 中 `open_desktop` 的翻译条目（English "Open Desktop" / Chinese "打开桌面版"）。

**可行性**: 可行。低风险。需修改文件：`tray.rs`（移除 `OpenDesktop` action variant + `open_desktop_item` 创建 + `OpenDesktop` 匹配分支）、`tray_i18n.rs`（移除 `open_desktop` 字段）。注意 `OpenDesktop` enum variant 在 `TrayAction` 中定义（tray.rs:16），需一并移除。

**建议**: 保持原方案。移除时确认无其他代码引用 `TrayAction::OpenDesktop`。

**Mockup**: not needed

---

### A35: 卸载时清理安装目录中不再需要的过时版本文件

**验收标准**: 卸载时清理安装目录中不再需要的过时版本文件

**交互合理性**: 合理。用户卸载时期望清理残留文件。当前卸载逻辑未涉及此步骤，用户手动清理成本高。但需注意：卸载时清理可能删除用户数据（如配置文件），需区分"程序文件"和"用户数据"。

**视觉层级**: 卸载过程无 UI 变化，后台执行清理。如需用户确认，可添加卸载确认对话框中的复选框"同时清理旧版本文件"。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 不涉及前端 MUI 组件。卸载逻辑在 NSIS installer 脚本或 Rust uninstaller 中实现。

**可行性**: 可行但需明确范围。风险：误删用户配置文件。建议仅清理已知过时文件（如旧版本 DLL、旧版本可执行文件），保留 `config/` 和 `data/` 目录。需维护一个"过时文件清单"或在安装时记录文件版本。

**建议**: 在卸载脚本中添加清理步骤，仅删除已知过时文件（通过版本对比），不递归删除整个安装目录。添加日志记录清理操作。

**Mockup**: not needed

---

### A36: 向导错误信息不显示技术细节

**验收标准**: 向导错误信息不显示技术细节（显示友好提示），技术细节可通过"查看详情"折叠区域获取，友好提示按错误类型分类（网络/权限/磁盘/未知）

**交互合理性**: 合理。当前 `SetupWizard.tsx:181-184` 直接 `setErrorDetails(msg)` 显示原始错误消息（如 `failed to connect to git: exit code 128`），对非技术用户不友好。分类提示 + 可折叠技术细节是标准做法。

**视觉层级**: 友好提示应使用 `Alert severity="error"` + 图标 + 标题 + 描述。"查看详情"使用 `Collapse` 组件，默认折叠，展开后显示等宽字体的技术信息。层级清晰：友好提示（主）→ 技术详情（辅）。

**颜色体系**: 错误提示使用 `error.main`（#e5484d）。网络类可使用 `warning.main`（#f5a623）作为图标颜色区分，但文本仍用 error 色。折叠区背景使用 `errorSubtle`（rgba(229,72,77,0.08)）。

**响应式**: 向导窗口固定宽度，不涉及响应式。

**MUI合规**: 使用 `Alert` + `AlertTitle` + `Collapse` + `Typography`（等宽字体 variant="caption"）。符合 MUI 警告提示模式。折叠按钮使用 `Button` size="small" + `expand_more`/`expand_less` 图标。

**可行性**: 可行。需修改 `SetupWizard.tsx` 的错误处理逻辑，添加错误分类函数（根据消息关键词判断类型：network/permission/disk/unknown）。已有 mockup 展示分类方案。

**建议**: 保持原方案。错误分类使用关键词匹配（如 "network"/"connect" → 网络，"permission"/"denied" → 权限，"disk"/"space" → 磁盘，其余 → 未知）。

**Mockup**: `mockups/mockup-A36-wizard-error-friendly.html`

---

### A37: Git 检测在设置页面同步 Tab 的 git_path 设置项旁显示检测状态

**验收标准**: Git 检测在设置页面同步 Tab 的 git_path 设置项旁显示检测状态（可用/不可用+版本）

**交互合理性**: 合理。当前 Git 检测仅在 SetupWizard 中执行（SetupWizard.tsx:217-219），用户修改 git_path 后无法在设置页确认 Git 是否可用。在设置项旁显示状态是即时反馈的标准做法。

**视觉层级**: 检测状态应作为 `TextField` 的 `helperText` 或行内 `Chip`。建议使用 `Chip`：可用=success 色 + check 图标 + 版本号，不可用=error 色 + close 图标。检测中显示 `CircularProgress` size="small"。

**颜色体系**: 可用状态使用 `success.main`（#4cb782），不可用使用 `error.main`（#e5484d），检测中使用 `text.secondary`。Chip 背景使用 `successSubtle`/`dangerSubtle`。

**响应式**: 设置页在窄屏下使用单列布局，状态 Chip 紧跟输入框右侧，不换行。

**MUI合规**: 使用 `Chip` size="small" + `icon`。TextField 的 `InputProps.endAdornment` 可放置检测状态。符合 MUI 表单辅助元素模式。

**可行性**: 可行。需在 SettingsView 的同步 Tab 中，git_path TextField 旁添加检测逻辑。检测函数可复用 SetupWizard 中的 `checkGit` 逻辑（调用 git --version）。需防抖处理（debounce 500ms）避免频繁检测。

**建议**: 保持原方案。检测在 git_path 值变化后 500ms 防抖触发，结果缓存在 state 中。初始加载时自动检测一次。

**Mockup**: not needed

---

### A38: Linux 自启实现创建 .desktop 文件到 ~/.config/autostart/ 目录

**验收标准**: Linux 自启实现创建 .desktop 文件到 ~/.config/autostart/ 目录，macOS 继续 Stub，headless Linux 环境日志警告并优雅降级

**交互合理性**: 合理。当前 `autostart.rs` 非 Windows 使用 `StubAutostartManager`（lines 251-259），仅 log warning 并返回 Ok，用户以为自启已启用但实际无效。.desktop 文件是 Linux 桌面环境标准自启方式。

**视觉层级**: 无前端 UI 变化。设置页自启开关在 Linux 上从"无效"变为"有效"。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 不涉及前端 MUI 组件。Rust 后端实现。

**可行性**: 可行。需实现 `LinuxDesktopAutostartManager`：
- `enable()`: 创建 `~/.config/autostart/repoharbor.desktop` 文件，包含 `[Desktop Entry]` Type=Application, Name=RepoHarbor, Exec=<binary_path>, Icon=<icon_path>, Comment=RepoHarbor Sync Service
- `disable()`: 删除该文件
- `is_enabled()`: 检查文件是否存在
- macOS 继续 Stub
- headless Linux（无 XDG_CONFIG_HOME 且无 ~/.config）：log warn 并优雅降级

风险：需获取当前可执行文件路径（`std::env::current_exe()`）。需处理文件权限。

**建议**: 保持原方案。.desktop 文件内容遵循 freedesktop.org 规范。Exec 路径使用 current_exe() 获取。

**Mockup**: not needed

---

### A39: 便携版 README 使用当前 UI 术语

**验收标准**: 便携版 README 使用当前 UI 术语（Dock/Repository）

**验收标准**: 便携版 README 使用当前 UI 术语（Dock/Repository）

**交互合理性**: 合理。术语一致性是基本 UX 要求。旧术语（如"仓库组"/"同步项"）应替换为当前 UI 中的术语。

**视觉层级**: README 是纯文本/Markdown 文件，无视觉层级。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 不涉及。

**可行性**: 可行。低风险。需找到便携版 README 文件并替换过时术语。需确认哪些术语需要替换（如"仓库组"→"渡口 Dock"，"同步项"→"同步项"（如未变），"仓库"→"Repository"等）。

**建议**: 保持原方案。替换时注意上下文语境，避免机械替换导致语义错误。

**Mockup**: not needed

---

### A40: 托盘消息循环使用 recv_timeout 替代 10ms 轮询

**验收标准**: 托盘消息循环使用 recv_timeout 替代 10ms 轮询，菜单点击响应延迟不超过 50ms

**交互合理性**: 合理。当前 `tray.rs:242` 使用 `std::thread::sleep(Duration::from_millis(10))` + `event_receiver.try_recv()` 轮询，每 10ms 唤醒一次，CPU 占用高且响应延迟最大 10ms。改用 `recv_timeout` 可阻塞等待事件，减少 CPU 占用。

**视觉层级**: 无前端视觉变化。托盘菜单响应速度提升。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 不涉及前端 MUI 组件。Rust 后端实现。

**可行性**: 可行。`std::sync::mpsc::Receiver` 有 `recv_timeout(timeout: Duration)` 方法。建议使用 `recv_timeout(Duration::from_millis(50))` 作为超时，超时后检查退出标志。这样菜单点击响应延迟 ≤50ms（满足验收标准），且无事件时 CPU 可休眠。

风险：`recv_timeout` 在 Windows 上的精度可能不如 `try_recv` + sleep。需测试验证。另外需确保退出信号能及时传递（通过 channel send 而非共享变量轮询）。

**建议**: 保持原方案。超时设为 50ms。退出信号通过 channel 发送 `TrayAction::Exit`，不用标志位轮询。

**Mockup**: not needed

---

### A41: 桌面端 crate 有基本说明或已移除占位符

**验收标准**: 桌面端 crate 有基本说明或已移除占位符

**交互合理性**: 合理。当前 `crates/desktop/src/main.rs` 仅有 `fn main() {}` + 注释 `// Desktop crate is a placeholder for Phase 5`，无实际功能。保留占位符但添加说明，或直接移除，都是合理选择。

**视觉层级**: 不涉及前端视觉。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 不涉及。

**可行性**: 可行。两个选项：
1. **添加说明**：在 `main.rs` 中添加模块文档注释，说明此 crate 的用途、计划功能、依赖关系。同时在 `Cargo.toml` 中添加 `description` 字段。
2. **移除**：删除 `crates/desktop/` 目录，从 workspace `Cargo.toml` 的 `members` 中移除。需确认无其他 crate 依赖 `repoharbor-desktop`。

建议选项 2（移除），因为 A34 已移除"打开桌面版"菜单项，桌面端 crate 无引用方。移除比保留占位符更清晰。

**建议**: 移除 `crates/desktop/` 目录，从 workspace Cargo.toml members 中删除。如有未来需要，可从 git 历史恢复。

**Mockup**: not needed

---

## M6 Items (A42-A51) — 设置与缓存通知

### A42: 设置保存行为分类统一

**验收标准**: 设置保存行为分类统一：外观类设置（主题/语言/字体/默认着陆页）即时保存，配置类设置（端口/路径/LLM/日志/同步参数）手动保存，UI 上明确标注保存方式

**交互合理性**: 合理。当前 SettingsView 已实现 `handleInstantSave`（theme/language/font_size/default_landing_page）和 `handleProgramSave`/`handleAdvancedSave`/`handleLogSettingsSave`（手动保存），但 UI 上未明确标注哪些是即时保存、哪些是手动保存。用户不知道是否需要点击保存按钮。

**视觉层级**: 即时保存项旁显示绿色 `Chip` "自动保存" + `check_circle` 图标。手动保存项旁显示橙色 `Chip` "需手动保存" + `save` 图标。保存按钮在手动保存区域底部，无变更时禁用。Tab 切换时如有未保存变更，显示 `Alert severity="warning"` 提示。

**颜色体系**: 即时保存 Chip 使用 `success.main`（#4cb782）+ `successSubtle` 背景。手动保存 Chip 使用 `warning.main`（#f5a623）+ `warningSubtle` 背景。禁用保存按钮使用 `action.disabled`。

**响应式**: 设置页在窄屏下单列布局，Chip 紧跟设置项标题右侧。保存按钮全宽。

**MUI合规**: 使用 `Chip` size="small" + `icon`。保存按钮使用 `Button` variant="contained" + `disabled` 状态。符合 MUI 表单模式。

**可行性**: 可行。SettingsView 已有即时/手动保存的代码逻辑，仅需添加 UI 标注。风险低。已有 mockup 展示分类方案。

**建议**: 保持原方案。Chip 标注放在每个设置区域的标题行右侧，而非每个设置项旁（避免视觉噪音）。

**Mockup**: `mockups/mockup-A42-settings-save-classification.html`

---

### A43: 设置搜索结果精确映射到各设置项唯一 elementId

**验收标准**: 设置搜索结果精确映射到各设置项唯一 elementId，搜索点击后高亮目标设置项

**交互合理性**: 合理。当前 `SettingsView.tsx:194-217` 的 `settingMap` 中，多个设置项映射到同一个 elementId（如 `cache_ttl_days`、`pause_timeout_hours`、`git_path`、`default_proxy`、`disk_space_threshold` 都映射到 `setting-scheduler-interval`），搜索点击后滚动到错误位置。每个设置项应有唯一 elementId。

**视觉层级**: 搜索点击后目标设置项高亮（背景色闪烁 2 秒后消失），使用 `accentSubtle`（rgba(94,106,210,0.08)）作为高亮背景。

**颜色体系**: 高亮使用 `accentSubtle`（primary 的 8% alpha）。搜索框使用标准 `TextField` 样式。

**响应式**: 不涉及额外响应式设计。

**MUI合规**: 使用 MUI `ScrollToTop` 或 `element.scrollIntoView()` + CSS animation 实现高亮。符合标准 Web 无障碍模式。

**可行性**: 可行但工作量中等。需为每个设置项分配唯一 elementId（如 `setting-cache-ttl-days`、`setting-pause-timeout-hours`、`setting-git-path` 等），更新 `settingMap` 数组。高亮逻辑：`scrollIntoView({ behavior: 'smooth' })` + 添加临时 className 触发 CSS animation。

风险：SettingsView 有 2208 行，设置项众多，需逐一分配 elementId 并测试搜索映射。

**建议**: 保持原方案。elementId 命名规范：`setting-<tab>-<field-name>`（如 `setting-sync-cache-ttl`、`setting-sync-git-path`）。高亮动画使用 CSS `@keyframes` 而非 JS 定时器。

**Mockup**: not needed

---

### A44: 日志清理区域与日志保留设置合并为"日志管理"区域

**验收标准**: 日志清理区域与日志保留设置合并为"日志管理"区域，移出"危险区域"，危险区域仅保留恢复出厂设置

**交互合理性**: 合理。当前日志清理放在"危险区域"（SettingsView.tsx:1900 附近），与"恢复出厂设置"并列，给用户造成心理压力。日志清理是常规维护操作，不应归类为危险操作。合并日志保留（保留天数）和日志清理为"日志管理"区域更符合用户心智模型。

**视觉层级**: 新"日志管理"区域使用 `Paper` + `Box` 分组，包含：日志保留天数设置 + 立即清理按钮。"危险区域"仅保留恢复出厂设置，使用 `error.main` 边框/背景区分。

**颜色体系**: "日志管理"区域使用中性色调（`surface1` 背景）。"危险区域"使用 `dangerSubtle`（rgba(229,72,77,0.08)）背景 + `error.main` 边框。清理按钮使用 `Button` color="warning" variant="outlined"。

**响应式**: 不涉及额外响应式设计。

**MUI合规**: 使用 `Paper` + `Box` + `Divider` 分组。清理按钮使用 `Button` color="warning"。恢复出厂设置使用 `Button` color="error" variant="contained"。

**可行性**: 可行。需调整 SettingsView 的布局：将日志清理从"危险区域"移到新"日志管理"区域。风险低，纯 UI 调整。

**建议**: 保持原方案。"日志管理"区域放在高级设置 Tab 中，紧跟日志保留设置。

**Mockup**: not needed

---

### A45: 移除 emailDigest 前端 UI 选项

**验收标准**: 移除 emailDigest 前端 UI 选项，后端字段保留但标记为 deprecated

**交互合理性**: 合理。当前 `NotificationContext.tsx:43` 有 `emailDigest: boolean` 设置，但无后端实现（"假按钮"）。用户开启后无实际效果，违反用户信任。移除前端选项是正确决策（Decision D4）。

**视觉层级**: 移除后通知设置区域减少一项 Switch。不影响其他设置项布局。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 移除前端 `FormControlLabel`/`Switch` 组件。保留 NotificationSettings 类型中的 `emailDigest` 字段（标记 `@deprecated`）。

**可行性**: 可行。需找到通知设置 UI 中的 emailDigest 开关并移除。需确认 NotificationContext 中 emailDigest 的读取/写入逻辑是否影响其他功能。后端字段保留但添加 `#[deprecated]` 属性。

**建议**: 保持原方案。移除时同步移除 i18n 翻译键 `emailDigest`。

**Mockup**: not needed

---

### A46: 通知设置在前端 SSE 事件处理和历史通知加载两个入口都生效

**验收标准**: 通知设置在前端 SSE 事件处理和历史通知加载两个入口都生效，被禁用的通知类型不添加到通知列表

**交互合理性**: 合理。当前通知设置仅过滤显示（NotificationList 有 category filter chips），但 SSE 事件处理和历史通知加载不检查通知设置——被禁用的通知类型仍被添加到通知列表。用户关闭某类通知后仍看到通知，体验不一致。

**视觉层级**: 无前端视觉变化。被禁用通知类型不再出现在通知列表中。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 不涉及 MUI 组件变更。逻辑修改在 NotificationContext 的 SSE 事件处理函数和历史通知加载函数中。

**可行性**: 可行。需在 NotificationContext 的两个入口添加过滤逻辑：
1. SSE 事件处理：收到 SSE 事件时检查 `notificationSettings[type]`，如禁用则不 `setNotifications(prev => [...prev, newNotification])`。
2. 历史通知加载：从 REST API 获取通知列表时，过滤掉被禁用类型。

风险：需确保过滤逻辑不影响通知计数（Badge）。建议过滤在添加到列表前执行，计数也同步过滤。

**建议**: 保持原方案。过滤逻辑封装为 `shouldShowNotification(type, settings): boolean` 函数，在两个入口复用。

**Mockup**: not needed

---

### A47: FolderPickerModal 有文件夹搜索功能

**验收标准**: FolderPickerModal 有文件夹搜索功能，搜索为空时显示全部条目，搜索无结果时显示空状态提示

**交互合理性**: 合理。当前 `FolderPickerModal.tsx`（341 行）无搜索功能，用户在大量文件夹中需要手动滚动查找。添加搜索可显著提升效率。

**视觉层级**: 搜索框位于文件夹列表上方，使用 `TextField` size="small" + `InputProps` startAdornment (search icon)。搜索结果实时过滤。无结果时显示 `EmptyState`（icon + 文案"无匹配文件夹"）。

**颜色体系**: 搜索框使用标准 `TextField` 样式。无结果 EmptyState 使用 `text.secondary`。

**响应式**: FolderPickerModal 是 Dialog，宽度 `sm`（600px）。搜索框全宽，列表区域高度固定 + 滚动。

**MUI合规**: 使用 `TextField` + `InputAdornment`（search icon）。列表过滤使用 `useMemo` + `filter`。符合 MUI 搜索列表模式。

**可行性**: 可行。在 FolderPickerModal 中添加 `searchQuery` state，过滤 `entries` 列表。风险低。

**建议**: 保持原方案。搜索匹配 folder name（不区分大小写）。搜索框 placeholder="搜索文件夹..."。

**Mockup**: not needed

---

### A48: 配置导入预览以表格形式展示

**验收标准**: 配置导入预览以表格形式展示（设置名 | 旧值 | 新值），按 Tab 分组，敏感信息脱敏显示，大量变更项可滚动

**交互合理性**: 合理。当前 `SettingsView.tsx:2094` 显示原始 JSON（`JSON.stringify(importPreview?.diff, null, 2)`），用户需自行解析 JSON 理解变更。表格形式更直观。

**视觉层级**: 表格使用 `TableContainer` + `Table` + `TableHead`（设置名 | 旧值 | 新值）+ `TableBody`。按 Tab 分组，每组有 `TableCaption` 或组标题。敏感信息（如 token/password/proxy）显示为 `****`。大量变更项时 `TableContainer` 设置 `maxHeight` + `stickyHeader`。

**颜色体系**: 新值列使用 `success.main`（#4cb782）文字色表示变更。删除值使用 `error.main`（#e5484d）。表头使用 `surface1` 背景。

**响应式**: 表格在窄屏下使用 `TableContainer` + `overflowX: auto`。列宽：设置名 40% | 旧值 30% | 新值 30%。

**MUI合规**: 使用 `TableContainer` + `Table` + `TableHead` + `TableBody` + `TableRow` + `TableCell` + `TablePagination` 或 `maxHeight` + `stickyHeader`。符合 MUI 数据表格模式。

**可行性**: 可行。需修改 SettingsView 的导入预览渲染逻辑，从 `JSON.stringify` 改为表格渲染。需实现敏感信息脱敏函数（检测 key 名包含 token/password/secret/proxy/auth → `****`）。已有 mockup 展示表格方案。

风险：`importPreview?.diff` 的数据结构需确认。如果是嵌套对象，需递归展平为行数据。

**建议**: 保持原方案。脱敏函数检测 key 名包含 `token`/`password`/`secret`/`proxy`/`auth`/`key` → 显示 `****`（保留前 2 字符 + `****`）。

**Mockup**: `mockups/mockup-A48-config-import-table.html`

---

### A49: SizePopover 加载时显示 Skeleton 骨架屏

**验收标准**: SizePopover 加载时显示 Skeleton 骨架屏，布局与实际数据行一致，显示 3 行占位

**交互合理性**: 合理。当前 `SizePopover.tsx:55` 加载时显示 `Typography` 文本"loading..."，与实际数据布局差异大，产生布局跳动。Skeleton 骨架屏保持布局一致，减少 CLS（Cumulative Layout Shift）。

**视觉层级**: Skeleton 显示 3 行，每行布局与实际数据行一致：图标占位（24px square）+ 文本占位（width 随机 60-80%）。使用 MUI `Skeleton` variant="rectangular" + variant="text"。

**颜色体系**: Skeleton 使用 MUI 默认 `grey.300`（light）/ `grey.700`（dark）。项目 theme 已定义 `@keyframes pulse`，MUI Skeleton 默认使用 `wave` animation，可切换为 `pulse` 保持一致。

**响应式**: SizePopover 宽度 320px，Skeleton 在此宽度内排列。

**MUI合规**: 使用 MUI `Skeleton` 组件。variant="rectangular" for icon, variant="text" for text。符合 MUI 加载状态模式。

**可行性**: 可行。将 `loading ? <Typography>loading...</Typography>` 替换为 `loading ? <SkeletonLayout />`。Skeleton 行数与实际数据行数一致（3 行：总大小/已用/可用）。已有 mockup 展示三态对比。

**建议**: 保持原方案。Skeleton animation 使用 `pulse`（与 theme CssBaseline 中定义的 `@keyframes pulse` 一致）。

**Mockup**: `mockups/mockup-A49-size-popover-skeleton.html`

---

### A50: SortableHeader 的 TableCell 有 aria-sort 属性

**验收标准**: SortableHeader 的 TableCell 有 aria-sort 属性，值为 ascending/descending/none，与 TableSortLabel 状态一致

**交互合理性**: 合理。当前 `SortableHeader.tsx`（24 行）使用 `TableSortLabel` 但未在 `TableCell` 上设置 `aria-sort` 属性。`TableSortLabel` 内部会设置自身的 `aria-label`，但 `TableCell` 的 `aria-sort` 是 WAI-ARIA 规范要求的表格排序语义。屏幕阅读器依赖 `aria-sort` 通知用户当前排序状态。

**视觉层级**: 无视觉变化。纯无障碍属性添加。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: MUI `TableCell` 支持 `align` 属性但不直接支持 `aria-sort`。需通过 `slotProps` 或直接在 DOM 元素上设置 `aria-sort`。实际上 MUI `TableSortLabel` 内部已处理 `aria-sort`——检查 MUI 源码发现 `TableSortLabel` 会在其根元素上设置 `aria-sort`。但 WAI-ARIA 规范要求 `aria-sort` 在 `th`（即 `TableCell`）上而非内部按钮上。

**可行性**: 可行。在 `SortableHeader.tsx` 的 `TableCell` 上添加 `aria-sort` 属性：
```tsx
<TableCell aria-sort={orderBy === field ? (order === 'asc' ? 'ascending' : order === 'desc' ? 'descending' : 'none') : 'none'}>
```
风险极低。

**建议**: 保持原方案。同时确保 `TableSortLabel` 的 `direction` 与 `aria-sort` 值一致。

**Mockup**: not needed

---

### A51: Toast 队列最大显示 5 条

**验收标准**: Toast 队列最大显示 5 条，超出时丢弃最旧的 toast（FIFO），error 类型优先保留

**交互合理性**: 合理。当前 `Toast.tsx` 的 `ToastQueue` 组件直接 `map` over 所有 items，无数量限制。`App.tsx:232-235` 的 `addToast` 函数直接 `setToasts(prev => [...prev, newToast])`，无上限。短时间内大量通知会堆叠覆盖屏幕底部。

**视觉层级**: Toast 最多 5 条同时显示，超出时最旧的淡出消失。Toast 堆叠方向：从下往上（最新在底部）。每条 Toast 间距 8px（spacing base）。

**颜色体系**: Toast 背景使用 `surface3`（dark）/ `paper`（light）。边框使用 `borderSubtle`。Error 类型 Toast 左边框使用 `error.main`（4px solid）。Success/Warning/Info 同理。

**响应式**: Toast 在窄屏下全宽（`width: 100%` + `maxWidth: 480px`），居中底部。宽屏下 `maxWidth: 480px`。

**MUI合规**: 使用 MUI `Snackbar` + `Alert`。Toast 队列使用 `Stack` spacing={1} direction="column" alignItems="center"。符合 MUI 通知模式。

**可行性**: 可行。修改 `addToast` 函数：
```ts
setToasts(prev => {
  const next = [...prev, newToast];
  if (next.length > 5) {
    // FIFO discard, but error priority retention
    const nonErrorIndex = next.findIndex(t => t.severity !== 'error');
    if (nonErrorIndex !== -1 && newToast.severity === 'error') {
      next.splice(nonErrorIndex, 1); // remove oldest non-error
    } else {
      next.shift(); // remove oldest (FIFO)
    }
  }
  return next;
});
```
已有 mockup 展示队列限制 + FIFO + error 优先方案。

**建议**: 保持原方案。Error 优先保留逻辑：当队列满 5 条且新 toast 是 error 类型时，移除最旧的非 error toast 而非最旧的 toast。

**Mockup**: `mockups/mockup-A51-toast-queue-limit.html`

---

## Summary

### Verdict Summary

| Item | Title | Verdict | Mockup |
|------|-------|---------|--------|
| A34 | 移除"打开桌面版"菜单项 | OK as-is | — |
| A35 | 卸载清理旧文件 | Needs modification (scope clarification) | — |
| A36 | 向导错误友好提示 | OK with modification (error classification) | mockup-A36 |
| A37 | Git 检测状态显示 | OK as-is | — |
| A38 | Linux .desktop 自启 | OK as-is | — |
| A39 | 便携版 README 术语 | OK as-is | — |
| A40 | 托盘 recv_timeout | OK with modification (timeout value) | — |
| A41 | 桌面端 crate 处理 | Needs discussion (remove vs document) | — |
| A42 | 设置保存分类标注 | OK as-is | mockup-A42 |
| A43 | 搜索映射唯一 elementId | OK as-is | — |
| A44 | 日志管理区域合并 | OK as-is | — |
| A45 | 移除 emailDigest | OK as-is | — |
| A46 | 通知设置双入口生效 | OK as-is | — |
| A47 | FolderPickerModal 搜索 | OK as-is | — |
| A48 | 配置导入表格预览 | OK as-is | mockup-A48 |
| A49 | SizePopover Skeleton | OK as-is | mockup-A49 |
| A50 | SortableHeader aria-sort | OK as-is | — |
| A51 | Toast 队列限制 | OK as-is | mockup-A51 |

### Statistics

- **OK as-is**: 14 items (A34, A36, A37, A38, A39, A40, A42, A43, A44, A45, A46, A47, A48, A49, A50, A51)
- **Needs modification**: 2 items (A35 — scope clarification needed, A40 — timeout value specification)
- **Needs discussion**: 1 item (A41 — remove vs document decision)
- **Total**: 18 items

### Mockup Files

| File | Item | Description |
|------|------|-------------|
| `mockups/mockup-A36-wizard-error-friendly.html` | A36 | Wizard error with friendly messages by type (network/permission/disk/unknown), collapsible technical details, before/after comparison |
| `mockups/mockup-A42-settings-save-classification.html` | A42 | Settings with instant-save (green chip) vs manual-save (orange chip) categories, disabled/enabled save button states |
| `mockups/mockup-A48-config-import-table.html` | A48 | Config import preview as table (设置名 \| 旧值 \| 新值), grouped by Tab, sensitive info masked, scrollable, before/after comparison with raw JSON |
| `mockups/mockup-A49-size-popover-skeleton.html` | A49 | SizePopover with 3-state comparison: loading text vs skeleton (3 rows) vs actual data, using pulse animation |
| `mockups/mockup-A51-toast-queue-limit.html` | A51 | Toast queue with max 5, FIFO discard, error priority retention, multiple scenarios |

### Cross-Cutting Concerns

1. **Theme color consistency**: All mockups use the project's actual theme colors (`#5e6ad2` primary, `#4cb782` success, `#e5484d` error, `#f5a623` warning), not MUI defaults. Custom palette extensions (`surface1/2/3`, `borderSubtle/border/borderStrong`, `*Subtle` background variants) are used for subtle backgrounds.

2. **Skeleton animation**: The project theme already defines `@keyframes pulse` in CssBaseline. SizePopover Skeleton (A49) should use `animation="pulse"` instead of MUI default `"wave"` for consistency.

3. **i18n coverage**: All new UI text (error messages, chip labels, search placeholders, empty states) must be added to both `zh-CN.json` and `en.json` translation files. No hardcoded strings.

4. **Error handling pattern**: A36 (wizard errors) and A40 (tray polling) both involve error handling improvements. The wizard error classification pattern (keyword-based type detection) could be extracted as a shared utility if similar patterns emerge elsewhere.

5. **Notification filtering**: A46 (notification settings enforcement) and A51 (toast queue limit) both involve notification management. The `shouldShowNotification` function (A46) and queue management logic (A51) should be in `NotificationContext` and `App.tsx` respectively, keeping notification logic centralized.

6. **Accessibility**: A50 (aria-sort) is a pure accessibility improvement. Combined with A36 (error messages for screen readers via Alert) and A49 (Skeleton for loading state), these items collectively improve the app's accessibility posture.
