## MODIFIED Requirements

### Requirement: 数据路径设置与迁移

系统 SHALL 在 UI 中暴露 `db_path` 数据路径设置。`db_path` SHALL 标记为 Tier 3（需重启生效）设置项，修改后系统 SHALL 提示用户需要重启服务以完全生效。系统 SHALL NOT 在运行时自动迁移数据路径，以避免数据库连接池与文件锁的循环依赖。用户修改 `db_path` 后，系统 SHALL 将新路径写入设置表并标记为"待重启生效"，下次启动时 SHALL 使用新路径打开数据库。

#### Scenario: 修改数据路径提示重启

- **WHEN** 用户在 UI 中修改 `db_path` 为新路径并保存
- **THEN** 系统提示用户"修改数据路径需要重启服务以完全生效"
- **AND** 系统 SHALL 将新路径写入设置表
- **AND** 系统 SHALL NOT 在当前运行时关闭或迁移数据库

#### Scenario: 重启后使用新路径

- **WHEN** 用户修改 `db_path` 后重启服务
- **THEN** 系统 SHALL 使用新路径打开数据库
- **AND** 若新路径无现有数据库文件，系统 SHALL 创建新数据库

#### Scenario: 运行时不自动迁移

- **WHEN** 系统正在运行且有活跃的数据库连接
- **AND** 用户修改 `db_path` 设置
- **THEN** 系统 SHALL NOT 立即执行数据迁移
- **AND** 系统 SHALL 标记设置为"待重启生效"
- **AND** 系统 SHALL 在下次重启时使用新路径

### Requirement: 开机自启切换

系统 SHALL 以操作系统注册表为 `auto_start` 的唯一真值源。数据库中的 `auto_start` 字段 SHALL 仅作为 UI 显示缓存，不作为控制自启行为的依据。用户 SHALL 能通过 UI 切换开机自启。切换为开启时系统 SHALL 在注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `RepoHarbor` 键值。切换为关闭时系统 SHALL 删除该注册表项。查询自启状态时系统 SHALL 读取注册表而非数据库。写入顺序：先写注册表（或 plist），成功后再写 DB。若注册表写入失败，不写 DB 并返回错误。若 DB 写入失败，回滚注册表更改。

#### Scenario: 开启开机自启

- **WHEN** 用户在 UI 中将 `auto_start` 切换为开启
- **THEN** 系统在注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `RepoHarbor` 键值，指向安装路径下的启动脚本
- **AND** 系统将数据库 `auto_start` 缓存值更新为 true

#### Scenario: 关闭开机自启

- **WHEN** 用户在 UI 中将 `auto_start` 切换为关闭
- **THEN** 系统删除注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\RepoHarbor` 键值
- **AND** 系统将数据库 `auto_start` 缓存值更新为 false

#### Scenario: 查询自启状态以 OS 为准

- **WHEN** 前端加载设置页面并请求 `auto_start` 状态
- **THEN** 系统读取注册表项是否存在（存在为 true，不存在为 false）
- **AND** 系统 SHALL NOT 从数据库读取 `auto_start` 作为自启状态
- **AND** 系统 SHALL 将注册表读取结果同步回数据库缓存

#### Scenario: 数据库与注册表不一致时以注册表为准

- **WHEN** 数据库中 `auto_start` 为 true 但注册表项不存在
- **THEN** 系统 SHALL 报告 `auto_start` 为 false
- **AND** 系统 SHALL 将数据库缓存值更正为 false

#### Scenario: 写入顺序与回滚

- **WHEN** 用户切换 `auto_start` 为开启
- **THEN** 系统 SHALL 先写注册表
- **AND** 注册表写入成功后 SHALL 再写 DB
- **WHEN** 注册表写入失败
- **THEN** 系统 SHALL NOT 写 DB 并返回错误
- **WHEN** DB 写入失败
- **THEN** 系统 SHALL 回滚注册表更改

## ADDED Requirements

### Requirement: 设置界面视觉一致性

系统 SHALL 在设置界面遵循 8px 间距网格系统，允许 4px 微调用于图标对齐和紧凑布局。将 Settings 页面的主题 spacing 从当前的 4 调整为 8。需评估对已有组件的影响，必要时仅在 Settings 局部覆盖 spacing 值，而非全局修改。所有 `maxWidth` 值 SHALL 统一为 600px（表单）或 800px（面板），搜索框 SHALL 豁免为 400px。每个设置 Tab 页面（general/sync/advanced/log）SHALL 使用 Card 组件包裹作为顶层视觉容器；Tab 内的子区域 SHALL 使用 Box + Divider 分隔，SHALL NOT 嵌套 Card。标题级别 SHALL 统一：分区标题使用 `h5`，子区域标题使用 `subtitle2`，不再混用 h5/subtitle2/h6。表单控件宽度 SHALL 标准化（文本输入 100%，数字输入 120px，Switch 固定宽度）。Tab 栏 SHALL 为每个 Tab 添加 Outlined 风格图标（20px 尺寸）。危险区 SHALL 使用 `Alert severity="warning"` 作为视觉容器，内部垂直排列操作按钮。Alert 的 `action` prop 不使用，操作按钮放在 `children` 中。Switch 组件 SHALL 统一尺寸。命名策略预览 SHALL 使用显式 `monospace` 字体族。系统 SHALL 支持响应式断点（xs/sm/md），在小屏幕上自适应布局。

#### Scenario: 间距遵循 8px 网格

- **WHEN** 用户打开设置界面
- **THEN** 所有组件间距为 8 的倍数（8px、16px、24px、32px）
- **AND** 允许 4px 微调用于图标对齐和紧凑布局

#### Scenario: 设置 Tab 使用 Card 包裹

- **WHEN** 用户打开设置界面的任意 Tab（general/sync/advanced/log）
- **THEN** 每个 Tab 页面 SHALL 被包裹在 Card 组件中
- **AND** Card 内有适当的 padding（至少 16px）
- **AND** Tab 内的子区域 SHALL 使用 Box + Divider 分隔，SHALL NOT 嵌套 Card

#### Scenario: 标题级别统一

- **WHEN** 用户浏览设置界面的各个分区
- **THEN** 分区标题 SHALL 使用统一的 Typography 级别
- **AND** 不存在同一层级使用不同 Typography 级别的情况

#### Scenario: Tab 栏带 Outlined 图标

- **WHEN** 用户查看设置页的 Tab 栏
- **THEN** 每个 Tab SHALL 包含 Outlined 风格图标（20px 尺寸）和文字标签

#### Scenario: 危险区有视觉容器

- **WHEN** 用户查看设置页的危险操作区域
- **THEN** 该区域 SHALL 被 `Alert severity="warning"` 组件包裹
- **AND** 危险操作按钮 SHALL 垂直排列在 Alert 的 `children` 中
- **AND** Alert 的 `action` prop SHALL NOT 使用

#### Scenario: 命名策略预览使用 monospace

- **WHEN** 用户查看命名策略预览文本
- **THEN** 预览文本 SHALL 使用 `font-family: 'monospace'` 或 MUI `sx={{ fontFamily: 'monospace' }}`

#### Scenario: 响应式布局

- **WHEN** 用户在移动端或窄屏幕（< 600px）上访问设置页
- **THEN** 设置界面 SHALL 自适应为单列布局
- **AND** Tab 列表 SHALL 水平滚动（`overflow-x: auto`）
- **AND** Card 宽度 SHALL 为 100%
- **AND** 字段 SHALL 为单列布局
- **WHEN** 用户在宽屏（≥ 960px）上访问设置页
- **THEN** 字段 SHALL 使用双列布局（`gridTemplateColumns: 1fr 1fr`）
- **AND** 表单控件宽度 SHALL 占满可用宽度

### Requirement: 设置界面键盘快捷键

系统 SHALL 在设置界面支持键盘快捷键操作。Tab 键 SHALL 在表单字段间顺序导航。`webhook_payload_template` 字段必须设置 `multiline: true`，以便键盘快捷键正确区分单行 Enter 提交 vs 多行 Enter 换行。单行字段：Enter 提交表单，Esc 恢复当前字段默认值。多行字段（`multiline: true`）：Enter 换行，Ctrl+Enter 提交表单，Esc 恢复当前字段默认值。检测方式：读取字段的 `multiline` prop。Esc 键 SHALL 恢复当前焦点字段为上次保存的值（字段级取消，非表单级取消）。Ctrl+S（或 Cmd+S）SHALL 拦截浏览器默认保存行为并触发表单保存。当任意模态对话框（Dialog）打开时，全局快捷键（Enter 提交、Esc 取消）应被抑制。检测方式：使用 React Context 或 `useTheme` 检测 Dialog 的 open 状态。涉及6个 Dialog：RepositoryDialog、EditPreviewDialog、ConfirmDialog、TokenVerifyDialog、ColorPickerDialog、HelpDialog。

#### Scenario: Enter 触发保存（单行输入框）

- **WHEN** 用户在设置页的单行文本输入框中按 Enter 键
- **AND** 该输入框属于 Tier 2 保存区域
- **THEN** 系统 SHALL 触发保存操作，等同于点击保存按钮

#### Scenario: Enter 不触发保存（多行输入框）

- **WHEN** 用户在 `webhook_payload_template` 等多行文本框中按 Enter 键
- **THEN** 系统 SHALL NOT 触发保存操作
- **AND** Enter 键 SHALL 正常换行

#### Scenario: Esc 取消当前字段编辑

- **WHEN** 用户在设置页的输入框中按 Esc 键
- **AND** 该字段有未保存的修改
- **THEN** 系统 SHALL 恢复该字段为上次保存的值
- **AND** 焦点 SHALL 留在该字段

#### Scenario: Ctrl+S 拦截保存

- **WHEN** 用户在设置页按 Ctrl+S（或 macOS 上 Cmd+S）
- **THEN** 系统 SHALL 阻止浏览器默认保存行为
- **AND** 系统 SHALL 触发当前激活区域的保存操作
- **AND** 保存成功后 SHALL 显示成功反馈

#### Scenario: 模态对话框打开时抑制全局快捷键

- **WHEN** 任意模态对话框（RepositoryDialog、EditPreviewDialog、ConfirmDialog、TokenVerifyDialog、ColorPickerDialog、HelpDialog）打开
- **THEN** 全局快捷键（Enter 提交、Esc 取消）SHALL 被抑制
- **AND** 快捷键事件 SHALL NOT 触发表单保存或字段恢复
- **AND** 对话框内的交互 SHALL 正常工作

#### Scenario: 多行字段 Enter 换行、Ctrl+Enter 提交

- **WHEN** 用户在 `webhook_payload_template`（`multiline: true`）中按 Enter 键
- **THEN** 系统 SHALL 在文本中换行
- **AND** SHALL NOT 触发表单保存
- **WHEN** 用户在多行字段中按 Ctrl+Enter
- **THEN** 系统 SHALL 触发表单保存

### Requirement: 设置字段帮助文本

系统 SHALL 为设置界面中的每个表单字段提供 `helpText` 帮助文本。帮助文本 SHALL 解释字段的用途、有效值范围和影响。缺失帮助文本的字段包括但不限于：cache_ttl_days、pause_timeout_hours、listen_port、db_path、log_level、log_file_path、log_rotation_size、log_rotation_count、webhook_url、webhook_payload_template。帮助文本 SHALL 使用 i18n 国际化，支持中英文。所有帮助文本和占位符必须有完整的 i18n 翻译键。新增翻译键格式：`settingsHelp<FieldName>` 和 `settingsPlaceholder<FieldName>`。需为所有30+设置字段添加帮助文本翻译键。

#### Scenario: 缺失字段补全帮助文本

- **WHEN** 用户打开设置界面
- **THEN** 每个表单字段下方 SHALL 显示帮助文本
- **AND** 帮助文本 SHALL 解释字段用途和有效值范围

#### Scenario: 帮助文本国际化

- **WHEN** 用户切换界面语言
- **THEN** 帮助文本 SHALL 随语言切换显示对应翻译

### Requirement: 设置加载骨架屏

系统 SHALL 在设置数据加载过程中使用 Skeleton 骨架屏组件替代 CircularProgress 旋转指示器。骨架屏 SHALL 模拟设置表单的布局结构（输入框、标签、按钮的占位）。骨架屏 SHALL 有最小显示时间 300ms，避免本地数据库快速加载时闪烁。最小显示时间通过 `useEffect` + `setTimeout(300)` 实现：加载开始时记录时间戳，加载完成后计算已过时间，若不足 300ms 则延迟隐藏骨架屏。加载错误时，骨架屏淡出过渡到错误状态（`transition: opacity 200ms ease-out`）。加载完成后骨架屏 SHALL 平滑过渡为实际内容。

#### Scenario: 加载状态显示骨架屏

- **WHEN** 用户打开设置页面且配置数据正在加载
- **THEN** 界面 SHALL 显示 Skeleton 骨架屏
- **AND** 骨架屏 SHALL 模拟表单布局（输入框宽度、行间距）
- **AND** 系统 SHALL NOT 显示 CircularProgress 旋转指示器

#### Scenario: 骨架屏最小显示时间

- **WHEN** 配置数据在 300ms 内加载完成
- **THEN** 骨架屏 SHALL 至少显示 300ms
- **AND** 避免骨架屏闪烁

#### Scenario: 加载完成过渡

- **WHEN** 配置数据加载完成
- **THEN** 骨架屏 SHALL 平滑过渡为实际表单内容
- **AND** 过渡动画 SHALL 不超过 300ms

### Requirement: 批量设置更新事务

系统 SHALL 提供 `batch_set()` 方法用于批量写入设置项。`batch_set()` SHALL 定义在 `SettingsRepository` trait 上，使用 SQLite 事务包裹所有写入操作，确保全部成功或全部回滚。设置更新 API `PUT /api/settings` SHALL 在接收多个设置项时使用事务化写入。事务失败时系统 SHALL 回滚所有已写入的更改并返回错误信息。

#### Scenario: 批量写入全部成功

- **WHEN** 前端调用 `PUT /api/settings` 提交多个设置项
- **AND** 所有设置项写入成功
- **THEN** 系统 SHALL 提交事务
- **AND** 返回成功状态

#### Scenario: 批量写入部分失败回滚

- **WHEN** 前端调用 `PUT /api/settings` 提交多个设置项
- **AND** 其中一个设置项写入失败
- **THEN** 系统 SHALL 回滚事务中所有已写入的更改
- **AND** 返回错误信息，包含失败的具体设置项名称

### Requirement: 设置错误传播

系统 SHALL 在配置导入或更新时将错误传播给用户，而非静默吞掉。当前 `from_map()` 返回 `Self`（不可失败），需修改签名为 `Result<Self, SyncException>`，并在所有11个调用点适配错误传播。当前调用方使用 `Settings::from_map(config_data)` 直接获取结果，无法失败；签名变更后，调用方 SHALL 将错误传播给 API 调用方，SHALL NOT 静默吞掉错误。设置更新 API SHALL 在遇到无效值时返回 HTTP 400 错误，包含错误详情。系统 SHALL NOT 在日志中记录错误后返回成功状态。

#### Scenario: 无效设置值返回错误

- **WHEN** 用户提交包含无效值的设置更新（如 log_level 为 "VERBOSE"）
- **THEN** 系统 SHALL 返回错误，指明 `log_level` 不在允许值列表中
- **AND** 允许值列表 SHALL 包含在错误信息中

#### Scenario: 导入时错误不静默

- **WHEN** 配置导入过程中某个字段值无效
- **THEN** 系统 SHALL 停止导入并返回错误
- **AND** 系统 SHALL NOT 静默使用默认值替代无效值
- **AND** 系统 SHALL 在错误响应中包含无效字段名和值

#### Scenario: 调用方传播错误

- **WHEN** `from_map()` 返回 `Err`
- **THEN** 调用方 SHALL 将错误传播给 API 调用方
- **AND** SHALL NOT 静默使用默认值替代错误结果
- **AND** 所有11个调用点 SHALL 适配新的 `Result<Self, SyncException>` 签名

### Requirement: 设置字段完整性

系统 SHALL 在 ConfigSettings 结构体中补全以下缺失字段：`log_level`（日志级别）、`log_file_path`（日志文件路径）、`log_rotation_size_mb`（日志轮转大小）、`log_rotation_count`（日志轮转保留数量）、`webhook_url`（Webhook 通知地址）、`webhook_payload_template`（Webhook 载荷模板）。这些字段 SHALL 在设置 API 中可读写，SHALL 在导出配置中包含（除 webhook_payload_template 可能包含敏感模板，按用户选择）。`log_level` SHALL 限制为允许值列表（trace/debug/info/warn/error）。`config_to_settings()` 转换函数 SHALL 更新以映射所有新字段，SHALL NOT 对新字段硬编码 `None`。

#### Scenario: 读取完整设置字段

- **WHEN** 前端调用 `GET /api/settings`
- **THEN** 响应 SHALL 包含 `log_level`、`log_file_path`、`log_rotation_size_mb`、`log_rotation_count`、`webhook_url`、`webhook_payload_template` 字段

#### Scenario: log_level 值验证

- **WHEN** 用户提交 `log_level` 为 "trace"
- **THEN** 系统 SHALL 接受该值
- **WHEN** 用户提交 `log_level` 为 "VERBOSE"
- **THEN** 系统 SHALL 拒绝并返回允许值列表

#### Scenario: config_to_settings 映射完整

- **WHEN** 系统从 ConfigSettings 转换为 Settings
- **THEN** 所有字段 SHALL 正确映射
- **AND** 新增字段 SHALL NOT 硬编码为 `None`

### Requirement: 设置恢复默认值

系统 SHALL 在设置界面的每个分区（general/sync/advanced/log）提供"恢复默认值"按钮。点击后系统 SHALL 将该分区内的所有设置项恢复为硬编码默认值。恢复操作 SHALL 需要用户确认。恢复后系统 SHALL 立即持久化到数据库。

#### Scenario: 恢复分区默认值

- **WHEN** 用户点击 sync 分区的"恢复默认值"按钮
- **AND** 在确认对话框中点击"确认"
- **THEN** 系统 SHALL 将 sync 分区所有设置项恢复为默认值
- **AND** 系统 SHALL 立即调用 `PUT /api/settings` 持久化
- **AND** 界面 SHALL 更新为默认值

#### Scenario: 恢复前需确认

- **WHEN** 用户点击"恢复默认值"按钮
- **THEN** 系统 SHALL 弹出确认对话框
- **AND** 对话框 SHALL 说明"此操作将恢复该分区所有设置为默认值"
- **AND** 用户取消时 SHALL 不执行任何操作

### Requirement: CSS 优先级清理

系统 SHALL 移除 ConfigContext.tsx 中所有 `!important` 声明（约 13 处）。SHALL 通过 MUI `createTheme()` 动态主题配置覆盖默认样式，或使用 `sx` prop 的嵌套选择器（如 `& .MuiInputBase-input`）提高特异性。移除后样式行为 SHALL 保持不变。

#### Scenario: 无 !important 声明

- **WHEN** 检查 ConfigContext.tsx 的 CSS 样式
- **THEN** SHALL NOT 存在任何 `!important` 声明
- **AND** 样式效果 SHALL 与移除前保持一致

### Requirement: 导入时清理孤立同步项

系统 SHALL 在配置导入完成后检查并清理孤立同步项（sync_items 表中存在但 destinations 表中无对应记录的项）。导入操作 SHALL 在事务中执行数据写入，事务提交后 SHALL 执行孤儿清理。清理操作 SHALL 记录被清理的孤立项数量。增量导入模式 SHALL 仅清理被导入组相关的孤立项。

#### Scenario: 导入后清理孤儿

- **WHEN** 用户导入配置
- **AND** 导入完成后存在孤立的 sync_items 记录
- **THEN** 系统 SHALL 删除这些孤立记录
- **AND** 返回导入结果中 SHALL 包含清理的孤立项数量

#### Scenario: 无孤儿时不报错

- **WHEN** 用户导入配置
- **AND** 导入完成后不存在孤立记录
- **THEN** 系统 SHALL 正常返回成功
- **AND** 清理的孤立项数量为 0

### Requirement: 增量配置导入

系统 SHALL 支持增量导入模式，允许用户选择仅导入特定配置组（settings/rootDirectories/folderGroups/items/llm）而非全量覆盖。增量导入 SHALL 保留未导入组的现有数据。导入 API SHALL 接受 `merge_mode` 参数（`full` 或 `incremental`），默认为 `full`。增量导入 SHALL 重构 `do_import()` 函数，当前的全量 wipe-and-replace 逻辑 SHALL 改为按组选择性写入。

#### Scenario: 增量导入保留未导入组

- **WHEN** 用户选择增量导入且仅导入 settings 组
- **THEN** 系统 SHALL 仅更新 settings 表
- **AND** rootDirectories、folderGroups、items SHALL 保持不变

#### Scenario: 全量导入覆盖所有

- **WHEN** 用户选择全量导入（`merge_mode=full`）
- **THEN** 系统 SHALL 覆盖所有配置组的数据
- **AND** 未在导入文件中出现的组 SHALL 被清空

### Requirement: 设置界面渡口列表拖拽排序

系统 SHALL 在设置页面的渡口列表中支持拖拽排序。用户 SHALL 能通过拖拽调整渡口的显示顺序。排序变更 SHALL 持久化到数据库。拖拽操作 SHALL 提供可见的拖拽手柄（DragHandle 图标），SHALL NOT 依赖整行拖拽。拖拽时 SHALL 提供视觉反馈（拖拽占位符、光标变化）。拖拽排序 API 调用失败时，前端回滚到拖拽前的顺序（乐观更新 + 失败回滚）。边界情况：单字段列表（≤1项）不显示拖拽手柄；拖拽过程中组件卸载时取消 API 请求。

#### Scenario: 拖拽调整渡口顺序

- **WHEN** 用户在设置页渡口列表中拖拽一个渡口的拖拽手柄到新位置
- **THEN** 列表 SHALL 实时更新顺序
- **AND** 系统 SHALL 持久化新顺序到数据库
- **AND** 下次加载时 SHALL 显示新顺序

#### Scenario: 拖拽手柄可见

- **WHEN** 用户查看渡口列表
- **THEN** 每行 SHALL 有可见的拖拽手柄图标
- **AND** 仅通过手柄可发起拖拽，SHALL NOT 通过整行拖拽

#### Scenario: 拖拽 API 失败回滚

- **WHEN** 用户拖拽渡口后 API 调用失败
- **THEN** 前端 SHALL 回滚到拖拽前的顺序
- **AND** SHALL 显示错误提示

#### Scenario: 单字段列表不显示拖拽手柄

- **WHEN** 渡口列表仅有 1 项或为空
- **THEN** 系统 SHALL NOT 显示拖拽手柄

### Requirement: 设置界面硬编码字符串国际化

系统 SHALL 移除设置界面中所有硬编码的英文字符串，替换为 i18n 翻译键。所有用户可见的文本（按钮标签、标题、提示信息、帮助文本）SHALL 通过 i18n 函数渲染。系统 SHALL 支持中英文双语。

#### Scenario: 无硬编码用户可见文本

- **WHEN** 检查 SettingsView.tsx 及其子组件
- **THEN** 所有用户可见的文本 SHALL 通过 `t('key')` 渲染
- **AND** SHALL NOT 存在硬编码的字符串字面量（除调试日志和代码注释外）

### Requirement: 空状态组件统一

系统 SHALL 在设置界面的空状态（无数据列表、无搜索结果等）统一使用 `EmptyState` 组件。SHALL NOT 使用临时 div 或 Typography 直接渲染空状态提示。`EmptyState` 组件 SHALL 支持图标、标题和描述文本。已有部分实现（如渡口列表为空时的提示）SHALL 统一为 `EmptyState` 组件。

#### Scenario: 渡口列表为空时显示 EmptyState

- **WHEN** 用户打开设置页且渡口列表为空
- **THEN** 系统 SHALL 显示 `EmptyState` 组件
- **AND** 组件 SHALL 包含适当的图标和提示文本

### Requirement: 平台配额卡片边框

系统 SHALL 在设置页的平台配额卡片上添加视觉边框。卡片 SHALL 有统一的 border 和 borderRadius。卡片内容 SHALL 有适当的 padding。

#### Scenario: 配额卡片有边框

- **WHEN** 用户查看设置页的平台配额区域
- **THEN** 每个配额卡片 SHALL 有视觉边框
- **AND** 边框颜色和圆角 SHALL 统一

### Requirement: 颜色选择器组件

系统 SHALL 在设置界面中使用 HTML5 `<input type="color">` + 文本输入组合作为颜色选择器（不使用 MUI X ColorPicker，避免许可证风险）。颜色选择器 SHALL 显示当前选中颜色的预览。文本输入支持十六进制（`#RRGGBB`）格式校验，非法值时显示错误提示并禁用保存。

#### Scenario: 颜色选择器显示预览

- **WHEN** 用户点击颜色选择器
- **THEN** 系统 SHALL 显示 HTML5 颜色选择面板
- **AND** 面板 SHALL 显示当前选中颜色的预览
- **AND** 用户 SHALL 能手动输入十六进制颜色值

#### Scenario: 非法颜色值校验

- **WHEN** 用户在文本输入中输入非法十六进制值
- **THEN** 系统 SHALL 显示错误提示
- **AND** 保存按钮 SHALL 被禁用

### Requirement: 浏览按钮标签统一

系统 SHALL 统一设置界面中所有"浏览"按钮的标签和图标。浏览按钮 SHALL 使用统一的 `Browse` 或 `浏览` 文本标签。浏览按钮 SHALL 使用 `Folder` Outlined 图标。

#### Scenario: 浏览按钮标签一致

- **WHEN** 用户查看设置界面中的多个浏览按钮
- **THEN** 所有浏览按钮 SHALL 使用相同的文本标签
- **AND** 所有浏览按钮 SHALL 使用相同的图标

### Requirement: 令牌验证按钮定位统一

系统 SHALL 将令牌验证按钮统一定位在令牌输入框右侧。验证按钮 SHALL 使用 `Verify` 或 `验证` 文本标签。验证后 SHALL 显示验证结果（成功/失败）反馈。

#### Scenario: 令牌验证按钮在输入框右侧

- **WHEN** 用户查看令牌设置区域
- **THEN** 验证按钮 SHALL 位于令牌输入框右侧
- **AND** 点击验证后 SHALL 显示验证结果反馈

### Requirement: 重启倒计时进度指示器

系统 SHALL 在重启倒计时过程中显示进度指示器。进度指示器 SHALL 显示剩余秒数。进度指示器 SHALL 使用 MUI `LinearProgress` 或 `CircularProgress` 组件。

#### Scenario: 重启倒计时显示进度

- **WHEN** 用户触发重启操作
- **THEN** 系统 SHALL 显示进度指示器
- **AND** 进度指示器 SHALL 显示剩余秒数
- **AND** 倒计时结束后系统 SHALL 重启

### Requirement: TOCTOU 竞态防护

系统 SHALL 在端口检查与绑定之间加锁，防止 TOCTOU（Time-of-Check-to-Time-of-Use）竞态。端口检查和绑定 SHALL 在同一锁保护范围内原子执行。系统 SHALL NOT 在检查端口可用后释放锁再绑定。

#### Scenario: 端口检查与绑定原子执行

- **WHEN** 系统启动并检查端口可用性
- **THEN** 端口检查和绑定 SHALL 在同一锁保护范围内执行
- **AND** SHALL NOT 在检查与绑定之间释放锁

### Requirement: 死代码清理

系统 SHALL 清理配置模块中的死代码（unreachable code、unused functions、dead imports）。死代码清理 SHALL 包括但不限于：CFG-016 标记的死代码。清理后系统 SHALL NOT 有 clippy dead_code 警告。

#### Scenario: 无死代码警告

- **WHEN** 运行 `cargo clippy -- -D warnings`
- **THEN** SHALL NOT 有 dead_code 警告
- **AND** SHALL NOT 有 unused functions 或 dead imports

### Requirement: Round 2 P1 审计发现修复

系统 SHALL 修复 Round 2 审计中的 P1 优先级发现，包括但不限于：AMB-004（设置歧义）、PERSIST-010（持久化缺失）、SEC-011（安全验证缺失）、FBR-006（反馈缺失）、ERR-007（错误处理缺失）。每个发现 SHALL 有对应的 spec 需求和实现。

#### Scenario: Round 2 P1 发现已修复

- **WHEN** 审计团队验证 Round 2 P1 发现
- **THEN** AMB-004、PERSIST-010、SEC-011、FBR-006、ERR-007 SHALL 已修复
- **AND** 每个修复 SHALL 有对应的测试验证

### Requirement: 测试覆盖

前端测试覆盖：每个新增交互（键盘快捷键、拖拽、颜色选择器、骨架屏、响应式）至少1个单元测试。后端测试覆盖：`from_map()` 签名变更后的错误传播、`batch_set()` 事务回滚、`import_config()` 事务保护、SSRF 防护边界用例。

#### Scenario: 前端交互测试

- **WHEN** 开发者运行前端测试
- **THEN** 键盘快捷键、拖拽排序、颜色选择器、骨架屏、响应式布局各 SHALL 至少有1个单元测试

#### Scenario: 后端错误传播测试

- **WHEN** 开发者运行后端测试
- **THEN** `from_map()` 错误传播、`batch_set()` 事务回滚、`import_config()` 事务保护、SSRF 防护边界 SHALL 有对应测试

### Requirement: 边界情况与错误处理

系统 SHALL 处理以下边界情况和错误场景：

- 网络超时：API 请求设置 30s 超时，超时后显示可重试错误。
- 文件权限：配置文件读写权限不足时，显示友好错误消息。
- 跨平台路径：`db_path` 和 `repo_base_path` 在 Windows 上使用反斜杠，在 Unix 上使用正斜杠，存储时统一为平台原生格式。
- Unicode：所有文本字段（`webhook_url`、`webhook_payload_template`、`custom_primary` 等）支持 UTF-8 全范围字符。
- 超长值：`webhook_payload_template` 最大 10KB，超出时截断并警告。`webhook_url` 最大 2048 字符。
- 并发：多个 Settings 页面同时打开时，最后一个保存的生效，先保存的覆盖。使用乐观锁（版本号）检测冲突。
- 颜色值校验：`custom_primary` 和 `custom_secondary` 必须是有效的十六进制颜色（`#RRGGBB` 或 `#RGB`），非法值拒绝保存并显示错误。

#### Scenario: 网络超时处理

- **WHEN** API 请求超过 30s 未响应
- **THEN** 系统 SHALL 显示可重试错误提示
- **AND** SHALL NOT 无限等待

#### Scenario: 超长值截断

- **WHEN** 用户输入 `webhook_payload_template` 超过 10KB
- **THEN** 系统 SHALL 截断并显示警告

#### Scenario: 并发保存冲突

- **WHEN** 两个 Settings 页面同时保存
- **THEN** 系统 SHALL 使用乐观锁检测冲突
- **AND** 后保存者 SHALL 收到冲突提示

#### Scenario: 颜色值校验

- **WHEN** 用户输入非法颜色值（非 `#RRGGBB` 或 `#RGB` 格式）
- **THEN** 系统 SHALL 拒绝保存并显示错误

### Requirement: 批量保存后刷新服务器状态

批量保存（`batch_set()`）成功后，前端必须重新从服务器获取最新 Settings 状态（`GET /api/settings`），而非仅使用本地提交的值更新 UI。确保前端状态与服务器一致。

#### Scenario: 保存后刷新状态

- **WHEN** 前端调用 `PUT /api/settings` 批量保存成功
- **THEN** 前端 SHALL 立即调用 `GET /api/settings` 获取最新状态
- **AND** UI SHALL 使用服务器返回的值更新

### Requirement: 版本兼容性

配置文件导入时，若 `schemaVersion` 低于当前版本，尝试迁移升级。若 `schemaVersion` 高于当前版本，拒绝导入并提示用户升级应用。迁移失败时保留原配置不变。

#### Scenario: 低版本迁移

- **WHEN** 导入配置文件的 `schemaVersion` 低于当前版本
- **THEN** 系统 SHALL 尝试迁移升级
- **AND** 迁移失败时 SHALL 保留原配置不变

#### Scenario: 高版本拒绝导入

- **WHEN** 导入配置文件的 `schemaVersion` 高于当前版本
- **THEN** 系统 SHALL 拒绝导入
- **AND** SHALL 提示用户升级应用

### Requirement: 非保存类前端异常处理

非保存类前端异常（如颜色选择器输入非法值、拖拽排序网络失败、骨架屏加载超时）不应导致页面崩溃。使用 React Error Boundary 捕获，显示友好错误提示，提供重试按钮。

#### Scenario: 非保存异常不崩溃

- **WHEN** 颜色选择器输入非法值或拖拽排序网络失败
- **THEN** 系统 SHALL 使用 Error Boundary 捕获异常
- **AND** SHALL 显示友好错误提示和重试按钮
- **AND** 页面 SHALL NOT 崩溃

### Requirement: Round 2 P1 详细发现修复

系统 SHALL 修复 Round 2 审计中的以下 P1 优先级发现：

- FBR-003: Settings 页面首次加载时显示骨架屏，而非空白页面
- FBR-004: 保存成功后显示 SnackBar 确认消息
- FBR-005: 保存失败时显示 SnackBar 错误消息
- FBR-006: 导入/导出操作显示加载状态（spinner + 禁用按钮）
- ERR-007: 导入错误消息使用用户友好语言，不暴露技术细节
- ERR-009: 网络错误时显示可重试的提示
- PERSIST-001: 导入配置后刷新内存缓存（`Arc<RwLock<Settings>>`）
- PERSIST-008: 批量保存后前端重新获取服务器状态
- PERSIST-010: 数据库迁移失败时降级为默认配置，不进入重启循环
- CFG-011: `gitlab_instances` 参数从 Settings 移至环境变量/配置文件
- TOCTOU: 若存在 check-then-write 模式，添加事务内原子检查

#### Scenario: FBR-003 首次加载骨架屏

- **WHEN** 用户首次打开 Settings 页面
- **THEN** 系统 SHALL 显示骨架屏而非空白页面

#### Scenario: FBR-004 保存成功反馈

- **WHEN** 用户保存设置成功
- **THEN** 系统 SHALL 显示 SnackBar 确认消息

#### Scenario: FBR-005 保存失败反馈

- **WHEN** 用户保存设置失败
- **THEN** 系统 SHALL 显示 SnackBar 错误消息

#### Scenario: FBR-006 导入导出加载状态

- **WHEN** 用户执行导入或导出操作
- **THEN** 系统 SHALL 显示 spinner 并禁用交互按钮

#### Scenario: ERR-007 友好错误消息

- **WHEN** 导入配置失败
- **THEN** 错误消息 SHALL 使用用户友好语言
- **AND** SHALL NOT 暴露 SQL 错误或堆栈跟踪

#### Scenario: ERR-009 网络错误可重试

- **WHEN** 网络错误导致操作失败
- **THEN** 系统 SHALL 显示可重试的提示

#### Scenario: PERSIST-001 导入后刷新缓存

- **WHEN** 配置导入成功
- **THEN** 系统 SHALL 刷新内存中的 `Arc<RwLock<Settings>>` 缓存

#### Scenario: PERSIST-010 迁移失败降级

- **WHEN** 数据库迁移失败
- **THEN** 系统 SHALL 降级为默认配置
- **AND** SHALL NOT 进入重启循环

#### Scenario: CFG-011 gitlab_instances 迁移

- **WHEN** 系统启动
- **THEN** `gitlab_instances` 参数 SHALL 从 Settings 移至环境变量/配置文件

#### Scenario: TOCTOU 原子检查

- **WHEN** 存在 check-then-write 模式
- **THEN** 系统 SHALL 在事务内添加原子检查
