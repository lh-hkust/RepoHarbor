# runtime-settings Specification

## Purpose
TBD - created by archiving change runtime-settings. Update Purpose after archive.
## Requirements
### Requirement: 监听端口配置

系统 SHALL 在设置中持久化存储监听端口 `listen_port`，默认值为 8080。用户 SHALL 能通过 UI 修改监听端口。端口修改后系统 SHALL 触发优雅重启流程使新端口生效。CLI `--port` 参数 SHALL 作为覆盖，优先级高于设置值。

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

