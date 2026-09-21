# repo-list-ux Specification

## Purpose
仓库列表页的展示与交互行为规范——定义表格列布局、热区点击响应、操作按钮可见性与行为、删除确认流程。

## Requirements

### Requirement: 仓库列表表格列布局

系统 SHALL 在仓库列表页显示 5 列表格：仓库（平台 badge + 名称 + owner + 同步项数）| 渡口 | 同步状态 | 大小 | 操作。每列 SHALL 显示对应聚合信息，同步项数为该仓库关联的 sync_items 数量，同步状态为聚合状态（idle/syncing/error/mixed），大小为该仓库所有同步项的 storage_size 总和。

#### Scenario: 显示仓库列表

- **WHEN** 用户导航到仓库栏目
- **THEN** 系统显示仓库列表表格，包含 5 列
- **AND** 仓库列显示平台 badge（GitHub/Gitee/其他）、仓库名称、owner、同步项数
- **AND** 渡口列显示关联渡口名称
- **AND** 同步状态列显示聚合状态图标和文字
- **AND** 大小列显示人类可读的总存储大小
- **AND** 操作列在行 hover 时显示操作按钮
- **AND** 触屏设备（不支持 hover）操作列始终显示操作按钮

#### Scenario: 空仓库列表

- **WHEN** 用户导航到仓库栏目且无任何仓库
- **THEN** 系统显示空状态提示"暂无仓库"

### Requirement: 仓库列表热区交互

系统 SHALL 将仓库名、同步状态、大小三个单元格设为热区，点击触发不同的详情展示行为。系统 SHALL NOT 在页面加载时自动打开任何仓库的抽屉。

#### Scenario: 点击仓库名打开抽屉

- **WHEN** 用户点击仓库行的仓库名单元格
- **THEN** 系统打开该仓库的详情抽屉
- **AND** 抽屉显示该仓库的同步项列表
- **AND** 抽屉点击事件不触发行选中

#### Scenario: 页面加载不自动打开抽屉

- **WHEN** 用户导航到仓库列表页面
- **THEN** 系统加载仓库列表
- **AND** 不自动打开任何仓库的抽屉
- **AND** 抽屉仅在用户主动点击仓库名时打开

#### Scenario: 点击同步状态打开 Popover

- **WHEN** 用户点击仓库行的同步状态单元格
- **THEN** 系统在该单元格附近弹出 Popover
- **AND** Popover 显示该仓库各同步项的状态列表（名称 + 状态 + 最后同步时间）
- **AND** Popover 首次打开时从后端懒加载同步项数据
- **AND** 再次点击状态单元格或点击 Popover 外部关闭 Popover

#### Scenario: 点击大小打开 Popover

- **WHEN** 用户点击仓库行的大小单元格
- **THEN** 系统在该单元格附近弹出 Popover
- **AND** Popover 显示该仓库各同步项的大小明细（名称 + 大小 + 占比）
- **AND** Popover 首次打开时从后端懒加载同步项数据
- **AND** 再次点击大小单元格或点击 Popover 外部关闭 Popover

### Requirement: 仓库操作按钮

系统 SHALL 在仓库行 hover 时显示 3 个操作按钮：立即同步/停止、暂停调度/恢复、删除。按钮行为 SHALL 根据仓库当前状态动态切换。

#### Scenario: 立即同步

- **WHEN** 仓库无正在进行的同步任务
- **AND** 用户点击"立即同步"按钮
- **THEN** 系统触发该仓库所有未暂停同步项的同步任务

#### Scenario: 停止正在进行的同步

- **WHEN** 仓库有正在进行的同步任务
- **AND** 用户点击"停止同步"按钮
- **THEN** 系统取消该仓库所有正在进行的同步任务

#### Scenario: 暂停调度

- **WHEN** 仓库同步调度处于启用状态
- **AND** 用户点击"暂停调度"按钮
- **THEN** 系统将该仓库所有同步项标记为 paused=true
- **AND** 调度器不再为这些同步项创建新任务
- **AND** 已同步的本地文件保留，仍可被检索

#### Scenario: 恢复调度

- **WHEN** 仓库同步调度处于暂停状态
- **AND** 用户点击"恢复调度"按钮
- **THEN** 系统将该仓库所有同步项标记为 paused=false
- **AND** 调度器恢复为这些同步项创建新任务

### Requirement: 仓库删除确认流程

系统 SHALL 在删除仓库前显示确认弹窗，弹窗 SHALL 包含删除影响范围预览。删除操作 SHALL 级联清理关联数据。

#### Scenario: 显示删除影响范围

- **WHEN** 用户点击仓库行的"删除"按钮
- **THEN** 系统弹出删除确认弹窗
- **AND** 弹窗调用 GET /api/repositories/:id/delete-preview 获取影响范围
- **AND** 弹窗显示将被删除的同步项数量、关联任务数量、本地文件路径列表
- **AND** 弹窗显示"确认删除"和"取消"按钮

#### Scenario: 删除预览加载失败

- **WHEN** delete-preview API 返回错误
- **THEN** 弹窗显示错误信息
- **AND** "确认删除"按钮禁用

#### Scenario: 确认删除

- **WHEN** 用户在删除确认弹窗中点击"确认删除"
- **THEN** 系统调用 DELETE /api/repositories/:id 执行级联删除
- **AND** 系统删除 sync_items 记录、sync_tasks 记录、dock_repository 关联、repositories 记录
- **AND** 系统删除已同步的本地文件
- **AND** 删除完成后从列表中移除该行

#### Scenario: 取消删除

- **WHEN** 用户在删除确认弹窗中点击"取消"
- **THEN** 弹窗关闭，不执行任何删除操作
