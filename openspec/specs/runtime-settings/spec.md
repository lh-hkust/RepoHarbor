# runtime-settings Specification

## Purpose
TBD - created by archiving change runtime-settings. Update Purpose after archive.

## Requirements

### Requirement: 监听端口配置

系统 SHALL 在设置中持久化存储监听端口 `listen_port`，默认值为 8427。用户 SHALL 能通过 UI 或托盘菜单修改监听端口。端口修改后系统 SHALL 触发优雅重启流程使新端口生效。CLI `--port` 参数 SHALL 作为覆盖，优先级高于设置值。

当配置端口被占用时，系统 SHALL 自动递增探测后续端口（从配置端口开始到 65535，最多尝试 100 个端口）。探测和绑定 SHALL 使用同一个 socket（通过 `std::net::TcpListener::bind` 成功后转换为 `tokio::net::TcpListener::from_std`），消除探测与绑定之间的竞态窗口。绑定成功后 SHALL 在托盘 tooltip 和菜单状态行动态更新实际端口。自动探测的端口 SHALL NOT 持久化到设置（仅当前运行时有效），用户需显式保存才会持久化。

端口优先级（从高到低）：
1. CLI `--port` 参数
2. `REPOHARBOR_PORT` 环境变量
3. 数据库 `listen_port` 设置
4. 系统默认值 8427

#### Scenario: 从设置读取端口
- **WHEN** 服务启动且未提供 `--port` CLI 参数
- **THEN** 服务从数据库 `settings` 表读取 `listen_port` 值并绑定该端口

#### Scenario: CLI 参数覆盖设置
- **WHEN** 服务启动且提供了 `--port 9090` CLI 参数
- **THEN** 服务使用 9090 端口，不读取设置中的 `listen_port`

#### Scenario: UI 修改端口触发重启
- **WHEN** 用户在 UI 中修改 `listen_port` 为 9090 并保存
- **THEN** 前端显示 5 秒倒计时
- **AND** 倒计时结束后调用 `POST /api/settings/restart` 触发服务重启
- **AND** 服务在新端口 9090 上重新启动
- **AND** 前端轮询检测新端口可用后自动重连

#### Scenario: 端口被占用时自动递增
- **WHEN** 服务启动时配置端口 8427 被其他程序占用
- **THEN** 系统 SHALL 自动尝试 8428、8429... 直至找到可用端口（最多到 65535）
- **AND** 探测与绑定使用同一 socket，消除竞态
- **AND** 托盘 tooltip 和菜单状态行 SHALL 更新为实际绑定的端口
- **AND** 系统 SHALL 在日志中记录端口冲突和自动探测结果

#### Scenario: 配置端口接近 65535 时不溢出
- **WHEN** 配置端口为 65535 且该端口被占用
- **THEN** 系统 SHALL 尝试 65535 后停止（不再递增）
- **AND** 记录错误日志"端口 65535 被占用且无法递增"
- **AND** 托盘 SHALL 显示错误状态图标
- **AND** 系统 SHALL 保持托盘存活，不自动退出

#### Scenario: 自动探测端口不持久化
- **WHEN** 系统通过自动递增探测绑定了端口 8429（配置端口为 8427）
- **THEN** 数据库中的 `listen_port` SHALL 保持 8427 不变
- **AND** 下次启动时 SHALL 再次从 8427 开始尝试

#### Scenario: 所有端口均被占用
- **WHEN** 配置端口及后续可用范围均被占用（`bind_available_port` 返回 None）
- **THEN** 系统 SHALL 记录错误日志
- **AND** 托盘 SHALL 显示错误状态图标（`repoharbor-error.ico`）
- **AND** tooltip SHALL 显示 `"RepoHarbor — 错误: 无可用端口"`
- **AND** 系统 SHALL 保持托盘事件循环运行（不自动退出）
- **AND** 用户 SHALL 能通过托盘菜单"退出程序"手动退出
- **AND** 系统 SHALL NOT 自动发送 `TrayCommand::Shutdown`

### Requirement: 开机自启切换

系统 SHALL 在设置中存储 `auto_start` 布尔值。用户 SHALL 能通过 UI 切换开机自启。切换为开启时系统 SHALL 在注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `RepoHarbor` 键值。切换为关闭时系统 SHALL 删除该注册表项。

#### Scenario: 开启开机自启
- **WHEN** 用户在 UI 中将 `auto_start` 切换为开启
- **THEN** 系统在注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `RepoHarbor` 键值，指向安装路径下的启动脚本

#### Scenario: 关闭开机自启
- **WHEN** 用户在 UI 中将 `auto_start` 切换为关闭
- **THEN** 系统删除注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\RepoHarbor` 键值

#### Scenario: 查询自启状态
- **WHEN** 前端加载设置页面
- **THEN** 系统返回 `auto_start` 当前状态（注册表项存在为 true，不存在为 false）

### Requirement: 数据路径设置与迁移

系统 SHALL 在 UI 中暴露 `db_path` 数据路径设置。用户修改数据路径时系统 SHALL 自动将现有数据（数据库文件和缓存目录）复制到新路径。迁移过程中系统 SHALL 关闭数据库连接、复制文件、更新路径设置、重新打开数据库。迁移失败时系统 SHALL 回滚到原路径并提示错误。

#### Scenario: 修改数据路径触发迁移
- **WHEN** 用户在 UI 中修改 `db_path` 为新路径并保存
- **THEN** 系统关闭当前数据库连接
- **AND** 将所有数据文件（数据库和缓存）复制到新路径
- **AND** 更新 `db_path` 设置为新路径
- **AND** 重新在新路径打开数据库
- **AND** 提示用户需要重启服务以完全生效

#### Scenario: 迁移失败回滚
- **WHEN** 数据路径迁移过程中文件复制失败
- **THEN** 系统回滚 `db_path` 到原值
- **AND** 在原路径重新打开数据库
- **AND** 返回错误信息提示用户迁移失败

### Requirement: 服务重启 API

系统 SHALL 提供 `POST /api/settings/restart` API 端点。调用该端点后系统 SHALL 触发优雅关闭流程并立即重新启动服务进程。重启前系统 SHALL 保存当前 `listen_port` 设置。

#### Scenario: 调用重启 API
- **WHEN** 前端调用 `POST /api/settings/restart`
- **THEN** 系统触发优雅关闭流程
- **AND** 通过 `std::process::Command::new(current_exe)` 重新启动服务
- **AND** 新进程使用设置中的 `listen_port` 绑定端口

### Requirement: 默认入口页面设置

系统 SHALL 在设置中持久化存储 `default_landing_page` 配置项，允许用户在一级页面范围内自定义应用启动时的默认入口页面，默认值为 `dashboard`。

#### Scenario: 读取默认入口设置

- **WHEN** 应用启动并访问根路径
- **THEN** 系统从数据库 settings 表读取 `default_landing_page` 值
- **AND** 重定向到对应的页面 URL

#### Scenario: 修改默认入口

- **WHEN** 用户在设置页将默认入口从 dashboard 改为 repositories
- **AND** 点击保存
- **THEN** 系统将 `default_landing_page` 更新为 repositories
- **AND** 下次访问根路径时重定向到 `/#/repositories`

#### Scenario: 默认入口选项范围

- **WHEN** 用户在设置页查看默认入口选项
- **THEN** 选项列表包含所有一级页面（dashboard、repositories、tasks、settings、storage-stats）
- **AND** 不包含二级 tab 或更深层级页面

#### Scenario: 首次启动使用默认值

- **WHEN** 系统首次启动且 settings 表中无 `default_landing_page` 键
- **AND** 用户访问根路径
- **THEN** 系统使用硬编码默认值 `dashboard`
- **AND** 重定向到 `/#/dashboard`

#### Scenario: 无效值 fallback

- **WHEN** `default_landing_page` 存储值无效（如页面已被移除或值被手动篡改）
- **AND** 用户访问根路径
- **THEN** 系统回退到硬编码默认值 `dashboard`
- **AND** 重定向到 `/#/dashboard`
- **AND** 不抛出错误

### Requirement: 托盘菜单端口设置

系统 SHALL 在托盘菜单的"运行时参数设置"中提供端口配置入口。点击后 SHALL 在默认浏览器打开设置页面 `http://localhost:{实际端口}/settings`，用户通过 Web UI 修改端口并保存后触发服务重启。此方案复用已有的 Web UI 设置页面，避免引入 Win32 原生对话框的复杂性和体验割裂。

#### Scenario: 通过托盘打开设置页
- **WHEN** 用户点击托盘菜单"运行时参数设置"
- **THEN** 系统 SHALL 在默认浏览器打开 `http://localhost:{实际端口}/settings`
- **AND** 用户在 Web UI 中修改端口并保存后触发服务重启

#### Scenario: 暂停状态下通过托盘修改端口
- **WHEN** 用户在暂停状态下通过托盘设置修改端口
- **THEN** 系统 SHALL 持久化新端口到数据库（通过 channel 直接写入，不依赖 HTTP API）
- **AND** SHALL 触发服务重启（而非恢复）
