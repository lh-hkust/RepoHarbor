---
comet_change: installer-wizard
role: technical-design
canonical_spec: openspec
status: draft
---

# Design Doc: Installer Wizard

## 1. 概述

本设计文档对 `installer-wizard` change 进行深度技术细化。OpenSpec delta spec 是能力规格的事实源，本文档聚焦实现方案、技术风险、测试策略和边界条件。

### 1.1 背景

当前 Windows 安装向导基于 Inno Setup（`scripts/installer/repoharbor.iss`），存在以下限制：

- `UsePreviousAppDir=no` — 显式禁用路径记忆
- 无 `AppId` — 无法检测之前的安装，无法实现升级复用
- `PrivilegesRequired=admin` — 需要管理员权限，但数据存储在用户空间 `%APPDATA%`
- `PrivilegesRequiredOverridesAllowed=dialog` — 允许用户选择权限级别，但与 per-user 目标矛盾
- `{commondesktop}` 桌面快捷方式 — 需要管理员权限
- `start.bat` 硬编码 `--port 8080`，无法利用服务器已有的 `listen_port` 设置
- 安装完成页面无"立即运行"或"查看说明"选项
- 无安装模式自动检测，每次安装都走完整流程
- 无旧版迁移检测（从 admin 安装迁移到 per-user 安装）

服务器端口解析逻辑（`main.rs: resolve_port`）已支持 CLI > settings > 默认值的三级优先级，`listen_port` 可通过 Web UI 修改并持久化到数据库。

### 1.2 目标

通过 Inno Setup 内置机制和 Pascal Script 实现：
- 路径记忆与安装模式自动检测
- 端口冲突检测（Winsock API）
- 安装完成选项（postinstall）
- Per-user 安装（与数据存储位置一致）
- 旧版迁移检测与提示
- 简化 `start.bat`，复用服务器端口配置体系

### 1.3 非目标

- 不修改服务器的端口解析逻辑或 `resolve_port` 函数
- 不修改 Web UI 的端口配置功能
- 不添加新的 Rust 依赖
- 不改变制品命名规范或构建脚本的参数化结构
- 不实现安装过程中的端口自动分配
- 不涉及 Linux 安装改进（已拆分到 `linux-installer-enhancement` change）

## 2. 设计决策

### D1: 路径记忆 — Inno Setup 内置机制

**选择**: `UsePreviousAppDir=yes` + `AppId` 常量

**实现**:
```ini
AppId={{8A7B3C2D-1E4F-4A5B-9C8D-7E6F5A4B3C2D}
UsePreviousAppDir=yes
```

**理由**: Inno Setup 原生支持路径记忆。`AppId` 用于标识同一应用的安装实例，升级时自动匹配上次路径。`UsePreviousAppDir` 默认为 `yes`，但当前 ISS 显式设为 `no`，需改回。

**备选方案**: 通过注册表存储路径并在 `[Code]` 段读取。更复杂且无额外收益。

**注意**: `AppId` 值中的双花括号 `{{` 是 Inno Setup 常量转义语法，实际存储值为 `{8A7B3C2D-1E4F-4A5B-9C8D-7E6F5A4B3C2D}`。

**路径选择页面行为**: `UsePreviousAppDir=yes` 时，如果检测到之前的安装，会将之前的路径作为默认值预填充到路径选择页面。由于 `DisableDirPage` 默认为 `no`，路径选择页面仍然会显示，用户可以看到上次的路径并修改为其他路径。首次安装时，使用 `DefaultDirName` 作为默认值。

### D2: 端口冲突检测 — Winsock via LoadDLL

**选择**: 在 `PrepareToInstall` 事件函数中使用 Pascal Script 的 `external` 函数声明调用 `ws2_32.dll`

**实现**:

```pascal
const
  AF_INET = 2;
  SOCK_STREAM = 1;
  IPPROTO_TCP = 6;
  INVALID_SOCKET = -1;
  INADDR_ANY = 0;

type
  TWSAData = record
    wVersion: Word;
    wHighVersion: Word;
    szDescription: array[0..256] of Char;
    szSystemStatus: array[0..128] of Char;
    iMaxSockets: Word;
    iMaxUdpDg: Word;
    lpVendorInfo: PChar;
  end;

  TSockAddrIn = record
    sin_family: Word;
    sin_port: Word;
    sin_addr: Cardinal;
    sin_zero: array[0..7] of Char;
  end;

function WSAStartup(wVersionRequired: Word; var lpWSAData: TWSAData): Integer;
  external 'WSAStartup@ws2_32.dll stdcall delayload';
function ws_socket(af: Integer; type_: Integer; protocol: Integer): Integer;
  external 'socket@ws2_32.dll stdcall delayload';
function ws_bind(s: Integer; var name: TSockAddrIn; namelen: Integer): Integer;
  external 'bind@ws2_32.dll stdcall delayload';
function ws_closesocket(s: Integer): Integer;
  external 'closesocket@ws2_32.dll stdcall delayload';
function WSACleanup: Integer;
  external 'WSACleanup@ws2_32.dll stdcall delayload';
function ws_htons(hostshort: Word): Word;
  external 'htons@ws2_32.dll stdcall delayload';

function IsPortAvailable(Port: Word): Boolean;
var
  WSAData: TWSAData;
  Sock: Integer;
  Addr: TSockAddrIn;
  BindResult: Integer;
begin
  Result := False;

  if WSAStartup($0202, WSAData) <> 0 then
  begin
    Result := True;
    Exit;
  end;

  try
    Sock := ws_socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if Sock = INVALID_SOCKET then
    begin
      Result := True;
      Exit;
    end;

    try
      Addr.sin_family := AF_INET;
      Addr.sin_port := ws_htons(Port);
      Addr.sin_addr := INADDR_ANY;
      Addr.sin_zero := #0#0#0#0#0#0#0#0;

      BindResult := ws_bind(Sock, Addr, SizeOf(Addr));
      Result := (BindResult = 0);
    finally
      ws_closesocket(Sock);
    end;
  finally
    WSACleanup;
  end;
end;
```

**检测逻辑**: 尝试创建 TCP socket 并 bind 到 `0.0.0.0:8080`。如果 bind 成功（返回 0），端口可用；如果 bind 失败（返回 `SOCKET_ERROR`），端口被占用。

**用户体验**: 端口被占用时通过 `MsgBox` 提示，允许用户选择继续安装或取消。

**备选方案**:
- PowerShell via `Exec` — 简单但慢（~500ms PS 启动），且 `Test-NetConnection` 在 Win7 不可用
- `netstat` via `Exec` — 输出格式可能随 Windows 版本变化

**理由**: Winsock 方案自包含、快速（~10ms）、无外部依赖。`ws2_32.dll` 在所有 Windows 版本上可用。复杂度可控，仅需 6 个 API 调用。

### D3: 安装完成选项 — Inno Setup postinstall

**选择**: 在 `[Run]` 段使用 `postinstall` 标志

**实现**:
```ini
[Run]
Filename: "{app}\start.bat"; Description: "立即运行 RepoHarbor"; Flags: postinstall nowait skipifsilent
Filename: "{app}\README.txt"; Description: "查看说明文档"; Flags: postinstall nowait skipifsilent shellexec
```

**理由**: Inno Setup 原生支持 `postinstall` 标志，会在完成页面显示复选框。"立即运行"默认勾选，"查看说明"默认不勾选（Inno Setup 默认行为）。

**备选方案**: 自定义 Pascal Script 页面。更灵活但复杂度高，收益不明显。

### D4: start.bat 端口配置 — 去掉 --port 参数

**选择**: `start.bat` 不再传递 `--port` 参数

**当前**:
```bat
start "" powershell -WindowStyle Hidden -Command ".\repoharbor-server.exe --port 8080"
```

**修改后**:
```bat
start "" powershell -WindowStyle Hidden -Command ".\repoharbor-server.exe"
```

**理由**: 服务器已支持 `resolve_port(cli_port, settings_port)` 三级优先级。去掉硬编码端口后，用户通过 Web UI 修改的 `listen_port` 设置会自动生效。

**兼容性**: 已安装旧版本的用户升级后，`resolve_port(None, None)` 返回默认值 8080，行为与之前一致。

### D5: 安装权限 — Per-user 安装

**选择**: `PrivilegesRequired=lowest` + `DefaultDirName={localappdata}\Programs\RepoHarbor`

**实现**:
```ini
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\RepoHarbor
```

**理由**: 数据存储在 `%APPDATA%\repoharbor`（用户空间），不需要管理员权限。per-user 安装避免 UAC 弹窗，与 VS Code 用户安装器一致。这也与 `release-packaging` spec 中描述的默认路径一致。

**备选方案**: 保持 `PrivilegesRequired=admin`。缺点是 UAC 弹窗影响体验，且与数据存储位置矛盾。

### D6: 安装模式自动判断 — AppId 检测

**选择**: 通过 `AppId` 和注册表检测是否已安装，自动选择全新/升级模式

**理由**: Inno Setup 的 `AppId` 机制天然支持安装检测。升级时自动复用路径和配置，无需用户选择。`UsePreviousAppDir=yes` 确保升级时使用上次路径。

**限制**: 跨安装模式（admin→per-user）检测无效，见 D7。

### D7: 旧版迁移 — InitializeSetup 检测 + 提示卸载

**选择**: 在 `InitializeSetup` 函数中检测 HKLM 中的旧 admin 安装，提示用户卸载

**实现**:

```pascal
function InitializeSetup(): Boolean;
var
  OldRegPath: String;
  UninstallString: String;
  ResultCode: Integer;
begin
  Result := True;

  OldRegPath := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\RepoHarbor_is1';

  if RegKeyExists(HKLM, OldRegPath) then
  begin
    if MsgBox('检测到旧版本（管理员模式）安装。' + #13#10 +
              '建议先卸载旧版本以避免冲突。' + #13#10 + #13#10 +
              '是否立即卸载旧版本？',
              mbConfirmation, MB_YESNO) = IDYES then
    begin
      if RegQueryStringValue(HKLM, OldRegPath, 'UninstallString', UninstallString) then
      begin
        UninstallString := RemoveQuotes(UninstallString) + ' /SILENT /NORESTART';
        Exec(UninstallString, '', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
      end;
    end
    else
    begin
      MsgBox('将继续安装。旧版本仍保留在系统中，' +
             '建议稍后通过"添加/删除程序"手动卸载。', mbInformation, MB_OK);
    end;
  end;
end;
```

**背景分析**:

Inno Setup 的"同一应用"判定需要同时满足三个条件：相同的 AppId、相同的安装模式（administrative/non-administrative）、相同的 32/64 位模式。当 `PrivilegesRequired` 从 `admin` 改为 `lowest` 时，即使 AppId 相同，由于安装模式不同，两次安装不被视为"同一应用"。

旧安装的卸载信息存储在 `HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\RepoHarbor_is1`（因为旧版没有 AppId，使用 AppName 作为 key）。新安装的卸载信息存储在 `HKCU` 中。由于在不同注册表 Hive，新版安装器无法通过 AppId 机制检测到旧安装，需要手动检查 HKLM。

**用户数据安全**: RepoHarbor 数据存储在 `%APPDATA%\repoharbor\`，与安装目录分离。Inno Setup 卸载器仅删除安装日志中记录的文件，不会删除 `%APPDATA%` 中的用户数据。当前 ISS 的 `[Code]` 段 `CurUninstallStepChanged` 在卸载时询问是否删除用户数据，这是独立于文件卸载的可选步骤。

**备选方案**:
- 不检测旧安装，仅文档说明 — 用户体验差，可能导致两个安装并存
- 自动卸载不提示 — 有风险，卸载可能失败或用户不知情

### D8: 桌面快捷方式 — {commondesktop} → {userdesktop}

**选择**: 将桌面快捷方式从 `{commondesktop}` 改为 `{userdesktop}`

**当前**:
```ini
Name: "{commondesktop}\RepoHarbor"; Filename: "{app}\start.bat"; IconFilename: "{app}\repoharbor.ico"; Tasks: desktopicon
```

**修改后**:
```ini
Name: "{userdesktop}\RepoHarbor"; Filename: "{app}\start.bat"; IconFilename: "{app}\repoharbor.ico"; Tasks: desktopicon
```

**理由**: `{commondesktop}` 指向公共桌面目录（`C:\Users\Public\Desktop`），需要管理员权限写入。`PrivilegesRequired=lowest` 下无法写入，必须改为 `{userdesktop}`（当前用户桌面）。

**这是 OpenSpec design.md 未覆盖的设计缺口，在上下文探索阶段发现。**

### D9: 移除 PrivilegesRequiredOverridesAllowed

**选择**: 移除 `PrivilegesRequiredOverridesAllowed=dialog`

**理由**: 此设置允许用户在安装时选择 admin 或非 admin 模式。`PrivilegesRequired=lowest` 下此设置无意义，因为安装器始终以非管理员模式运行。

### D10: UsePreviousPrivileges=no

**选择**: 显式设置 `UsePreviousPrivileges=no`

**理由**: `UsePreviousPrivileges` 默认为 `yes`，会尝试在注册表中查找"同一应用"的安装模式并复用。由于跨模式检测无效（旧安装在 HKLM，新安装在 HKCU），显式设为 `no` 表明我们固定使用 `lowest` 模式。

### D11: 运行中进程处理 — 检测 + 提示关闭

**选择**: 在 `[Setup]` 段添加 `CloseApplications=yes`，并在 `PrepareToInstall` 中检测 `repoharbor-server.exe` 是否正在运行，提示用户关闭或自动终止

**实现**:

`[Setup]` 段:
```ini
CloseApplications=yes
```

`[Code]` 段 `PrepareToInstall` 函数中增加进程检测:
```pascal
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Result := '';

  // 检测 repoharbor-server.exe 是否正在运行
  Exec(ExpandConstant('{cmd}'), '/c tasklist /FI "IMAGENAME eq repoharbor-server.exe" | find /I "repoharbor-server.exe"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  if ResultCode = 0 then
  begin
    if MsgBox('RepoHarbor 正在运行。安装前需要关闭它。' + #13#10 + #13#10 +
              '是否立即关闭？', mbConfirmation, MB_YESNO) = IDYES then
    begin
      Exec(ExpandConstant('{cmd}'), '/c taskkill /F /IM repoharbor-server.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    end
    else
    begin
      Result := '请先关闭 RepoHarbor 再继续安装。';
      Exit;
    end;
  end;

  // 端口检测
  if not IsPortAvailable(8080) then
  begin
    if MsgBox('端口 8080 已被占用。' + #13#10 + #13#10 +
              '点击"是"继续安装（安装后请通过 Web UI 修改端口），' + #13#10 +
              '点击"否"取消安装。',
              mbConfirmation, MB_YESNO) = IDNO then
    begin
      Result := '用户取消安装。';
    end;
  end;
end;
```

**理由**: 安装时如果 `repoharbor-server.exe` 正在运行，文件会被锁定，安装器无法覆盖。`CloseApplications=yes` 通过 Windows Restart Manager 尝试关闭应用，但对控制台/服务器应用可能无效，因此还需要在 `PrepareToInstall` 中用 `tasklist` + `taskkill` 显式检测和终止。

**旧版卸载前的进程处理**: 在 `InitializeSetup` 中卸载旧版前也先终止进程:
```pascal
// 在卸载旧版前先终止运行中的进程
Exec(ExpandConstant('{cmd}'), '/c taskkill /F /IM repoharbor-server.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
```

**备选方案**: 仅使用 `CloseApplications=yes`。缺点是 Restart Manager 对非 GUI 应用可能无效。

### D12: 不需要系统重启

**选择**: 静默卸载旧版使用 `/SILENT /NORESTART` 标志，安装新版后不需要重启系统

**理由**:
- RepoHarbor 不涉及系统级服务或驱动
- 注册表变更在 HKCU（用户级），不需要刷新系统服务
- 旧版卸载器删除文件，新版安装器写入新文件，无文件锁定问题（已通过 D11 终止进程）
- `/NORESTART` 标志防止卸载器请求重启

**实现**: 在 `InitializeSetup` 中执行旧版卸载时:
```pascal
UninstallString := RemoveQuotes(UninstallString) + ' /SILENT /NORESTART';
```

## 3. 完整 ISS 修改清单

### 3.1 [Setup] 段修改

| 配置项 | 当前值 | 修改后 |
|--------|--------|--------|
| `AppId` | （无） | `{{8A7B3C2D-1E4F-4A5B-9C8D-7E6F5A4B3C2D}` |
| `UsePreviousAppDir` | `no` | `yes` |
| `PrivilegesRequired` | `admin` | `lowest` |
| `PrivilegesRequiredOverridesAllowed` | `dialog` | （移除） |
| `DefaultDirName` | `{autopf}\RepoHarbor` | `{localappdata}\Programs\RepoHarbor` |
| `UsePreviousPrivileges` | （默认 yes） | `no` |
| `CloseApplications` | （无） | `yes` |

### 3.2 [Icons] 段修改

| 快捷方式 | 当前 | 修改后 |
|----------|------|--------|
| 桌面快捷方式 | `{commondesktop}\RepoHarbor` | `{userdesktop}\RepoHarbor` |

### 3.3 [Run] 段修改

新增 postinstall 项：
```ini
Filename: "{app}\start.bat"; Description: "立即运行 RepoHarbor"; Flags: postinstall nowait skipifsilent
Filename: "{app}\README.txt"; Description: "查看说明文档"; Flags: postinstall nowait skipifsilent shellexec
```

### 3.4 [Code] 段修改

新增：
- Winsock external 函数声明和类型定义
- `IsPortAvailable` 函数
- `PrepareToInstall` 函数（进程检测 + 端口检测）
- `InitializeSetup` 函数（旧版迁移检测 + 进程终止 + 静默卸载）

保留：
- `InitializeUninstall` 函数
- `CurUninstallStepChanged` 过程

### 3.5 start.bat 修改

去掉 `--port 8080`：
```bat
@echo off
cd /d "%~dp0"
start "" powershell -WindowStyle Hidden -Command ".\repoharbor-server.exe"
```

### 3.6 README.txt 修改

第 10 行从：
```
   (Or run: repoharbor-server.exe --port 8080)
```
改为：
```
   (Or run: repoharbor-server.exe)
```

## 4. 测试策略

### 4.1 编译验证

- `iscc /DVersion="0.2.0" scripts/installer/repoharbor.iss` — 验证 ISS 脚本编译通过
- `cargo build -p repoharbor-server` — 验证 Rust 代码不受影响
- `npm run build` — 验证前端不受影响
- `cargo test` — 验证现有单元测试全部通过

### 4.2 功能验证

| 场景 | 验证步骤 |
|------|----------|
| 首次安装 | 运行安装器，确认显示路径选择页面，默认路径为 `%LOCALAPPDATA%\Programs\RepoHarbor` |
| 路径记忆 | 首次安装到自定义路径 → 再次运行安装器 → 确认不弹出路径选择页面 |
| 端口可用 | 端口 8080 空闲时安装，确认不显示冲突提示 |
| 端口被占用 | 先启动一个监听 8080 的进程 → 运行安装器 → 确认显示冲突警告 |
| 继续安装 | 端口被占用时选择"是"继续安装 |
| 取消安装 | 端口被占用时选择"否"取消安装 |
| 软件运行中安装 | 先启动 repoharbor-server.exe → 运行安装器 → 确认提示关闭 → 选择"是"关闭 → 安装继续 |
| 软件运行中拒绝关闭 | 先启动 repoharbor-server.exe → 运行安装器 → 确认提示关闭 → 选择"否" → 确认安装终止 |
| 路径记忆显示路径 | 首次安装到自定义路径 → 再次运行安装器 → 确认路径选择页面显示上次路径且可修改 |
| Per-user 安装 | 确认安装不需要 UAC 弹窗 |
| 安装完成选项 | 确认完成页面显示"立即运行"和"查看说明"复选框 |
| 立即运行 | 勾选"立即运行"完成安装，确认服务启动 |
| 查看说明 | 勾选"查看说明"完成安装，确认 README.txt 打开 |
| start.bat | 运行 `start.bat`，确认服务使用数据库中的 `listen_port` 或默认 8080 |
| 旧版迁移 | 先安装旧版（admin）→ 运行新版安装器 → 确认提示卸载旧版 |

### 4.3 回归验证

- 卸载功能正常工作
- 卸载时询问是否删除用户数据
- `repoharbor://` 协议关联正常
- 自启动注册正常
- 桌面快捷方式创建正常

## 5. 风险与缓解

| 风险 | 严重度 | 概率 | 缓解措施 |
|------|--------|------|----------|
| 端口检测误报（防火墙阻止 socket） | 低 | 低 | WSAStartup/socket 失败时假定端口可用，不阻止安装 |
| 旧版卸载需要管理员权限 | 中 | 中 | per-user 安装器无法卸载 admin 安装，提示用户手动卸载 |
| 旧桌面快捷方式残留 | 低 | 高 | 旧版卸载器会清理；如未卸载，文档说明手动清理 |
| start.bat 去掉端口后的兼容性 | 低 | 低 | `resolve_port(None, None)` 返回默认值 8080 |
| Inno Setup 版本兼容性 | 极低 | 极低 | 项目已使用 Inno Setup 6，`postinstall`/`UsePreviousAppDir` 需 5.5+ |
| Pascal Script 64 位 socket 句柄截断 | 低 | 极低 | 实际 socket 句柄为小正整数，`Integer` 类型足够 |
| 安装时软件正在运行 | 中 | 中 | `CloseApplications=yes` + `PrepareToInstall` 检测进程并提示关闭 |
| taskkill 权限不足 | 低 | 低 | per-user 安装器可终止同用户进程；跨用户进程需手动关闭 |

## 6. 参考

- [Inno Setup AppId](https://jrsoftware.org/ishelp/topic_setup_appid.htm)
- [Inno Setup PrivilegesRequired](https://jrsoftware.org/ishelp/topic_privilegesrequired.htm)
- [Inno Setup Same Application](https://jrsoftware.org/ishelp/topic_sameappnotes.htm)
- [Inno Setup Side-by-side](https://jrsoftware.org/ishelp/topic_sidebyside.htm)
- [Inno Setup UsePreviousAppDir](https://jrsoftware.org/ishelp/topic_setup_usepreviousappdir.htm)
- [Winsock API (ws2_32.dll)](https://learn.microsoft.com/en-us/windows/win32/winsock/)
- OpenSpec specs: `release-packaging/spec.md`, `runtime-settings/spec.md`
