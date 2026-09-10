## Purpose

使界面上的 Git 仓库 URL 和本地路径可交互，支持点击打开 URL、复制路径和打开文件夹，减少用户手动选中复制的操作成本。

## ADDED Requirements

### Requirement: Git 仓库 URL 交互

系统 SHALL 在显示 Git 仓库 URL 的位置提供可交互行为：点击在新页签打开仓库页面，Ctrl+点击复制 URL 到剪贴板。

#### Scenario: 点击打开仓库 URL

- **WHEN** 用户点击某同步项的 Git 仓库 URL
- **THEN** 浏览器在新页签打开该 URL 指向的仓库页面

#### Scenario: Ctrl+点击复制 URL

- **WHEN** 用户按住 Ctrl 键点击 Git 仓库 URL
- **THEN** URL 被复制到剪贴板
- **AND** 显示"已复制到剪贴板"提示

#### Scenario: URL 交互提示

- **WHEN** 用户鼠标悬停在 Git 仓库 URL 上
- **THEN** 显示提示文字"点击打开，Ctrl+点击复制"

### Requirement: 本地路径交互

系统 SHALL 在显示本地路径的位置提供可交互行为：点击复制路径到剪贴板，Ctrl+点击调用系统文件管理器打开所在文件夹。

#### Scenario: 点击复制本地路径

- **WHEN** 用户点击某同步项的目标路径
- **THEN** 路径被复制到剪贴板
- **AND** 显示"已复制到剪贴板"提示

#### Scenario: Ctrl+点击打开文件夹

- **WHEN** 用户按住 Ctrl 键点击本地路径
- **THEN** 系统调用文件管理器打开该路径所在的文件夹

#### Scenario: 路径不存在时打开失败提示

- **WHEN** 用户 Ctrl+点击一个不存在的本地路径
- **THEN** 显示"路径不存在"提示
- **AND** 不打开文件管理器

#### Scenario: 本地路径交互提示

- **WHEN** 用户鼠标悬停在本地路径上
- **THEN** 显示提示文字"点击复制，Ctrl+点击打开文件夹"

### Requirement: 交互行为上下文差异化

系统 SHALL 根据页面上下文差异化 URL/路径的交互行为，仅在用户可能需要下一步操作的位置启用交互。

#### Scenario: 仓库列表页 URL 交互

- **WHEN** 用户在仓库列表页查看同步项
- **THEN** 源 URL 和目标路径均可交互

#### Scenario: 任务历史页路径交互

- **WHEN** 用户在任务历史页查看任务详情
- **AND** 任务详情中显示目标路径
- **THEN** 目标路径可交互（点击复制、Ctrl+点击打开）

#### Scenario: Dashboard 概览页不启用路径交互

- **WHEN** 用户在 Dashboard 概览页查看近期任务
- **THEN** 任务列表中的仓库名称不启用 URL 交互
- **AND** 仅展示文本，不提供点击行为
