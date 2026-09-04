# Comet Design Handoff

- Change: installer-wizard
- Phase: design
- Mode: compact
- Context hash: ac72803abeb86c327635a8fd0ef7b9034193bb263b8b99a5291f92695889decb

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/installer-wizard/proposal.md

- Source: openspec/changes/installer-wizard/proposal.md
- Lines: 1-38
- SHA256: a3fd4da449bb60faec69f54996cc2a6b72e79dbebee1960039849c9b1f480668

```md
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

```

## openspec/changes/installer-wizard/design.md

- Source: openspec/changes/installer-wizard/design.md
- Lines: 1-85
- SHA256: 8f23d7321b078d0af204e5be2540c28e7b6ff9e41082f66a9b1d8a524fe478f4

[TRUNCATED]

```md
## Context

当前 Windows 安装向导基于 Inno Setup（`scripts/installer/repoharbor.iss`），存在以下限制：

- `UsePreviousAppDir=no` — 显式禁用路径记忆
- `PrivilegesRequired=admin` — 需要管理员权限，但数据存储在用户空间 `%APPDATA%`
- `start.bat` 硬编码 `--port 8080`，无法利用服务器已有的 `listen_port` 设置
- 安装完成页面无"立即运行"或"查看说明"选项
- 无安装模式自动检测，每次安装都走完整流程

服务器端口解析逻辑（`main.rs: resolve_port`）已支持 CLI > settings > 默认值的三级优先级，`listen_port` 可通过 Web UI 修改并持久化到数据库。

## Goals / Non-Goals

**Goals:**

- 通过 Inno Setup 内置机制和 Pascal Script 实现路径记忆、端口检测和完成选项
- 简化 `start.bat`，去掉硬编码端口，复用服务器已有的端口配置体系
- 将 `PrivilegesRequired` 改为 `lowest`，实现 per-user 安装，与数据存储位置一致

**Non-Goals:**

- 不修改服务器的端口解析逻辑或 `resolve_port` 函数
- 不修改 Web UI 的端口配置功能
- 不添加新的 Rust 依赖
- 不改变制品命名规范或构建脚本的参数化结构
- 不实现安装过程中的端口自动分配（用户需手动通过 UI 修改端口）
- 不涉及 Linux 安装改进（已拆分到 `linux-installer-enhancement` change）

## Decisions

### D1: 路径记忆 — 使用 Inno Setup 内置机制

**选择**: `UsePreviousAppDir=yes` + `AppId` 常量

**理由**: Inno Setup 原生支持路径记忆，只需一行配置变更。`AppId` 用于标识同一应用的安装实例，升级时自动匹配上次路径。

**备选方案**: 通过注册表存储路径并在 `[Code]` 段读取。更复杂且无额外收益。

### D2: 端口冲突检测 — Inno Setup Pascal Script

**选择**: 在 `PrepareToInstall` 事件函数中使用 Pascal Script 检测端口 8080 是否被占用

**理由**: 在文件复制前检测，避免安装到一半才发现端口冲突。Pascal Script 原生支持 Windows API 调用。

**备选方案**: 在 `start.bat` 中检测端口。缺点是安装已完成，用户体验差。

**实现**: 使用 Pascal Script 的 socket API 检测端口可用性。检测失败时通过 `MsgBox` 提示用户，允许用户选择继续或取消。

### D3: 安装完成选项 — Inno Setup postinstall

**选择**: 在 `[Run]` 段使用 `postinstall` 标志添加"立即运行"和"查看说明"选项

**理由**: Inno Setup 原生支持 `postinstall` 标志，会在完成页面显示复选框。无需自定义页面。

**备选方案**: 自定义 Pascal Script 页面。更灵活但复杂度高，收益不明显。

### D4: start.bat 端口配置 — 去掉 --port 参数

**选择**: `start.bat` 不再传递 `--port` 参数，让服务器使用 `resolve_port(None, settings_port)` 逻辑

**理由**: 服务器已支持从数据库读取 `listen_port`。去掉硬编码端口后，用户通过 Web UI 修改的端口设置会自动生效。这是最简洁的方案。

**备选方案**: `start.bat` 读取本地 `port.txt` 文件。增加了配置文件管理负担，且与数据库中的 `listen_port` 可能冲突。

### D5: 安装权限 — 改为 per-user 安装

**选择**: `PrivilegesRequired=lowest` + `DefaultDirName={localappdata}\Programs\RepoHarbor`

**理由**: 数据存储在 `%APPDATA%\repoharbor`（用户空间），不需要管理员权限。per-user 安装避免 UAC 弹窗，与 VS Code 用户安装器一致。这也与 `release-packaging` spec 中描述的默认路径一致。

**备选方案**: 保持 `PrivilegesRequired=admin`。缺点是 UAC 弹窗影响体验，且与数据存储位置矛盾。

### D6: 安装模式自动判断 — Inno Setup AppId 检测

**选择**: 通过 `AppId` 和注册表检测是否已安装，自动选择全新/升级模式

**理由**: Inno Setup 的 `AppId` 机制天然支持安装检测。升级时自动复用路径和配置，无需用户选择。

## Risks / Trade-offs

```

Full source: openspec/changes/installer-wizard/design.md

## openspec/changes/installer-wizard/tasks.md

- Source: openspec/changes/installer-wizard/tasks.md
- Lines: 1-40
- SHA256: ecfb164ba97156dbd8f7df9380ef3bf3c58aef75cd767fc2d2a3a95fc7b13a3d

```md
## 1. Windows 安装器增强 — 路径记忆与安装模式

- [ ] 1.1 在 `scripts/installer/repoharbor.iss` 的 `[Setup]` 段添加 `AppId` 常量（如 `AppId={{REPOHARBOR-xxxx-xxxx-xxxx-xxxxxxxxxxxx}`），并将 `UsePreviousAppDir=no` 改为 `UsePreviousAppDir=yes`，验证 Inno Setup 编译通过
- [ ] 1.2 验证升级安装时自动复用上次路径：首次安装到默认路径 → 再次运行安装器 → 确认不弹出路径选择页面
- [ ] 1.3 验证首次安装仍显示路径选择页面，且用户可通过"浏览"按钮修改路径

## 2. Windows 安装器增强 — 端口冲突检测

- [ ] 2.1 在 `scripts/installer/repoharbor.iss` 的 `[Code]` 段添加 `PrepareToInstall` 函数，使用 Pascal Script 的 socket API 检测端口 8080 是否被占用，验证函数编译通过
- [ ] 2.2 验证端口可用时安装正常完成，不显示冲突提示
- [ ] 2.3 验证端口被占用时显示冲突警告，提供"继续安装"和"取消安装"选项
- [ ] 2.4 验证选择"取消安装"时安装终止，不写入文件或注册表

## 3. Windows 安装器增强 — 安装完成选项

- [ ] 3.1 在 `scripts/installer/repoharbor.iss` 的 `[Run]` 段添加 `postinstall` 项："立即运行 RepoHarbor"（默认勾选，启动 `start.bat`），验证完成页面显示复选框
- [ ] 3.2 在 `[Run]` 段添加 `postinstall` 项："查看说明文档"（默认不勾选，打开 `README.txt`），验证完成页面显示复选框
- [ ] 3.3 验证同时勾选两项时安装器同时启动服务和打开 README.txt

## 4. Windows 安装器增强 — 安装权限与路径

- [ ] 4.1 将 `scripts/installer/repoharbor.iss` 的 `PrivilegesRequired` 从 `admin` 改为 `lowest`，`DefaultDirName` 从 `{autopf}\RepoHarbor` 改为 `{localappdata}\Programs\RepoHarbor`，验证与 `release-packaging` spec 一致
- [ ] 4.2 验证 per-user 安装不需要 UAC 弹窗，安装路径为 `%LOCALAPPDATA%\Programs\RepoHarbor`

## 5. 启动脚本端口可配置

- [ ] 5.1 修改 `scripts/installer/start.bat`，去掉 `--port 8080` 参数，改为 `repoharbor-server.exe`（不传端口），验证服务正常启动并使用默认或设置中的端口
- [ ] 5.2 验证通过 Web UI 修改 `listen_port` 后重启服务，`start.bat` 启动的服务使用新端口

## 6. 文档更新

- [ ] 6.1 更新 `scripts/installer/README.txt`，补充安装完成选项说明和端口配置说明，验证文档内容准确
- [ ] 6.2 更新 `README.md` 和 `README.zh-CN.md` 的 Windows 安装说明部分，补充安装模式自动判断和端口冲突检测说明，验证文档内容准确

## 7. 集成验证

- [ ] 7.1 运行 `cargo build -p repoharbor-server` 验证 Rust 代码不受影响（本次变更不涉及 Rust 代码）
- [ ] 7.2 运行 `npm run build` 验证前端不受影响（本次变更不涉及前端代码）
- [ ] 7.3 运行 Inno Setup 编译 `iscc /DVersion="0.2.0" scripts/installer/repoharbor.iss` 验证安装器脚本编译通过
- [ ] 7.4 运行 `cargo test` 验证现有单元测试全部通过（回归测试）

```

## openspec/changes/installer-wizard/specs/installer-path-memory/spec.md

- Source: openspec/changes/installer-wizard/specs/installer-path-memory/spec.md
- Lines: 1-24
- SHA256: 101b1b9b198336b393d9b6515ea897094890142a319dffcf0420db2b4debd919

```md
## Purpose

安装路径记忆功能让升级安装时自动复用上次安装路径，减少用户认知负担，避免误装到不同目录导致数据孤立。

## ADDED Requirements

### Requirement: 安装路径记忆

Windows 安装器 SHALL 在升级安装时自动检测并复用上次安装路径。安装器 SHALL 通过 Inno Setup 的 `UsePreviousAppDir=yes` 和 `AppId` 机制实现路径记忆。首次安装时 SHALL 使用默认路径 `{localappdata}\Programs\RepoHarbor`，升级安装时 SHALL 自动填入上次路径且不弹出路径选择页面。

#### Scenario: 首次安装使用默认路径

- **WHEN** 用户在未安装过 RepoHarbor 的系统上运行安装向导
- **THEN** 安装向导显示默认路径 `%LOCALAPPDATA%\Programs\RepoHarbor` 并提供"浏览"按钮让用户自定义

#### Scenario: 升级安装自动复用路径

- **WHEN** 用户在已安装 RepoHarbor 的系统上运行安装向导
- **THEN** 安装向导自动使用上次安装路径，不弹出路径选择页面

#### Scenario: 升级安装仍允许修改路径

- **WHEN** 用户在已安装 RepoHarbor 的系统上运行安装向导，且希望更改安装路径
- **THEN** 用户可通过"浏览"按钮手动选择新路径，安装器 SHALL 接受新路径并更新记录

```

## openspec/changes/installer-wizard/specs/installer-port-conflict-detection/spec.md

- Source: openspec/changes/installer-wizard/specs/installer-port-conflict-detection/spec.md
- Lines: 1-30
- SHA256: ba4dd45125e68d1c7234d8b0d206144e838bc5ba7a00a2743f3c34c103433e01

```md
## Purpose

安装时检测默认端口是否被占用，避免安装完成后立即运行服务时因端口冲突而失败。

## ADDED Requirements

### Requirement: 端口冲突检测

安装器 SHALL 在安装完成前检测默认端口 8080 是否被占用。端口被占用时安装器 SHALL 提示用户端口冲突，并允许用户选择继续安装或取消。安装器 SHALL NOT 自动更改端口号，端口配置由用户在服务运行后通过设置页面修改。

#### Scenario: 端口可用时正常安装

- **WHEN** 用户运行安装向导，且端口 8080 未被占用
- **THEN** 安装正常完成，不显示端口冲突提示

#### Scenario: 端口被占用时提示冲突

- **WHEN** 用户运行安装向导，且端口 8080 已被其他程序占用
- **THEN** 安装向导显示端口冲突警告，说明端口 8080 被占用
- **AND** 提供"继续安装"和"取消安装"两个选项

#### Scenario: 用户选择继续安装

- **WHEN** 端口冲突提示出现后用户选择"继续安装"
- **THEN** 安装正常完成，用户可在服务运行后通过设置页面修改监听端口

#### Scenario: 用户选择取消安装

- **WHEN** 端口冲突提示出现后用户选择"取消安装"
- **THEN** 安装向导终止，不写入任何文件或注册表

```

## openspec/changes/installer-wizard/specs/installer-postinstall-options/spec.md

- Source: openspec/changes/installer-wizard/specs/installer-postinstall-options/spec.md
- Lines: 1-29
- SHA256: ed9d316ad208aa0200bfd527aa1badebc9c9fcc4746bfb9577206700ead61ef7

```md
## Purpose

安装完成后提供"立即运行"和"查看说明"选项，让用户可以一步启动服务或阅读入门文档。

## ADDED Requirements

### Requirement: 安装完成选项

安装向导完成页面 SHALL 显示"立即运行 RepoHarbor"复选框，默认勾选。安装向导完成页面 SHALL 显示"查看说明文档"复选框，默认不勾选。用户点击"完成"按钮后，安装器 SHALL 根据勾选状态执行对应操作。

#### Scenario: 安装完成页面显示选项

- **WHEN** 安装向导到达完成页面
- **THEN** 页面显示"立即运行 RepoHarbor"复选框（默认勾选）和"查看说明文档"复选框（默认不勾选）

#### Scenario: 用户选择立即运行

- **WHEN** 用户在完成页面勾选"立即运行 RepoHarbor"并点击"完成"
- **THEN** 安装器启动 `start.bat`，服务以后台模式运行

#### Scenario: 用户选择查看说明

- **WHEN** 用户在完成页面勾选"查看说明文档"并点击"完成"
- **THEN** 安装器用系统默认程序打开安装目录下的 `README.txt`

#### Scenario: 用户同时选择两项

- **WHEN** 用户在完成页面同时勾选"立即运行"和"查看说明"并点击"完成"
- **THEN** 安装器同时启动服务和打开 README.txt

```

## openspec/changes/installer-wizard/specs/installer-windows/spec.md

- Source: openspec/changes/installer-wizard/specs/installer-windows/spec.md
- Lines: 1-52
- SHA256: 2877f33821f4005b60abd24077c2a2b83d645f5a6237a5dd085ca931eb5febfc

```md
## Purpose

Windows 安装器增强，整合路径记忆、端口冲突检测、安装完成选项和 per-user 安装，提供完整的安装体验改进。

## ADDED Requirements

### Requirement: 安装模式自动判断

Windows 安装器 SHALL 自动检测是否已安装 RepoHarbor，无需用户手动选择"全新安装"或"升级安装"。检测到已安装时 SHALL 自动进入升级模式，复用上次安装路径和配置。未检测到已安装时 SHALL 进入全新安装模式。

#### Scenario: 全新安装自动判断

- **WHEN** 系统未安装 RepoHarbor，用户运行安装向导
- **THEN** 安装器自动进入全新安装模式，显示默认路径和所有安装选项

#### Scenario: 升级安装自动判断

- **WHEN** 系统已安装 RepoHarbor，用户运行安装向导
- **THEN** 安装器自动进入升级模式，复用上次路径，跳过不必要的交互步骤

#### Scenario: 卸载后重新安装

- **WHEN** 用户之前卸载了 RepoHarbor（但保留了用户数据），重新运行安装向导
- **THEN** 安装器进入全新安装模式，使用默认路径

### Requirement: Per-user 安装

Windows 安装器 SHALL 使用 `PrivilegesRequired=lowest` 实现 per-user 安装，不需要管理员权限。默认安装路径 SHALL 为 `%LOCALAPPDATA%\Programs\RepoHarbor`，与数据存储位置 `%APPDATA%\repoharbor` 一致，均位于用户空间。

#### Scenario: 安装不需要管理员权限

- **WHEN** 用户运行安装向导
- **THEN** 不弹出 UAC 提权对话框，安装直接进行

#### Scenario: 安装路径在用户空间

- **WHEN** 用户使用默认路径安装
- **THEN** 安装路径为 `%LOCALAPPDATA%\Programs\RepoHarbor`，不需要管理员权限写入

### Requirement: Windows 安装器整合增强

Windows 安装器 SHALL 整合路径记忆、端口冲突检测、安装完成选项和 per-user 安装。Inno Setup 脚本 SHALL 使用 `UsePreviousAppDir=yes` 启用路径记忆。Inno Setup 脚本 SHALL 在 `[Code]` 段添加端口检测函数。Inno Setup 脚本 SHALL 在 `[Run]` 段添加 `postinstall` 选项。Inno Setup 脚本 SHALL 使用 `PrivilegesRequired=lowest`。

#### Scenario: 整合后的安装流程

- **WHEN** 用户运行增强后的安装向导
- **THEN** 安装流程依次执行：自动判断安装模式 → 复用或选择路径 → 检测端口冲突 → 执行安装 → 显示完成选项

#### Scenario: 增强不影响卸载流程

- **WHEN** 用户卸载 RepoHarbor
- **THEN** 卸载流程保持不变，仍提供用户数据清理选项

```

## openspec/changes/installer-wizard/specs/start-script/spec.md

- Source: openspec/changes/installer-wizard/specs/start-script/spec.md
- Lines: 1-19
- SHA256: 92de1afaaa1877c183a1fdb582586f18de81eee368fa07499bee349d9ffccb0a

```md
## Purpose

Windows 启动脚本支持可配置端口，不再硬编码 8080，让用户可以通过 Web UI 设置的 `listen_port` 自定义服务监听端口。

## ADDED Requirements

### Requirement: Windows 启动脚本端口可配置

Windows 启动脚本 `start.bat` SHALL NOT 硬编码端口号。启动脚本 SHALL 不传递 `--port` 参数，让服务器使用设置中持久化的 `listen_port`。启动脚本 SHALL 保持隐藏窗口启动方式。

#### Scenario: 默认端口启动

- **WHEN** 用户通过快捷方式或自启动运行 `start.bat`
- **THEN** 服务使用数据库 `settings` 表中的 `listen_port` 值，未设置时使用默认值 8080

#### Scenario: 用户修改端口后启动

- **WHEN** 用户通过 Web UI 修改 `listen_port` 为 9090，然后重启服务
- **THEN** `start.bat` 启动服务后绑定 9090 端口

```
