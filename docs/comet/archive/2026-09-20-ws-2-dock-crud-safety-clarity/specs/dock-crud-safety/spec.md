# 渡口 CRUD 安全与概念清晰化 — 完整目标规格

## §术语统一

### 2-A: 统一 zh-CN 翻译为"渡口"

`frontend/src/i18n.ts` 的 zh-CN 翻译对象中，所有 value 字符串中的 "Dock" 替换为"渡口"（含大小写）。不修改 key 名称，不修改 en 翻译对象。

需要替换的 key（完整清单，实现时全局搜索确认无遗漏）：
`dockDeleteConfirmTitle`, `dockDeleteConfirmMessage`, `dockDeleteOverlapWarning`, `dockDeleteEmpty`, `wizardStepDock`, `wizardInvalidName`, `wizardDockNameHelp`, `wizardDockPathHelp`, `wizardWelcomeHelp`, `wizardErrorHelp`, `storageNoDocksHint`, `storageDockPathSize`, `syncAll`, `pathOverlapDetail`, `dockGroupNameHint`, `dockNotFound`。

注意 `pathOverlapDetail` 中同时含 "Dock" 和小写 "dock"，均需替换。

## Scenario: zh-CN 翻译统一为渡口
当用户查看中文界面时
则 i18n.ts zh 对象中所有原为 "Dock" 的翻译均显示为"渡口"，不再出现混用的 "Dock" 英文词。

## §向导增强

### 2-B: 向导渡口步骤添加可视化图示 + 命名策略字段 + 预览

`frontend/src/components/SetupWizard.tsx` 渡口创建步骤添加：
- 命名策略输入字段（TextField，与 SettingsView 一致，默认值 `'{owner}/{repo}/{type}'`）
- 命名策略实时预览（复用 SettingsView 的 `namingPreview` 逻辑，提取为 `frontend/src/utils/namingPreview.ts` 共享函数，使用示例值 `octocat/hello-world/source`）
- 可视化图示定义为 `Alert severity="info"` + 说明文字（"渡口管理仓库的镜像路径"）
- `handleFinish` 调用 `api.createDock(dockName, dockPath, namingStrategy)` 传入命名策略参数（API 已支持第三参数）

新增 i18n key：`wizardNamingStrategy`, `wizardNamingStrategyHelp`, `wizardNamingPreview`, `wizardDockIllustration`。

### 2-C: 向导添加路径验证

`frontend/src/components/SetupWizard.tsx` 路径输入框复用 SettingsView 路径验证逻辑。路径验证逻辑提取为 `frontend/src/hooks/usePathValidation.ts`，接口为 `usePathValidation(path: string): { status: PathStatus, validating: boolean }`，`PathStatus` 类型为 `'idle' | 'validating' | 'valid' | 'invalid' | 'drive_not_exist' | 'non_empty'`。

路径下方显示验证状态。`invalid` 或 `drive_not_exist` 时 Next 按钮禁用。`non_empty` 时显示 warning 提示但不禁用 Next 按钮（与 SettingsView 一致，用户可选择在非空目录创建）。`validating` 时 Next 按钮禁用。

新增 i18n key：`wizardPathValidating`, `wizardPathValid`, `wizardPathInvalid`, `wizardPathDriveNotExist`, `wizardPathNonEmpty`。

## Scenario: 向导渡口步骤增强
当用户首次使用设置向导到达渡口创建步骤时
则向导显示命名策略输入字段、命名策略实时预览和路径验证状态，路径无效或驱动器不存在时 Next 按钮禁用，路径为非空目录时显示警告但不禁用 Next 按钮。

## §创建安全

### 2-D: SettingsView 创建按钮在 pathStatus 为 invalid 时禁用

`frontend/src/components/SettingsView.tsx` 创建按钮禁用条件扩展为：`!dockName || !dockPath || previewLoading || pathStatus === 'invalid' || pathStatus === 'drive_not_exist' || pathStatus === 'validating' || pathStatus === 'idle'`。

`non_empty` 状态不禁用创建按钮（现有逻辑允许在 `non_empty` 时创建，需确认对话框，保持此行为）。

### 2-E: 命名策略警告阻止创建或要求确认

`frontend/src/components/SettingsView.tsx` 命名策略警告按以下优先级处理：

1. `unknown_var`（命名策略包含未知变量）→ 创建按钮**禁用**，路径下方显示内联错误提示
2. `non_empty`（路径非空）→ 显示**确认对话框**，列出具体内容
3. `separator`（反斜杠分隔符）/ `too_long`（超长策略）→ 显示**内联 warning 文本**，不弹对话框，不阻止创建

当 `non_empty` 和 `separator`/`too_long` 同时存在时，先处理 `non_empty` 确认对话框，对话框内同时列出所有 warning。

确认对话框使用 MUI `Dialog`，复用现有 i18n key `namingStrategySeparator`、`namingStrategyTooLong`、`namingStrategyUnknownVar`。

### 2-F: SettingsView 显示命名策略解析路径预览（优化现有）

`frontend/src/components/SettingsView.tsx` 命名策略预览**已存在**（227-235 行，使用硬编码示例值 `octocat/hello-world/source`）。本任务为**优化现有预览**：
- 在预览前加上 `dockPath` 前缀以增强上下文感（如 `C:\RepoMirror\default\octocat\hello-world\source`）
- 在预览旁标注"示例值"标签，避免用户误以为是实际路径
- 预览逻辑提取为 `frontend/src/utils/namingPreview.ts` 共享函数

**移除** spec 中对 AddSyncItemModal 的命名策略字段要求——命名策略是 dock 级别属性，不是 sync item 级别。

新增 i18n key：`namingPathPreview`（"解析路径预览" / "Resolved path preview"）、`namingPreviewExample`（"示例值" / "Example values"）。

## Scenario: SettingsView 创建安全
当用户在 Settings → Docks 中创建渡口且 pathStatus 为 invalid 或 drive_not_exist 时
则创建按钮禁用，当命名策略包含未知变量时创建按钮禁用并显示内联错误，当路径为非空目录时显示确认对话框，表单显示命名策略解析路径预览（标注为示例值）。

## §删除安全

### 2-G: DockDeleteConfirmModal 和 ConfirmDeleteModal deleteFiles 默认 false

`frontend/src/components/DockDeleteConfirmModal.tsx` 移除 `fetchPreview` 中 `if (previewData.root_path) setDeleteFiles(true)`（43 行）。`deleteFiles` 始终默认为 `false`。

`frontend/src/components/ConfirmDeleteModal.tsx` 同步处理第 37 行 `if (type === 'dock' && 'root_path' in data && data.root_path) setDeleteFiles(true)` 的自动设 true 逻辑，移除此行。

在 Checkbox 下方添加辅助说明文字，告知用户勾选后会永久删除本地文件。

新增 i18n key：`deleteFilesWarning`（"勾选后将永久删除本地文件" / "Checking this will permanently delete local files"）。

### 2-H: DockDeleteConfirmModal 预览失败显示错误 + 禁用删除

`frontend/src/components/DockDeleteConfirmModal.tsx` 预览获取失败时显示 MUI `Alert severity="error"`，包含错误信息。预览失败时删除按钮禁用，Cancel/Close 按钮保持可用。在错误 Alert 中添加"重试"按钮，允许用户重新获取预览。不再静默降级为"空渡口"状态。

新增 i18n key：`dockDeletePreviewError`（"预览获取失败" / "Failed to load preview"）、`retry`（"重试" / "Retry"）。

### 2-Q: ConfirmDeleteModal 显示本地化 item_type 标签

`frontend/src/components/ConfirmDeleteModal.tsx` `item_type` 通过 i18n 映射显示本地化标签。实际 `item_type` 值为 `repo` 和 `release`（不存在 `mirror` 类型）。

映射复用现有 i18n key：
- `repo` → `t('source')`（已有 key，zh: "源码"）
- `release` → `t('releases')`（已有 key，zh: "发布"）

不新增 `itemType.*` 系列 key。

## Scenario: 删除确认安全
当用户删除渡口时
则 DockDeleteConfirmModal 和 ConfirmDeleteModal 打开时 deleteFiles 默认为 false，预览获取失败时显示错误 Alert 并禁用删除按钮（Cancel 保持可用），ConfirmDeleteModal 中 item_type 显示本地化标签（如"源码"而非"repo"）。

## §编辑预览

### 2-I: DockEditPreviewModal 移除成功自动关闭

`frontend/src/components/DockEditPreviewModal.tsx` 移除 `setTimeout(() => { onDone(); }, 100)`（60/63 行）。迁移成功后模态框保持打开，显示结果摘要。结果展示 UI 已存在（71-116 行），使用现有 i18n key。用户需手动点击 Close 按钮关闭。

**复用现有 i18n key**，不新增：`migrationResult`（"迁移结果"）、`itemsMoved`（"已移动: {count}"）、`itemsSkipped`（"已跳过: {count}"）、`itemsFailed`（"失败: {count}"）。

### 2-J: DockEditPreviewModal 禁用背景点击关闭

`frontend/src/components/DockEditPreviewModal.tsx` MUI v6 已移除 `disableBackdropClick` prop。使用 `onClose` 的 `reason` 参数替代：

```tsx
<Dialog
  open={true}
  onClose={(_, reason) => {
    if (submitting) return;  // 迁移中禁止关闭
    if (reason === 'backdropClick') return;  // 禁用背景点击
    onClose();
  }}
  disableEscapeKeyDown={submitting}  // 迁移中禁用 Escape
  maxWidth="md" fullWidth
>
```

迁移前用户可通过 Cancel 按钮关闭，迁移中所有关闭方式禁用。

## Scenario: 编辑预览安全
当用户编辑渡口并预览迁移时
则 DockEditPreviewModal 禁用背景点击关闭，迁移成功后模态框保持打开并显示结果摘要（moved/skipped/failed 计数），用户需手动点击 Close 关闭。

## §编辑安全

### 2-K: SettingsView 编辑表单导航守卫

`frontend/src/components/SettingsView.tsx` React Router v6 的 `useBlocker` 在 `HashRouter` 下不可用（项目使用 `HashRouter` 而非 `createBrowserRouter`）。使用替代方案：

1. **浏览器级导航**：`useEffect` 中注册 `window.addEventListener('beforeunload', handler)`，表单脏状态时 `e.preventDefault(); e.returnValue = ''`
2. **应用内 Tab 切换拦截**：在 SettingsView 的 Tab 切换 `navigate()` 调用前检查脏状态，弹出确认对话框
3. **Cancel 按钮跳过守卫**：点击 Cancel 按钮直接重置表单并退出编辑，不触发导航守卫

脏状态检测字段：`dockName`、`dockPath`、`dockStrategy`、`dockGroupName`（初始值在 `handleEditDock` 605-611 行设置）。

确认对话框使用 MUI `Dialog`。

新增 i18n key：`unsavedChangesTitle`, `unsavedChangesMessage`, `unsavedChangesStay`, `unsavedChangesLeave`。

### 2-L: SettingsView 编辑预览加载旋转器 + 禁用表单

`frontend/src/components/SettingsView.tsx` `previewLoading` 时按钮使用 `<CircularProgress size={20} />`（MUI v6 `size` 接受数字，不接受 `'small'` 字符串）。表单字段全部禁用（`disabled={previewLoading}`）。Cancel 按钮保持可用，让用户可以取消等待。

## Scenario: 编辑表单导航守卫
当用户编辑渡口表单并修改了字段（dockName/dockPath/dockStrategy/dockGroupName）且未保存时尝试切换 Tab 或关闭浏览器
则显示未保存更改确认对话框，点击 Cancel 按钮退出编辑时不触发守卫。

## Scenario: 编辑预览加载状态
当用户点击 Preview Changes 时
则按钮显示 CircularProgress 旋转器（size=20）且表单字段禁用，Cancel 按钮保持可用。

## §反馈改进

### 2-M: dock 创建/删除专用 toast 消息

`frontend/src/components/SettingsView.tsx` dock 创建成功后 toast 为 `t('dockCreated')`。dock 删除成功后 toast 为 `t('dockDeleted')`。

新增 i18n key：`dockCreated`（"渡口已创建" / "Dock created"）、`dockDeleted`（"渡口已删除" / "Dock deleted"）。

## Scenario: 专用 toast 消息
当用户创建渡口成功时显示"渡口已创建"toast，当用户删除渡口成功时显示"渡口已删除"toast（非通用 "Settings saved"）。

## §配置导入安全

### 2-N: 配置导入预览对话框（前端仅实现）

`frontend/src/components/SettingsView.tsx` 导入前显示确认对话框：
- 对话框标题和说明
- 显示即将导入的文件名（从 `file.name` 获取）
- "导出备份"按钮：调用现有 `api.exportConfig()` 下载文件，导出后对话框保持打开，显示成功 toast
- "确认导入"按钮：执行实际导入
- "取消"按钮：关闭对话框

完整 diff 预览待 WS-1 后端 API 变更完成后增强（决策 D4）。

新增 i18n key：`configImportConfirmTitle`, `configImportConfirmMessage`, `configImportExportBackup`, `configImportProceed`。

## Scenario: 配置导入安全
当用户导入配置文件时
则导入前显示确认对话框（含文件名），可导出当前配置作为备份（导出后对话框保持打开），确认后执行导入。

## §路径重叠

### 2-O: pathOverlap.ts 扩展检测相同路径

`frontend/src/utils/pathOverlap.ts` 扩展 `PathOverlap.relation` 类型为 `'parent' | 'child' | 'same_path'`。在 `detectPathOverlaps` 双重循环中，`isPathParent` 检查之前增加相同路径判断：`if (normalizePath(a.root_path) === normalizePath(b.root_path))` → 推送 `relation: 'same_path'`。双向报告（A→B 和 B→A），与现有 parent/child 行为一致。

### 2-P: SettingsView 显示共享路径指示器和命名策略对比

`frontend/src/components/SettingsView.tsx` 根据 `overlap.relation` 选择 Alert severity：
- `same_path` → `Alert severity="info"`（信息提示，非警告）
- `parent`/`child` → `Alert severity="warning"`（现有行为）

相同路径的 info Alert 中显示命名策略对比，格式为：`<code>{strategyA}</code> vs <code>{strategyB}</code>`。添加说明："相同路径的渡口可以使用不同命名策略来避免路径冲突"。

新增 i18n key：`dockSamePathInfo`, `dockNamingStrategyCompare`, `dockSamePathHint`。

## Scenario: 路径重叠检测增强
当两个渡口使用相同的 root_path 时
则 pathOverlap.ts 检测到相同路径（same_path 关系），SettingsView 显示蓝色 Info Alert 和命名策略对比，父子路径保持黄色 Warning Alert。

## 共享函数提取

### 路径验证可复用 hook（决策 D3）

提取来源：`frontend/src/components/SettingsView.tsx`（186-214 行）。创建 `frontend/src/hooks/usePathValidation.ts`，导出 `PathStatus` 类型和 `usePathValidation(path: string): { status: PathStatus, validating: boolean }`。封装防抖（500ms）、`api.systemValidate` + `api.systemBrowse` 调用、状态管理。SettingsView 和 SetupWizard 均调用此 hook。

### 命名策略预览工具函数

提取来源：`frontend/src/components/SettingsView.tsx`（227-235 行）。创建 `frontend/src/utils/namingPreview.ts`，导出 `generateNamingPreview(strategy: string, dockPath?: string): string`。使用示例值替换模板变量，可选加上 dockPath 前缀。

## i18n key 汇总

所有新增 i18n key 必须同时添加到 `i18n.ts` 的 `en` 和 `zh` 对象。复用现有 key 不在此表列出。

| Key | en | zh |
|-----|-----|-----|
| wizardNamingStrategy | Naming strategy | 命名策略 |
| wizardNamingStrategyHelp | Define how sync item paths are generated | 定义同步项路径的生成方式 |
| wizardNamingPreview | Preview | 预览 |
| wizardDockIllustration | A dock manages mirror paths for your repositories | 渡口管理仓库的镜像路径 |
| wizardPathValidating | Validating... | 验证中... |
| wizardPathValid | Path is valid | 路径有效 |
| wizardPathInvalid | Path is invalid | 路径无效 |
| wizardPathDriveNotExist | Drive does not exist | 驱动器不存在 |
| wizardPathNonEmpty | Directory is not empty | 目录非空 |
| namingPathPreview | Resolved path preview | 解析路径预览 |
| namingPreviewExample | Example values | 示例值 |
| deleteFilesWarning | Checking this will permanently delete local files | 勾选后将永久删除本地文件 |
| dockDeletePreviewError | Failed to load preview | 预览获取失败 |
| retry | Retry | 重试 |
| unsavedChangesTitle | Unsaved changes | 未保存的更改 |
| unsavedChangesMessage | You have unsaved changes. Are you sure you want to leave? | 您有未保存的更改，确定要离开吗？ |
| unsavedChangesStay | Stay on page | 留在页面 |
| unsavedChangesLeave | Leave | 离开 |
| dockCreated | Dock created | 渡口已创建 |
| dockDeleted | Dock deleted | 渡口已删除 |
| configImportConfirmTitle | Confirm config import | 确认导入配置 |
| configImportConfirmMessage | You are about to import configuration. It is recommended to export current configuration as backup first. | 即将导入配置，建议先导出当前配置作为备份。 |
| configImportExportBackup | Export backup | 导出备份 |
| configImportProceed | Proceed import | 确认导入 |
| dockSamePathInfo | Docks {a} and {b} share the same path | 渡口 {a} 和 {b} 使用相同的路径 |
| dockNamingStrategyCompare | Naming strategy comparison | 命名策略对比 |
| dockSamePathHint | Docks sharing the same path can use different naming strategies to avoid path conflicts | 相同路径的渡口可以使用不同命名策略来避免路径冲突 |

**复用现有 key（不新增）**：
- `migrationResult` / `itemsMoved` / `itemsSkipped` / `itemsFailed`（2-I 编辑预览结果）
- `source` / `releases`（2-Q item_type 本地化）
- `namingStrategySeparator` / `namingStrategyTooLong` / `namingStrategyUnknownVar`（2-E 命名策略警告）
- `confirm`（2-E 确认按钮）

## 不变量

- 不修改后端 Rust 代码
- 不引入新的 npm 依赖
- 使用 MUI 组件（CircularProgress、Alert、Dialog、Switch 等）而非原生 HTML
- 使用 `logger` 工具而非 `console.*`
- 所有新增 i18n key 同时存在于 en 和 zh 对象
- 提交信息遵循 `<type>(<scope>): <subject>` 格式
- MUI v6 兼容：不使用已移除的 `disableBackdropClick` prop
- React Router v6 兼容：不使用 `useBlocker`（项目使用 HashRouter 非 Data Router）
