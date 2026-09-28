# FolderPickerModal 改造 — 完整目标规格

## §1 纯自建 modal 模式

### Scenario: 移除原生 picker，纯用自建 modal (A12)

当用户在 FolderPickerModal 中选择目录时
则组件使用纯自建 modal 模式（弹窗浏览），不调用 `window.showDirectoryPicker()`。modal 内使用 GET /api/fs/drives 获取驱动器列表，用户通过盘符下拉、面包屑导航、目录列表点击进入、上级目录按钮、手动输入路径等方式选择目录。调用方（DockFormModal、SettingsView、SetupWizard）调用方式不变（`onSelect`、`onClose` props）。

### Scenario: 调用方适配 (A12)

当开发者修改 DockFormModal、SettingsView、SetupWizard 时
则这三个组件的 FolderPickerModal 调用方式保持不变（`onSelect`、`onClose` props），FolderPickerModal 内部不再有原生 API 与降级 modal 的分支逻辑。

## §2 后端 drives API

### Scenario: 新增 GET /api/fs/drives 端点 — 使用 sysinfo crate (A13)

当开发者修改 `crates/server/src/api/` 时
则新增 `GET /api/fs/drives` 端点，返回 JSON 数组 `[{"drive": "C:", "label": "System", "available_bytes": 123456789}, ...]`。在 `crates/server/Cargo.toml` 添加 `sysinfo` crate 依赖，使用 `sysinfo::Disks::new_with_refreshed_list()` 跨平台枚举驱动器列表（Windows 返回盘符+卷标+可用空间，Linux/macOS 返回挂载点）。端点需要认证（与现有 API 一致）。

### Scenario: drives API 错误处理 (A13)

当 drives API 调用失败时
则返回 `500 Internal Server Error`，错误响应 body 包含结构化错误信息。前端 FolderPickerModal 回退到手动输入框（TextField），用户可手动输入路径。

## §3 modal 改进

### Scenario: 使用实际驱动器列表 (A14)

当 FolderPickerModal 打开时
则驱动器列表来自 GET /api/fs/drives 返回的实际驱动器，不再硬编码 A-Z 26 个字母。每个驱动器显示盘符和可用空间。用户选择驱动器后可浏览子目录。

### Scenario: 移除硬编码 A-Z (A14)

当开发者修改 `frontend/src/components/FolderPickerModal.tsx` 时
则移除 `drives = ['A:', 'B:', ..., 'Z:']` 硬编码列表（约 line 171），替换为从 API 动态获取的驱动器列表。

## §4 路径限制放宽

### Scenario: 设置/向导场景无 dock root 限制 — allow_any 参数 (A15)

当 FolderPickerModal 用于 dock 路径选择（DockFormModal）或设置/向导场景（无 dock 上下文）时
则 system-browse API 新增 `?allow_any=true` 查询参数，显式跳过 dock root 检查。后端 `system_browse` 函数当 `allow_any=true` 时允许浏览任意路径，不受已有 dock root 限制。当前 `roots` 和 `docks` 均为空时已有放行逻辑，但 dock 已存在时仍会限制；`allow_any` 参数确保无论 dock 状态如何都可浏览。FolderPickerModal 在设置/向导场景调用时传递 `allow_any=true`。

### Scenario: dock 内同步项路径仍受限制

当 FolderPickerModal 用于 dock 内同步项的 source_path 选择时
则 system-browse API 仍受 dock root 限制，只能浏览该 dock 根路径下的子目录。此行为不变，确保同步项路径不会超出 dock 范围。

## §5 路径分隔符修复

### Scenario: SetupWizard 使用 navigator.userAgentData 平台检测 (A16)

当开发者修改 `frontend/src/components/SetupWizard.tsx` 时
则路径分隔符通过 `navigator.userAgentData?.platform` 判断（现代 Chromium API），fallback 到 `navigator.platform`。Win32 使用 `\\`，其他平台使用 `/`。移除 line 198 附近的硬编码 `\\default`，改为动态拼接：`${sep}default` 或根据平台使用对应分隔符。注意：`getDefaultRepoPath` 函数已正确使用 `navigator.platform`，需统一迁移到 `userAgentData?.platform` + fallback 模式。

## §6 i18n

### Scenario: 新增 i18n key 双语支持

当开发者添加新的 UI 文案时
则所有新增 i18n key 同时添加到 en.json 和 zh-CN.json，包括：驱动器列表 label、可用空间文本、浏览按钮 tooltip、手动输入路径 placeholder 等。
