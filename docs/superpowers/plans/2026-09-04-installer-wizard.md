# Installer Wizard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 改进 Windows Inno Setup 安装器，实现路径记忆、端口冲突检测、安装完成选项、per-user 安装和旧版迁移检测。

**Architecture:** 修改 Inno Setup 脚本 (`repoharbor.iss`) 的 [Setup]、[Icons]、[Code]、[Run] 段，以及 `start.bat` 和 `README.txt`。所有改动限于安装器脚本和文档，不涉及 Rust 代码或前端代码。

**Tech Stack:** Inno Setup 6 (Pascal Script)、Windows Winsock API (ws2_32.dll)、Batch script

## Global Constraints

- 语言：zh-CN（所有产物和注释使用中文）
- 不修改 Rust 代码 (`crates/`)
- 不修改前端代码 (`frontend/`)
- 不添加新的 Rust 依赖
- `iscc` 未安装，ISS 编译验证需手动执行或安装 Inno Setup 6 后执行
- AppId: `{{8A7B3C2D-1E4F-4A5B-9C8D-7E6F5A4B3C2D}`（双花括号是 Inno Setup 常量转义）
- 端口检测目标：8080（服务器默认端口）

---

### Task 1: ISS [Setup] + [Icons] 段配置变更

**Files:**
- Modify: `scripts/installer/repoharbor.iss:14-30` ([Setup] 段)
- Modify: `scripts/installer/repoharbor.iss:46-49` ([Icons] 段)

**Interfaces:**
- Consumes: 无
- Produces: [Setup] 段配置变更供后续 Task 的 [Code] 段函数依赖（`PrivilegesRequired=lowest` 决定 HKCU 注册表路径）

**Changes:**

[Setup] 段修改：
- 第 19 行：`DefaultDirName={autopf}\RepoHarbor` → `DefaultDirName={localappdata}\Programs\RepoHarbor`
- 第 21 行：`PrivilegesRequired=admin` → `PrivilegesRequired=lowest`
- 第 22 行：`PrivilegesRequiredOverridesAllowed=dialog` → 删除整行
- 第 23 行：`UsePreviousAppDir=no` → `UsePreviousAppDir=yes`
- 在 `AppName=RepoHarbor` 行之后添加：`AppId={{8A7B3C2D-1E4F-4A5B-9C8D-7E6F5A4B3C2D}`
- 在 `UsePreviousAppDir=yes` 之后添加：`UsePreviousPrivileges=no`
- 在 `ArchitecturesInstallIn64BitMode=x64os` 之后添加：`CloseApplications=yes`

[Icons] 段修改：
- 第 49 行：`{commondesktop}` → `{userdesktop}`

- [x] **Step 1: 修改 [Setup] 段**

将 `scripts/installer/repoharbor.iss` 的 [Setup] 段修改为：

```ini
[Setup]
AppName=RepoHarbor
AppId={{8A7B3C2D-1E4F-4A5B-9C8D-7E6F5A4B3C2D}
AppVersion={#Version}
AppPublisher=RepoHarbor
AppPublisherURL=https://github.com/nichuanfang/RepoHarbor
DefaultDirName={localappdata}\Programs\RepoHarbor
DefaultGroupName=RepoHarbor
PrivilegesRequired=lowest
UsePreviousAppDir=yes
UsePreviousPrivileges=no
CloseApplications=yes
OutputDir=..\..\dist
OutputBaseFilename=repoharbor-v{#Version}-windows-x64-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64os
UninstallDisplayIcon={app}\repoharbor.ico
UninstallDisplayName=RepoHarbor
SetupIconFile=repoharbor.ico
```

- [x] **Step 2: 修改 [Icons] 段**

将第 49 行的 `{commondesktop}` 改为 `{userdesktop}`：

```ini
Name: "{userdesktop}\RepoHarbor"; Filename: "{app}\start.bat"; IconFilename: "{app}\repoharbor.ico"; Tasks: desktopicon
```

- [x] **Step 3: 验证修改**

检查修改后的 ISS 文件语法正确：
- `AppId` 使用双花括号 `{{`
- `PrivilegesRequiredOverridesAllowed` 行已删除
- `{commondesktop}` 已改为 `{userdesktop}`
- 无重复行

- [x] **Step 4: 提交**

```bash
git add scripts/installer/repoharbor.iss
git commit -m "feat(installer): [Setup] and [Icons] config changes for per-user installation"
```

---

### Task 2: ISS [Code] 段 — Winsock 端口检测基础设施

**Files:**
- Modify: `scripts/installer/repoharbor.iss:69-84` ([Code] 段，在现有函数之前插入)

**Interfaces:**
- Consumes: 无
- Produces: `IsPortAvailable(Port: Word): Boolean` 函数，供 Task 3 的 `PrepareToInstall` 调用

**Changes:**

在 `[Code]` 行之后、`function InitializeUninstall` 之前插入类型定义、常量、external 函数声明和 `IsPortAvailable` 函数。

- [x] **Step 1: 添加类型定义和常量**

在 `[Code]` 行之后插入：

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
```

- [x] **Step 2: 添加 external 函数声明**

在类型定义之后插入：

```pascal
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
```

- [x] **Step 3: 添加 IsPortAvailable 函数**

在 external 声明之后插入：

```pascal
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

- [x] **Step 4: 验证语法**

检查：
- 所有 external 声明使用 `delayload`（确保 ws2_32.dll 延迟加载）
- `ws_socket`、`ws_bind`、`ws_closesocket` 使用前缀 `ws_` 避免命名冲突
- `try/finally` 嵌套正确
- `SizeOf(Addr)` 返回 16（TSockAddrIn 的大小）

- [x] **Step 5: 提交**

```bash
git add scripts/installer/repoharbor.iss
git commit -m "feat(installer): add Winsock port detection infrastructure in [Code] section"
```

---

### Task 3: ISS [Code] 段 — PrepareToInstall 和 InitializeSetup 函数

**Files:**
- Modify: `scripts/installer/repoharbor.iss` ([Code] 段，在 `IsPortAvailable` 函数之后插入)

**Interfaces:**
- Consumes: `IsPortAvailable` 函数（来自 Task 2）
- Produces: `PrepareToInstall` 函数（进程检测 + 端口检测）、`InitializeSetup` 函数（旧版迁移检测）

**Changes:**

在 `IsPortAvailable` 函数之后、`function InitializeUninstall` 之前插入两个新函数。

- [x] **Step 1: 添加 InitializeSetup 函数**

在 `IsPortAvailable` 之后插入：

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
      Exec(ExpandConstant('{cmd}'), '/c taskkill /F /IM repoharbor-server.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);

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

- [x] **Step 2: 添加 PrepareToInstall 函数**

在 `InitializeSetup` 之后插入：

```pascal
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Result := '';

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

- [x] **Step 3: 验证函数顺序**

检查 [Code] 段的函数顺序：
1. 常量和类型定义
2. external 函数声明
3. `IsPortAvailable` 函数
4. `InitializeSetup` 函数（新增）
5. `PrepareToInstall` 函数（新增）
6. `InitializeUninstall` 函数（原有）
7. `CurUninstallStepChanged` 过程（原有）

- [x] **Step 4: 提交**

```bash
git add scripts/installer/repoharbor.iss
git commit -m "feat(installer): add PrepareToInstall and InitializeSetup for process/port/migration detection"
```

---

### Task 4: ISS [Run] 段 — postinstall 选项

**Files:**
- Modify: `scripts/installer/repoharbor.iss:65-67` ([Run] 段)

**Interfaces:**
- Consumes: 无
- Produces: 安装完成页面的 postinstall 复选框

**Changes:**

在 [Run] 段现有的数据目录初始化行之后，添加两个 postinstall 项。

- [x] **Step 1: 添加 postinstall 项**

在 `[Run]` 段的 `Filename: "{cmd}"; Parameters: ...` 行之后添加：

```ini
; Post-install options
Filename: "{app}\start.bat"; Description: "立即运行 RepoHarbor"; Flags: postinstall nowait skipifsilent
Filename: "{app}\README.txt"; Description: "查看说明文档"; Flags: postinstall nowait skipifsilent shellexec
```

- [x] **Step 2: 验证**

检查：
- `postinstall` 标志已添加
- `shellexec` 标志用于 README.txt（非可执行文件）
- `nowait` 标志确保不等待
- `skipifsilent` 标志确保静默安装时不执行

- [x] **Step 3: 提交**

```bash
git add scripts/installer/repoharbor.iss
git commit -m "feat(installer): add postinstall options for run and view readme"
```

---

### Task 5: start.bat 修改

**Files:**
- Modify: `scripts/installer/start.bat:3`

**Interfaces:**
- Consumes: 无
- Produces: 不传 `--port` 参数的 start.bat

**Changes:**

去掉 `--port 8080` 参数。

- [x] **Step 1: 修改 start.bat**

将第 3 行：
```bat
start "" powershell -WindowStyle Hidden -Command ".\repoharbor-server.exe --port 8080"
```
改为：
```bat
start "" powershell -WindowStyle Hidden -Command ".\repoharbor-server.exe"
```

- [x] **Step 2: 验证**

检查：
- `--port 8080` 已移除
- PowerShell 隐藏窗口命令结构完整
- `cd /d "%~dp0"` 仍在第 2 行

- [x] **Step 3: 提交**

```bash
git add scripts/installer/start.bat
git commit -m "feat(installer): remove hardcoded port from start.bat"
```

---

### Task 6: README.txt 修改

**Files:**
- Modify: `scripts/installer/README.txt:10`

**Interfaces:**
- Consumes: 无
- Produces: 更新后的 README.txt

**Changes:**

更新 `--port 8080` 引用，补充安装完成选项和端口配置说明。

- [ ] **Step 1: 修改 README.txt**

将第 10 行：
```
   (Or run: repoharbor-server.exe --port 8080)
```
改为：
```
   (Or run: repoharbor-server.exe)
```

在第 12 行（`3. Click "Add Root"...` 之前）之后添加端口配置说明：
```
PORT CONFIGURATION
------------------
The default port is 8080. To change the port:
1. Open RepoHarbor in your browser.
2. Go to Settings and modify the Listen Port.
3. Restart RepoHarbor for the change to take effect.
```

- [ ] **Step 2: 验证**

检查：
- `--port 8080` 引用已移除
- 端口配置说明已添加
- 文档格式一致

- [ ] **Step 3: 提交**

```bash
git add scripts/installer/README.txt
git commit -m "docs(installer): update README.txt with port configuration guide"
```

---

### Task 7: 集成验证

**Files:**
- Verify: `scripts/installer/repoharbor.iss`（完整文件）
- Verify: `scripts/installer/start.bat`
- Verify: `scripts/installer/README.txt`

**Interfaces:**
- Consumes: 所有前序 Task 的产物
- Produces: 验证结果

- [ ] **Step 1: 验证 Rust 代码不受影响**

```bash
cargo build -p repoharbor-server
```
Expected: 编译成功，无错误

- [ ] **Step 2: 验证前端不受影响**

```bash
npm run build
```
Expected: 构建成功，无错误

- [ ] **Step 3: 验证现有单元测试通过**

```bash
cargo test
```
Expected: 所有测试通过

- [ ] **Step 4: ISS 编译验证（手动）**

`iscc` 未安装，需手动验证：
1. 安装 Inno Setup 6（如尚未安装）
2. 运行：`iscc /DVersion="0.2.0" scripts/installer/repoharbor.iss`
3. 预期：编译成功，产出 `dist/repoharbor-v0.2.0-windows-x64-setup.exe`

如果无法安装 `iscc`，进行语法审查：
- [Setup] 段所有配置项拼写正确
- [Code] 段 Pascal Script 语法正确（类型定义、external 声明、函数结构）
- [Run] 段 postinstall 标志正确
- [Icons] 段使用 `{userdesktop}` 而非 `{commondesktop}`

- [ ] **Step 5: 记录构建证据**

```bash
comet state record-check installer-wizard build --command "cargo build -p repoharbor-server && cargo test" --exit-code 0
```

- [ ] **Step 6: 提交验证结果**

```bash
git add -A
git commit -m "chore(installer): integration verification passed"
```

---

## Self-Review

### Spec Coverage

| Spec Requirement | Task |
|-----------------|------|
| 安装路径记忆 (installer-path-memory) | Task 1 (UsePreviousAppDir=yes + AppId) |
| 端口冲突检测 (installer-port-conflict-detection) | Task 2+3 (IsPortAvailable + PrepareToInstall) |
| 安装完成选项 (installer-postinstall-options) | Task 4 (postinstall) |
| Per-user 安装 (installer-windows) | Task 1 (PrivilegesRequired=lowest + {localappdata}) |
| 安装模式自动判断 (installer-windows) | Task 1 (AppId) |
| start.bat 端口可配置 (start-script) | Task 5 (去掉 --port) |
| 旧版迁移检测 (D7) | Task 3 (InitializeSetup) |
| 桌面快捷方式修复 (D8) | Task 1 ({userdesktop}) |
| 移除 PrivilegesRequiredOverridesAllowed (D9) | Task 1 |
| UsePreviousPrivileges=no (D10) | Task 1 |
| 运行中进程处理 (D11) | Task 3 (PrepareToInstall) |
| 不需要系统重启 (D12) | Task 3 (/NORESTART) |
| 文档更新 | Task 6 (README.txt) |
| 集成验证 | Task 7 |

### Placeholder Scan

无 TBD、TODO 或占位符。所有步骤包含具体代码。

### Type Consistency

- `IsPortAvailable(Port: Word): Boolean` — Task 2 定义，Task 3 调用 ✓
- `InitializeSetup(): Boolean` — Task 3 定义 ✓
- `PrepareToInstall(var NeedsRestart: Boolean): String` — Task 3 定义 ✓
- `TWSAData`、`TSockAddrIn` — Task 2 定义，Task 2+3 使用 ✓
- `ws_socket`、`ws_bind`、`ws_closesocket`、`WSAStartup`、`WSACleanup`、`ws_htons` — Task 2 声明，Task 2 使用 ✓
