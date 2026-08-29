## Context

RepoHarbor 服务当前通过 `start.bat` 以前台控制台方式启动，显示可见的命令行窗口。安装程序通过注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 实现开机自启，但启动的也是 `start.bat`，会弹出可见窗口。用户关闭窗口即导致服务退出，体验不佳。

当前架构：
- `crates/server/src/main.rs`：tokio 异步运行时，`axum::serve` 阻塞主线程
- `scripts/installer/start.bat`：`repoharbor-server.exe --port 8080` + `pause`
- `scripts/installer/repoharbor.iss`：注册表自启指向 `start.bat`
- `crates/desktop/`：占位 crate，未实现

## Goals / Non-Goals

**Goals:**
- 服务以隐藏窗口方式后台运行，关闭控制台窗口不影响服务
- 提供系统托盘图标，右键菜单支持"打开 Web UI"、"重启服务"、"停止服务"
- 开机自启以后台方式启动（无可见窗口）
- 服务收到停止信号时优雅关闭（完成进行中的任务后退出）

**Non-Goals:**
- 不实现完整 Windows 服务（SCM 注册）——经分析收益不足（见 Decisions）
- 不实现 Linux 后台守护进程（本次仅 Windows）
- 不添加通知气泡推送功能
- 不修改前端 UI

## Decisions

### D1: 不采用 Windows SCM 服务，使用隐藏窗口 + 系统托盘方案

**选择**：隐藏窗口 + `tray-icon` crate 实现后台运行
**替代方案**：Windows 服务（SCM 注册，使用 `windows-service` crate）
**理由**：
- SCM 方式需要管理员权限安装/卸载服务，增加部署复杂度
- SCM 服务运行在 `LocalSystem` 账户下，文件权限和用户数据路径与用户交互模式不一致
- SCM 服务调试困难，开发体验差
- 隐藏窗口方案足够满足"关窗口不退出"需求，且托盘 UI 提供直观的启停控制
- 后续如需 SCM 可独立变更，不影响当前架构

### D2: 使用 `tray-icon` crate 实现系统托盘

**选择**：`tray-icon` crate（跨平台、轻量、纯 Rust）
**替代方案**：`tao` + `wry`（太重，引入 WebView2 依赖）、`systray`（已停止维护）
**理由**：`tray-icon` 仅依赖 Win32 API，无额外运行时依赖，与 Rust tokio 生态兼容

### D3: 启动方式改为 PowerShell 隐藏窗口

**选择**：`start.bat` 改用 `powershell -WindowStyle Hidden -Command "repoharbor-server.exe --port 8080"`
**替代方案**：`start /min repoharbor-server.exe`（仍会在任务栏显示最小化窗口）
**理由**：`-WindowStyle Hidden` 完全隐藏窗口，不在任务栏显示

### D4: 优雅关闭通过 `ctrlc` crate 捕获 Ctrl+C 信号

**选择**：`ctrlc` crate 设置信号处理器，设置全局 shutdown 标志，tokio 任务检测标志后优雅退出
**替代方案**：`tokio::signal::ctrl_c()`（功能相同但不需要额外依赖）
**理由**：`tokio::signal::ctrl_c()` 已足够，不引入额外依赖

### D5: 托盘菜单项

- "打开 RepoHarbor" → 调用 `webbrowser` crate 打开 `http://localhost:{port}`
- "重启服务" → 终止当前进程并重新启动（通过 `std::process::Command::new(current_exe)`）
- "停止服务" → 触发优雅关闭
- 托盘图标使用 `repoharbor.ico`

## Risks / Trade-offs

- **[风险] 隐藏窗口方式仍可在任务管理器中被误杀** → 托盘图标提供"停止服务"菜单，用户有明确停止途径
- **[风险] 重启服务时端口可能未及时释放** → 重启前等待 1 秒，绑定失败时重试 3 次
- **[风险] 托盘图标在某些 Windows 版本上可能不显示** → 使用标准 Win32 API，兼容 Windows 10/11
- **[权衡] 隐藏窗口方式不如 SCM 服务"真正"后台** → 对于桌面应用场景足够，SCM 是过度工程化

## Migration Plan

1. 在 `crates/server/Cargo.toml` 添加 `tray-icon`、`webbrowser` 依赖
2. 新增 `crates/server/src/tray.rs` 模块，实现托盘图标和菜单
3. 修改 `main.rs`：在 `axum::serve` 之前初始化托盘，在 tokio spawn 中运行托盘事件循环
4. 修改 `start.bat`：改用 PowerShell 隐藏窗口启动
5. 修改 `repoharbor.iss`：注册表自启改为指向新的 `start.bat`
6. 快捷方式目标改为 `start.bat`（已适配隐藏窗口）

## Open Questions

- 托盘图标双击行为：打开 Web UI 还是显示/隐藏窗口？（建议：打开 Web UI）
- 是否需要在托盘菜单中显示服务状态（运行中/同步中）？（建议：是，但可后续迭代）
