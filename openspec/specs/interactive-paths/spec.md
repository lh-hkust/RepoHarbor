# interactive-paths Specification

## Purpose
使界面上的 Git 仓库 URL 和本地路径可交互，支持点击打开 URL、复制路径和打开文件夹，减少用户手动选中复制的操作成本。

## Requirements

### Requirement: Git 仓库 URL 交互

系统 SHALL 在显示 Git 仓库 URL 的位置提供可交互行为：点击在新页签打开仓库页面，Ctrl+点击（macOS 上为 Cmd+点击）复制 URL 到剪贴板。

#### Scenario: 点击打开仓库 URL

- **WHEN** 用户点击某同步项的 Git 仓库 URL
- **THEN** 浏览器在新页签打开该 URL 指向的仓库页面

#### Scenario: Ctrl+点击复制 URL

- **WHEN** 用户按住 Ctrl 键（macOS 上为 Cmd 键）点击 Git 仓库 URL
- **THEN** URL 被复制到剪贴板
- **AND** 显示"已复制到剪贴板"提示

#### Scenario: URL 交互提示

- **WHEN** 用户鼠标悬停在 Git 仓库 URL 上
- **THEN** 显示提示文字"点击打开，Ctrl+点击复制"

#### Scenario: Clipboard API 不可用 fallback

- **WHEN** 浏览器的 `navigator.clipboard` API 不可用（如非安全上下文环境）
- **AND** 用户 Ctrl+点击复制 URL
- **THEN** 系统 fallback 到后端 API（`POST /api/clipboard`）间接复制
- **AND** 不使用已废弃的 `document.execCommand('copy')`
- **AND** 复制成功后显示"已复制到剪贴板"提示

#### Scenario: URL 含特殊字符

- **WHEN** Git 仓库 URL 包含特殊字符（如空格、中文、`#`、`&`）
- **THEN** 交互组件正确处理 URL 编码
- **AND** 点击打开时 URL 不被截断或错误解析

### Requirement: 本地路径交互

系统 SHALL 在显示本地路径的位置提供可交互行为：点击复制路径到剪贴板，Ctrl+点击（macOS 上为 Cmd+点击）调用系统文件管理器打开所在文件夹。

#### Scenario: 点击复制本地路径

- **WHEN** 用户点击某同步项的目标路径
- **THEN** 路径被复制到剪贴板
- **AND** 显示"已复制到剪贴板"提示

#### Scenario: Ctrl+点击打开文件夹

- **WHEN** 用户按住 Ctrl 键（macOS 上为 Cmd 键）点击本地路径
- **THEN** 系统调用文件管理器打开该路径所在的文件夹

#### Scenario: 路径不存在时打开失败提示

- **WHEN** 用户 Ctrl+点击一个不存在的本地路径
- **THEN** 显示"路径不存在"提示
- **AND** 不打开文件管理器

#### Scenario: 本地路径交互提示

- **WHEN** 用户鼠标悬停在本地路径上
- **THEN** 显示提示文字"点击复制，Ctrl+点击打开文件夹"

#### Scenario: Clipboard API 不可用 fallback

- **WHEN** 浏览器的 `navigator.clipboard` API 不可用
- **AND** 用户点击复制本地路径
- **THEN** 系统 fallback 到后端 API（`POST /api/clipboard`）间接复制
- **AND** 不使用已废弃的 `document.execCommand('copy')`
- **AND** 复制成功后显示"已复制到剪贴板"提示

#### Scenario: 路径含特殊字符

- **WHEN** 本地路径包含空格、中文或其他特殊字符
- **THEN** 交互组件正确处理路径编码
- **AND** 复制时路径不被截断
- **AND** Ctrl+点击打开文件夹时路径正确传递给文件管理器

### Requirement: 文件夹打开 API 契约

系统 SHALL 提供 `POST /api/fs/open` 端点，接收路径参数并调用系统文件管理器打开所在文件夹。端点 SHALL 实施路径校验、命令注入防护和 CSRF 防护。

#### Scenario: 成功打开文件夹

- **WHEN** 前端调用 `POST /api/fs/open`，body 为 `{ "path": "C:\\Users\\test\\repo" }`
- **AND** 路径通过校验（绝对路径、不含 `..`、存在于同步项路径集合中）
- **THEN** 系统使用参数化命令调用文件管理器（Windows: `explorer /select,"path"`，macOS: `open -R "path"`，Linux: `xdg-open "dirname"`）
- **AND** 返回 HTTP 200，响应体为 `{ "success": true }`

#### Scenario: 路径不存在

- **WHEN** 前端调用 `POST /api/fs/open`，body 中的路径不存在于文件系统
- **THEN** 系统返回 HTTP 404 状态码
- **AND** 响应体包含 `error` 字段描述"路径不存在"

#### Scenario: 路径参数缺失

- **WHEN** 前端调用 `POST /api/fs/open`，body 中无 `path` 字段或为空字符串
- **THEN** 系统返回 HTTP 400 状态码
- **AND** 响应体包含 `error` 字段描述"路径参数缺失"

#### Scenario: 路径校验失败——相对路径

- **WHEN** 前端调用 `POST /api/fs/open`，body 中路径为相对路径（如 `./repo` 或 `../repo`）
- **THEN** 系统返回 HTTP 400 状态码
- **AND** 响应体包含 `error` 字段描述"仅允许绝对路径"

#### Scenario: 路径校验失败——路径遍历

- **WHEN** 前端调用 `POST /api/fs/open`，body 中路径包含 `..`（如 `C:\Users\test\..\..\Windows\System32`）
- **THEN** 系统返回 HTTP 400 状态码
- **AND** 响应体包含 `error` 字段描述"路径不允许包含目录遍历"

#### Scenario: 路径白名单校验

- **WHEN** 前端调用 `POST /api/fs/open`，body 中路径不在已知同步项路径集合中
- **THEN** 系统返回 HTTP 403 状态码
- **AND** 响应体包含 `error` 字段描述"路径不在允许范围内"

#### Scenario: 系统命令执行失败

- **WHEN** 前端调用 `POST /api/fs/open`，路径通过校验但系统文件管理器调用失败
- **THEN** 系统返回 HTTP 500 状态码
- **AND** 响应体包含 `error` 字段描述"文件管理器启动失败"

#### Scenario: 安全约束——仅打开目录

- **WHEN** 前端调用 `POST /api/fs/open`
- **THEN** 系统仅调用文件管理器打开路径所在文件夹
- **AND** 不执行任何文件内容读取、修改或删除操作
- **AND** 路径参数通过 Rust `std::process::Command::arg()` 参数化传递，禁止字符串拼接

#### Scenario: CSRF 防护

- **WHEN** 恶意网页跨域调用 `POST /api/fs/open`
- **THEN** 系统校验 `Origin` header，拒绝非 localhost 来源的请求
- **AND** 返回 HTTP 403 状态码

### Requirement: 交互行为上下文差异化

系统 SHALL 根据页面上下文差异化 URL/路径的交互行为，仅在用户可能需要下一步操作的位置启用交互。

#### Scenario: 仓库列表页 URL 交互

- **WHEN** 用户在仓库列表页查看同步项
- **THEN** 源 URL 和目标路径均可交互

#### Scenario: 任务历史页路径交互

- **WHEN** 用户在任务历史页查看任务详情
- **AND** 任务详情中显示目标路径
- **THEN** 目标路径可交互（点击复制、Ctrl+点击打开）

#### Scenario: 详情面板 URL 和路径交互

- **WHEN** 用户在仓库列表页选中某同步项，详情面板展示完整信息
- **THEN** 详情面板中的 sourceUrl 可交互（点击打开、Ctrl+点击复制）
- **AND** 详情面板中的目标路径可交互（点击复制、Ctrl+点击打开）

#### Scenario: Dashboard 概览页不启用路径交互

- **WHEN** 用户在 Dashboard 概览页查看近期任务
- **THEN** 任务列表中的仓库名称不启用 URL 交互
- **AND** 仅展示纯文本，不提供点击行为

#### Scenario: 设置页不启用路径交互

- **WHEN** 用户在设置页查看配置信息（如 `db_path`、`git_path`）
- **THEN** 路径以纯文本展示
- **AND** 不启用交互组件

#### Scenario: 存储统计页不启用路径交互

- **WHEN** 用户在存储统计页查看存储排行或趋势
- **THEN** 仓库名称和路径以纯文本展示
- **AND** 不启用交互组件

#### Scenario: 添加同步源弹窗不启用 URL 交互

- **WHEN** 用户在添加同步源弹窗中输入 URL
- **THEN** 输入框中的 URL 为可编辑文本
- **AND** 不启用 InteractiveUrl 组件行为
