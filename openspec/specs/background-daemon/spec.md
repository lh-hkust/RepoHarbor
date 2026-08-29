# background-daemon Specification

## Purpose
TBD - created by archiving change background-daemon-tray. Update Purpose after archive.
## Requirements
### Requirement: 后台进程模式

系统 SHALL 以隐藏窗口方式运行服务进程，关闭命令行窗口 SHALL NOT 导致服务退出。服务进程 SHALL 在后台持续运行直到用户通过系统托盘菜单或任务管理器显式停止。

#### Scenario: 关闭控制台窗口服务不退出
- **WHEN** 用户通过 `start.bat` 启动服务后关闭弹出的命令行窗口
- **THEN** 服务进程继续在后台运行，Web UI 仍可正常访问

#### Scenario: 开机自启无可见窗口
- **WHEN** 系统开机并触发注册表自启项
- **THEN** 服务以后台方式启动，不显示任何可见窗口

#### Scenario: 后台进程可被任务管理器终止
- **WHEN** 用户打开任务管理器找到 `repoharbor-server.exe` 进程并结束进程
- **THEN** 服务停止运行

### Requirement: 系统托盘图标

系统 SHALL 在服务运行时在 Windows 系统托盘显示 RepoHarbor 图标。托盘图标 SHALL 提供右键菜单包含以下操作："打开 RepoHarbor"（在默认浏览器打开 Web UI）、"重启服务"（终止当前进程并重新启动）、"停止服务"（触发优雅关闭）。

#### Scenario: 托盘图标显示
- **WHEN** 服务启动
- **THEN** 系统托盘出现 RepoHarbor 图标（使用 `repoharbor.ico`）

#### Scenario: 打开 Web UI
- **WHEN** 用户右键托盘图标并点击"打开 RepoHarbor"
- **THEN** 系统在默认浏览器中打开 `http://localhost:{port}`

#### Scenario: 重启服务
- **WHEN** 用户右键托盘图标并点击"重启服务"
- **THEN** 当前服务进程终止并立即重新启动，端口在 3 秒内重新可用

#### Scenario: 停止服务
- **WHEN** 用户右键托盘图标并点击"停止服务"
- **THEN** 服务触发优雅关闭，完成进行中的任务后退出，托盘图标消失

### Requirement: 优雅关闭

系统 SHALL 在收到停止信号时执行优雅关闭流程：停止接受新的同步任务、等待进行中的任务完成（最长 30 秒）、关闭 HTTP 服务器、释放数据库连接、退出进程。

#### Scenario: 优雅关闭完成进行中任务
- **WHEN** 用户通过托盘菜单点击"停止服务"时有同步任务正在执行
- **THEN** 系统等待同步任务完成（最长 30 秒）后退出，未完成任务标记为 `interrupted` 状态

#### Scenario: 优雅关闭超时强制退出
- **WHEN** 优雅关闭等待超过 30 秒仍有任务未完成
- **THEN** 系统强制退出，未完成任务在下次启动时被 `cleanup_orphaned_tasks` 标记为 `interrupted`

#### Scenario: Ctrl+C 信号触发优雅关闭
- **WHEN** 服务进程收到 Ctrl+C 信号（SIGINT / CTRL_C_EVENT）
- **THEN** 系统执行与"停止服务"相同的优雅关闭流程

