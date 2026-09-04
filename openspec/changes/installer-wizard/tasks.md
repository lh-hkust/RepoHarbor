## 1. Windows 安装器增强 — 路径记忆与安装模式

- [x] 1.1 在 `scripts/installer/repoharbor.iss` 的 `[Setup]` 段添加 `AppId` 常量（如 `AppId={{REPOHARBOR-xxxx-xxxx-xxxx-xxxxxxxxxxxx}`），并将 `UsePreviousAppDir=no` 改为 `UsePreviousAppDir=yes`，验证 Inno Setup 编译通过
- [ ] 1.2 验证升级安装时自动复用上次路径：首次安装到默认路径 → 再次运行安装器 → 确认不弹出路径选择页面
- [ ] 1.3 验证首次安装仍显示路径选择页面，且用户可通过"浏览"按钮修改路径

## 2. Windows 安装器增强 — 端口冲突检测

- [x] 2.1 在 `scripts/installer/repoharbor.iss` 的 `[Code]` 段添加 `PrepareToInstall` 函数，使用 Pascal Script 的 socket API 检测端口 8080 是否被占用，验证函数编译通过
- [ ] 2.2 验证端口可用时安装正常完成，不显示冲突提示
- [ ] 2.3 验证端口被占用时显示冲突警告，提供"继续安装"和"取消安装"选项
- [ ] 2.4 验证选择"取消安装"时安装终止，不写入文件或注册表

## 3. Windows 安装器增强 — 安装完成选项

- [x] 3.1 在 `scripts/installer/repoharbor.iss` 的 `[Run]` 段添加 `postinstall` 项："立即运行 RepoHarbor"（默认勾选，启动 `start.bat`），验证完成页面显示复选框
- [x] 3.2 在 `[Run]` 段添加 `postinstall` 项："查看说明文档"（默认不勾选，打开 `README.txt`），验证完成页面显示复选框
- [ ] 3.3 验证同时勾选两项时安装器同时启动服务和打开 README.txt

## 4. Windows 安装器增强 — 安装权限与路径

- [x] 4.1 将 `scripts/installer/repoharbor.iss` 的 `PrivilegesRequired` 从 `admin` 改为 `lowest`，`DefaultDirName` 从 `{autopf}\RepoHarbor` 改为 `{localappdata}\Programs\RepoHarbor`，验证与 `release-packaging` spec 一致
- [ ] 4.2 验证 per-user 安装不需要 UAC 弹窗，安装路径为 `%LOCALAPPDATA%\Programs\RepoHarbor`

## 5. 启动脚本端口可配置

- [x] 5.1 修改 `scripts/installer/start.bat`，去掉 `--port 8080` 参数，改为 `repoharbor-server.exe`（不传端口），验证服务正常启动并使用默认或设置中的端口
- [ ] 5.2 验证通过 Web UI 修改 `listen_port` 后重启服务，`start.bat` 启动的服务使用新端口

## 6. 文档更新

- [ ] 6.1 更新 `scripts/installer/README.txt`，补充安装完成选项说明和端口配置说明，验证文档内容准确
- [ ] 6.2 更新 `README.md` 和 `README.zh-CN.md` 的 Windows 安装说明部分，补充安装模式自动判断和端口冲突检测说明，验证文档内容准确

## 7. 集成验证

- [ ] 7.1 运行 `cargo build -p repoharbor-server` 验证 Rust 代码不受影响（本次变更不涉及 Rust 代码）
- [ ] 7.2 运行 `npm run build` 验证前端不受影响（本次变更不涉及前端代码）
- [ ] 7.3 运行 Inno Setup 编译 `iscc /DVersion="0.2.0" scripts/installer/repoharbor.iss` 验证安装器脚本编译通过
- [ ] 7.4 运行 `cargo test` 验证现有单元测试全部通过（回归测试）
