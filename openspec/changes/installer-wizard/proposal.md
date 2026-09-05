## Why

当前 Windows 安装向导存在多个体验问题：

1. **安装路径无记忆**：每次升级安装都弹窗让用户重新选择路径，增加认知负担
2. **"立即运行"会端口冲突**：启动脚本硬编码 8080 端口，如果端口被占用，安装后立即运行会失败
3. **无安装完成选项**：当前仅有桌面快捷方式和开机自启，缺少"立即运行"和"查看说明"选项
4. **安装模式选择增加认知负担**：手动选择全新/升级安装模式，应改为自动判断

## What Changes

- Windows 安装器应记住上次安装路径，升级时自动复用而非每次询问用户
- 安装完成页面应提供"立即运行"和"查看说明"选项
- 安装流程应处理目标端口被占用的情况，避免安装后立即运行失败
- Windows 启动脚本的端口不应硬编码，应支持用户配置
- 安装模式（全新/升级）应由安装器自动判断，无需用户手动选择

## Capabilities

### New Capabilities

- `installer-path-memory`: 安装路径记忆——升级时自动使用上次安装路径
- `installer-port-conflict-detection`: 安装时检测默认端口冲突，确保安装后能正常启动
- `installer-postinstall-options`: 安装完成选项——"立即运行"、"查看说明"选项

### Modified Capabilities

- `installer-windows`: Windows 安装器增强路径记忆、端口冲突处理、完成选项
- `start-script`: Windows 启动脚本支持可配置端口

## Impact

- **影响范围**：Windows 安装器脚本、Windows 启动脚本
- **依赖**：无新增依赖
- **数据库**：无变更
- **API**：无变更
- **测试**：需验证安装/升级流程、端口冲突场景
- **拆分说明**：Linux 安装改进已拆分到独立 change `linux-installer-enhancement`
