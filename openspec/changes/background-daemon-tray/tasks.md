## 1. 依赖与基础设施

- [ ] 1.1 在 `crates/server/Cargo.toml` 添加 `tray-icon` 和 `webbrowser` crate 依赖
- [ ] 1.2 创建 `crates/server/src/tray.rs` 模块文件，声明模块结构
- [ ] 1.3 在 `crates/server/src/lib.rs` 中注册 `tray` 模块

## 2. 系统托盘实现

- [ ] 2.1 实现托盘图标初始化：使用 `repoharbor.ico` 创建系统托盘图标
- [ ] 2.2 实现托盘右键菜单：构建"打开 RepoHarbor"、"重启服务"、"停止服务"三个菜单项
- [ ] 2.3 实现"打开 RepoHarbor"菜单回调：调用 `webbrowser::open()` 打开 `http://localhost:{port}`
- [ ] 2.4 实现"停止服务"菜单回调：设置全局 shutdown 标志，触发优雅关闭流程
- [ ] 2.5 实现"重启服务"菜单回调：终止当前进程并通过 `std::process::Command` 重新启动

## 3. 优雅关闭机制

- [ ] 3.1 在 `AppState` 中添加 `shutdown_flag: Arc<AtomicBool>` 字段
- [ ] 3.2 使用 `tokio::signal::ctrl_c()` 注册 Ctrl+C 信号处理器，设置 shutdown 标志
- [ ] 3.3 实现优雅关闭流程：停止接受新任务、等待进行中任务完成（最长 30 秒）、关闭 HTTP 服务器
- [ ] 3.4 实现超时强制退出：30 秒后仍有未完成任务则强制退出，未完成任务在下次启动时由 `cleanup_orphaned_tasks` 处理

## 4. 启动流程修改

- [ ] 4.1 修改 `main.rs`：在 `axum::serve` 之前初始化系统托盘
- [ ] 4.2 修改 `main.rs`：将托盘事件循环放在独立的 tokio task 中运行
- [ ] 4.3 修改 `main.rs`：将 `axum::serve` 包装在 `tokio::select!` 中监听 shutdown 信号
- [ ] 4.4 确保服务启动时打印日志到文件而非仅控制台（可选，不影响后台运行）

## 5. 启动脚本修改

- [ ] 5.1 修改 `scripts/installer/start.bat`：改用 `powershell -WindowStyle Hidden -Command "repoharbor-server.exe --port 8080"` 启动
- [ ] 5.2 移除 `start.bat` 中的 `pause` 语句（后台模式不需要）
- [ ] 5.3 测试 `start.bat` 双击启动后无可见窗口出现

## 6. 安装程序修改

- [ ] 6.1 修改 `repoharbor.iss`：注册表自启项指向 `start.bat`（已适配隐藏窗口）
- [ ] 6.2 修改 `repoharbor.iss`：快捷方式目标指向 `start.bat`（已适配隐藏窗口）
- [ ] 6.3 确保 `repoharbor.ico` 文件包含在安装包中（已在之前修复中添加）
- [ ] 6.4 重新编译安装包验证快捷方式和自启行为

## 7. 测试与验证

- [ ] 7.1 编写单元测试：托盘菜单项构建逻辑
- [ ] 7.2 编写单元测试：优雅关闭标志设置和检测
- [ ] 7.3 手动测试：启动服务后关闭窗口，验证服务仍在运行
- [ ] 7.4 手动测试：托盘菜单"打开 RepoHarbor"功能
- [ ] 7.5 手动测试：托盘菜单"停止服务"触发优雅关闭
- [ ] 7.6 手动测试：托盘菜单"重启服务"功能
- [ ] 7.7 手动测试：开机自启无可见窗口
- [ ] 7.8 运行 `cargo build --release -p repoharbor-server` 确认编译通过
- [ ] 7.9 运行 `cargo test` 确认所有测试通过
