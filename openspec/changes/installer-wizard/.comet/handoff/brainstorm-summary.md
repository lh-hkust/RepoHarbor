# Brainstorming Summary: installer-wizard

## Context

Windows 安装器改进，基于 Inno Setup。当前 ISS 存在路径不记忆、端口硬编码、无完成选项、需管理员权限等问题。

## Key Findings from Context Exploration

1. **设计缺口：`{commondesktop}`** — 当前 ISS 第 49 行使用 `{commondesktop}` 创建桌面快捷方式，需管理员权限。改为 `PrivilegesRequired=lowest` 后必须改为 `{userdesktop}`。
2. **`PrivilegesRequiredOverridesAllowed=dialog`** — 在 `lowest` 模式下无意义，应移除。
3. **README.txt 提到 `--port 8080`** — 需同步更新。
4. **release-packaging spec 已指定 per-user** — spec 中默认路径为 `%LOCALAPPDATA%\Programs\RepoHarbor`，ISS 未对齐。

## Clarifying Questions & Answers

### Q1: 端口冲突检测实现方案
- **用户选择**: A — Winsock via LoadDLL
- **理由**: 自包含、快速(~10ms)、无外部依赖
- **实现**: 在 `[Code]` 段声明 `external` 函数调用 `ws2_32.dll` 的 `WSAStartup`/`socket`/`bind`/`closesocket`/`WSACleanup`/`htons`，定义 `TWSAData`/`TSockAddrIn` 结构体，通过尝试 bind 检测端口可用性

### Q2: 旧版迁移策略
- **用户选择**: A — 检测 + 提示卸载
- **Subagent 分析结论**:
  - Inno Setup 不支持自动跨模式迁移（admin→per-user）
  - 相同 AppId + 不同 PrivilegesRequired 不被视为"同一应用"（注册表存储在不同 Hive）
  - 用户数据在 `%APPDATA%\repoharbor\`，与安装目录分离，卸载旧安装不会影响数据
  - VS Code 做法：不同 AppId，不自动卸载，让用户自行处理
- **实现**: 在 `InitializeSetup` 中检查 `HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\RepoHarbor_is1`，提示用户卸载旧版

## Design Decisions

| # | 决策 | 选择 | 来源 |
|---|------|------|------|
| D1 | 路径记忆 | `UsePreviousAppDir=yes` + `AppId` | OpenSpec |
| D2 | 端口检测 | Winsock via LoadDLL | Q1 |
| D3 | 安装完成选项 | `postinstall` 标志 | OpenSpec |
| D4 | start.bat | 去掉 `--port 8080` | OpenSpec |
| D5 | 安装权限 | `PrivilegesRequired=lowest` + `{localappdata}` | OpenSpec |
| D6 | 安装模式检测 | `AppId` 检测 | OpenSpec |
| D7 | 旧版迁移 | `InitializeSetup` 检测 HKLM + 提示卸载 | Q2 |
| D8 | 桌面快捷方式 | `{commondesktop}` → `{userdesktop}` | 上下文探索 |
| D9 | 移除 `PrivilegesRequiredOverridesAllowed` | `lowest` 下无意义 | 上下文探索 |
| D10 | `UsePreviousPrivileges=no` | 跨模式检测无效 | Subagent 分析 |
| D11 | 运行中进程处理 | `CloseApplications=yes` + `PrepareToInstall` 检测+提示关闭 | 用户反馈 |
| D12 | 不需要系统重启 | `/SILENT /NORESTART`，无系统级服务 | 用户反馈 |

## Files to Modify

1. `scripts/installer/repoharbor.iss` — [Setup]、[Icons]、[Code]、[Run] 段
2. `scripts/installer/start.bat` — 去掉 `--port 8080`
3. `scripts/installer/README.txt` — 去掉 `--port 8080` 引用

## Risks

- **端口检测误报**: 防火墙可能阻止 socket 操作 → 检测失败时仅警告，不阻止安装
- **旧版卸载需要管理员权限**: per-user 安装器无法卸载 admin 安装 → 提示用户手动卸载
- **旧桌面快捷方式残留**: `{commondesktop}\RepoHarbor.lnk` 需管理员权限删除 → 旧版卸载器会清理；如未卸载，文档说明手动清理
- **安装时软件正在运行**: 文件锁定导致安装失败 → `CloseApplications=yes` + `PrepareToInstall` 检测进程并提示关闭
- **路径记忆显示**: `UsePreviousAppDir=yes` + `DisableDirPage=no`（默认）→ 路径选择页面显示上次路径且可修改
