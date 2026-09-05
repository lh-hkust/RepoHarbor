# 验证报告 — installer-wizard

## 变更概要

为 RepoHarbor 添加 Windows 安装向导（Inno Setup 6），支持 per-user 安装、路径记忆、安装模式自动判断、端口冲突检测和安装完成选项。

## 验证结果

| 检查项 | 命令 | 结果 |
|--------|------|------|
| 编译 | `cargo build` | PASS |
| 单元测试 | `cargo test` | PASS（233 通过，0 失败，3 忽略） |

## 变更文件清单

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `scripts/installer/repoharbor.iss` | 新增 | Inno Setup 安装脚本（~235 行） |
| `scripts/installer/start.bat` | 修改 | 移除 `--port 8080` 硬编码 |
| `scripts/installer/README.txt` | 修改 | 更新端口配置说明 |
| `README.md` | 修改 | 添加 Windows Installer 功能说明 |
| `README.zh-CN.md` | 修改 | 添加 Windows 安装器功能说明 |
| `docs/tutorials/getting-started.md` | 修改 | 更新安装版描述 |

## 已推迟的运行时验证

以下验证需要实际运行 Windows 安装器，推迟到后续手动验证：

- 路径记忆验证（升级安装复用上次路径）
- 端口冲突检测验证（8080 端口占用时弹出警告）
- postinstall 选项验证（"立即运行"和"查看说明"复选框）
- per-user 安装验证（无需 UAC 弹窗，安装到 %LOCALAPPDATA%）
- 端口配置说明验证（README.txt 引用 Web UI Settings）

## 结论

编译和单元测试全部通过，变更代码不影响现有功能。运行时验证需在实际 Windows 环境中手动执行安装器完成。