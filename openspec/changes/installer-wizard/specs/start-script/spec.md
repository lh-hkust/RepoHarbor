## Purpose

Windows 启动脚本支持可配置端口，不再硬编码 8427，让用户可以通过 Web UI 设置的 `listen_port` 自定义服务监听端口。

## ADDED Requirements

### Requirement: Windows 启动脚本端口可配置

Windows 启动脚本 `start.bat` SHALL NOT 硬编码端口号。启动脚本 SHALL 不传递 `--port` 参数，让服务器使用设置中持久化的 `listen_port`。启动脚本 SHALL 保持隐藏窗口启动方式。

#### Scenario: 默认端口启动

- **WHEN** 用户通过快捷方式或自启动运行 `start.bat`
- **THEN** 服务使用数据库 `settings` 表中的 `listen_port` 值，未设置时使用默认值 8427

#### Scenario: 用户修改端口后启动

- **WHEN** 用户通过 Web UI 修改 `listen_port` 为 9090，然后重启服务
- **THEN** `start.bat` 启动服务后绑定 9090 端口
