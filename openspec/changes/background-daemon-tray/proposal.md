## Why

RepoHarbor 服务当前以前台控制台程序运行，用户关闭命令行窗口即导致服务退出。安装程序的开机自启功能也通过 `start.bat` 弹出可见窗口实现，体验不佳。需要将服务改为后台运行，并提供系统托盘 UI 让用户控制服务的启停。

## What Changes

- 新增后台守护进程模式：服务以隐藏窗口方式运行，关闭控制台窗口不影响服务
- 新增系统托盘图标：右键菜单提供"打开 Web UI"、"重启服务"、"停止服务"等操作
- 修改 `start.bat` 启动方式：使用 `start /min` 或 PowerShell 隐藏窗口启动，不再显示可见控制台
- 修改安装程序 ISS：开机自启改为后台启动方式（无可见窗口）
- 新增优雅关闭机制：服务收到停止信号时完成进行中的任务后退出
- 分析是否实现完整 Windows 服务（SCM 注册）的收益，决定是否采用

## Capabilities

### New Capabilities
- `background-daemon`: 后台守护进程模式，包括隐藏窗口启动、系统托盘 UI（启停/重启服务）、优雅关闭信号处理

### Modified Capabilities
- `release-packaging`: 安装程序启动方式和快捷方式需要适配后台模式

## Impact

- **代码**：`crates/server/src/main.rs`（启动逻辑、信号处理）、新增托盘模块、`scripts/installer/start.bat`、`scripts/installer/repoharbor.iss`
- **依赖**：可能新增 `tray-icon` 或 `tao`/`wry` crate 用于系统托盘
- **API**：无需新增 API，托盘直接调用本地进程管理
- **安装程序**：快捷方式和注册表自启项需要适配后台启动
