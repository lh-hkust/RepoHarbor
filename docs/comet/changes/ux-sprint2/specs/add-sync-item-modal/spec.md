# AddSyncItemModal 重构 — 完整目标规格

## §1 仓库选择器

### Scenario: 添加仓库 Autocomplete 作为第一个字段 (A1)

当开发者修改 `frontend/src/components/AddSyncItemModal.tsx` 时
则组件第一个字段为 MUI `Autocomplete` 仓库选择器，`repoId` prop 从必填变为可选（`repoId?: string`）。Autocomplete 选项来自 `useRepositories()` hook，显示仓库名称和路径。选择仓库后触发 `onRepoChange` 回调。

### Scenario: 从仓库抽屉打开时预选仓库 (A1)

当用户从仓库抽屉（RepositoryView）点击"添加同步项"时
则 AddSyncItemModal 打开时仓库选择器预选当前仓库，且可选择其他仓库。

### Scenario: 从 /sync-items 打开时独立选择仓库 (A1, A11)

当用户在 /sync-items 页面点击"添加同步项"按钮时
则 AddSyncItemModal 打开时仓库选择器为空，用户必须选择仓库才能继续。SyncItemManagementView 的"添加同步项"按钮直接打开 modal（不再跳转到 /repositories）。

## §2 渡口选择器

### Scenario: 始终显示渡口选择器 (A2)

当用户打开 AddSyncItemModal 时
则渡口选择器始终可见，不再受 `showDockSelector = !defaultDockId && !isEdit` 条件控制。选择器预选 `defaultDockId`（如果传入），但用户可修改。选择渡口后加载该渡口的 default_proxy 值用于预填 proxy 字段。

## §3 Item Type 编辑

### Scenario: 编辑模式允许修改 item type (A3)

当用户在编辑模式打开 AddSyncItemModal 时
则 item type 选择器（source/release）可修改。修改 item type 时弹出 `Dialog` 确认对话框，提示"修改类型将丢失当前类型相关配置（如 exclude_patterns、mirror 等）"，确认后清空类型相关字段，取消则恢复原值。

## §4 字段补全

### Scenario: 添加 proxy 字段 (A4)

当用户填写 AddSyncItemModal 表单时
则 proxy 字段为 `TextField`，label 为"代理服务器 / Proxy"。新建时预填所选渡口的 `default_proxy` 值（如果渡口有该字段），用户可修改。为空时表示不使用代理。

### Scenario: 添加 exclude_patterns 字段 — source 类型用 chip 输入 (A5)

当用户选择 item type 为 source 时
则表单显示 `exclude_patterns` 字段，从当前的多行文本输入改为 chip 输入模式（`TextField` + 回车添加 chip）。用户可输入多个排除模式（如 `*.log`、`node_modules/`），每个模式显示为 Chip，可点击删除。release 类型不显示此字段。

### Scenario: 添加镜像模式复选框 (A6)

当用户选择 item type 为 source 时
则表单显示"镜像模式 (bare clone)"`Checkbox`，对应 `SyncItem.mirror` 字段。勾选后创建的同步项将使用 bare clone 方式同步。

### Scenario: 添加自定义本地路径字段 (A7)

当用户填写 AddSyncItemModal 表单时
则表单显示可选"自定义本地路径 / Local Path Override"`TextField`，带 FolderPickerModal 浏览按钮。为空时使用渡口命名策略生成的路径。填写后覆盖命名策略生成的路径。

## §5 同步频率与优先级统一

### Scenario: 同步频率替换为预设下拉 — cron 表达式统一 (A8)

当用户填写同步频率字段时
则同步频率字段为 `Select` 下拉，选项为预设值：每小时（`0 * * * *`）、每6小时（`0 */6 * * *`）、每天（`0 0 * * *`）、每周（`0 0 * * 0`）、自定义 cron。选择"自定义 cron"时显示 `TextField` 输入 cron 表达式。预设值以 cron 表达式字符串存储，与 BatchEditPropertiesModal 统一。BatchEditPropertiesModal 当前使用字符串 key（如 `every-hour`），需迁移为 cron 表达式格式，并提供旧值到 cron 的映射（如 `every-hour` -> `0 * * * *`）。

### Scenario: 优先级刻度统一为 0-3 (A9)

当用户填写优先级字段时
则 AddSyncItemModal 和 BatchEditPropertiesModal 的优先级刻度统一为 0-3：0=Normal、1=High、2=Medium、3=Low。BatchEditPropertiesModal 从 1-5（P1-P5）迁移到 0-3，映射关系：P1→0(Normal)、P2→1(High)、P3→2(Medium)、P4→2(Medium)、P5→3(Low)。优先级字段使用 `Select` 下拉，显示语义标签。

## §6 类型与 API 对齐

### Scenario: 扩展 ItemPatch 类型 (A10)

当开发者修改 `frontend/src/types/domain.ts` 时
则 `ItemPatch` interface 添加 `mirror?: boolean` 和 `local_path_override?: string | null` 字段，确保与 `SyncItem` 的对应字段一致，前端 PATCH 请求可携带这些字段。

### Scenario: 创建流程补全字段 (A10)

当用户提交 AddSyncItemModal 创建同步项时
则先调用 `createSyncItem(repo_id, dock_id, item_type, branch, source_path)` 创建基础同步项，然后立即调用 `updateSyncItem(id, itemPatch)` 补全 proxy、exclude_patterns、mirror、local_path_override、priority、sync_frequency 等字段。两步操作在一个 async 函数中完成，任一步失败都显示错误 toast。

### Scenario: 两步创建错误恢复 (A10)

当 AddSyncItemModal 创建同步项时 `createSyncItem` 成功但 `updateSyncItem` 失败
则已创建的基础同步项保留，前端显示警告 toast 提示"基础同步项已创建，但附加字段保存失败，请编辑补全"。modal 不自动关闭，用户可修正后重试 `updateSyncItem`，或关闭 modal 后在列表中编辑该同步项。

## §7 i18n

### Scenario: 新增 i18n key 双语支持

当开发者添加新的 UI 文案时
则所有新增 i18n key 同时添加到 `frontend/src/i18n/locales/en.json` 和 `frontend/src/i18n/locales/zh-CN.json`，包括：仓库选择器 placeholder、渡口选择器 label、item type 确认对话框文本、proxy/exclude_patterns/mirror/local_path_override 字段 label、同步频率预设标签、优先级标签等。
