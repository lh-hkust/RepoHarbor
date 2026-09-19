## Why

RepoHarbor 当前在 Release 构建下运行时仍会弹出 CMD 窗口，且端口被占用时直接失败退出而非自动探测可用端口。系统托盘菜单功能不足，缺少暂停/恢复、运行时参数设置和退出程序等关键操作。本次变更解决后台静默运行、端口冲突自动处理和托盘体验增强三个问题。

## What Changes

- 在 Release 构建下添加 `#![windows_subsystem = "windows"]` 属性，彻底消除 CMD 窗口
- 端口被占用时自动递增探测可用端口（当前为重试3次后失败退出），并在托盘菜单动态更新浏览器访问链接
- 托盘菜单新增"暂停服务"和"恢复服务"操作，暂停时停止调度轮询和端口监听，图标变灰
- 托盘菜单新增"运行时参数设置"入口，提供端口配置的二级菜单或原生对话框
- 托盘菜单新增"退出程序"操作，与"停止服务"区分（停止=暂停，退出=彻底关闭进程）
- 托盘菜单保留"打开桌面版"占位项，在无桌面版编译支持时禁用并提示
- 端口修改通过已有的重启机制生效（用户在托盘设置修改端口后触发服务重启）

## Capabilities

### New Capabilities
<!-- 本次无新增 capability，所有变更均是对已有 capability 的行为增强 -->

### Modified Capabilities
- `background-daemon`: 增强 Windows 后台运行行为——Release 构建使用 `windows_subsystem = "windows"` 彻底隐藏 CMD 窗口；托盘菜单从 3 项扩展到 7 项（新增暂停/恢复、参数设置、打开桌面版占位、退出程序）；暂停/恢复状态影响调度轮询和图标显示
- `runtime-settings`: 新增端口冲突自动递增探测行为——当配置端口被占用时自动递增尝试后续端口，绑定成功后更新托盘链接；新增通过托盘菜单访问端口设置的交互路径

## Impact

- **crates/server/src/main.rs**: 添加 `windows_subsystem` 属性，重构端口绑定逻辑为自动递增探测
- **crates/server/src/tray.rs**: 扩展 `TrayAction` 枚举（新增 Pause/Resume/Settings/Quit），扩展菜单项，实现暂停/恢复逻辑和图标变灰
- **crates/server/src/routes/settings.rs**: 可能需要新增托盘设置交互的 API 端点
- **crates/server/Cargo.toml**: 可能需要新增原生对话框依赖（如 `native-windows-gui` 或使用 Win32 API）
- **前端**: 设置页可能需要适配托盘设置入口的端口修改流程
