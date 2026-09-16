; ─────────────────────────────────────────────────────────────────────
; RepoHarbor Inno Setup Installer Script
;
; Usage:
;   iscc /DVersion="0.2.0" scripts\installer\repoharbor.iss
;
; Output: dist/repoharbor-v{Version}-windows-x64-setup.exe
; ─────────────────────────────────────────────────────────────────────

#ifndef Version
  #define Version "0.1.0"
#endif

[Setup]
AppId={{8A7B3C2D-1E4F-4A5B-9C8D-7E6F5A4B3C2D}
AppName=RepoHarbor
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

; Code signing (reserved for future use)
; SignTool=signtool
; SignTool=msi_sign

[Files]
Source: "..\..\target\release\repoharbor-server.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "repoharbor.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "repoharbor-syncing.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "repoharbor-error.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "start.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\RepoHarbor"; Filename: "{app}\start.bat"; IconFilename: "{app}\repoharbor.ico"
Name: "{group}\Uninstall RepoHarbor"; Filename: "{uninstallexe}"
Name: "{userdesktop}\RepoHarbor"; Filename: "{app}\start.bat"; IconFilename: "{app}\repoharbor.ico"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加选项:"
Name: "autostart"; Description: "开机自启动"; GroupDescription: "附加选项:"

[Registry]
; repoharbor:// protocol association
Root: HKCU; Subkey: "Software\Classes\repoharbor"; ValueType: string; ValueName: ""; ValueData: "URL:RepoHarbor Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\repoharbor"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\repoharbor\DefaultIcon"; ValueType: string; ValueData: "{app}\repoharbor.ico,0"
Root: HKCU; Subkey: "Software\Classes\repoharbor\shell\open\command"; ValueType: string; ValueData: "{app}\repoharbor-server.exe ""%1"""

; Autostart (optional, via Tasks)
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "RepoHarbor"; ValueData: "{app}\start.bat"; Tasks: autostart; Flags: uninsdeletevalue

[Run]
; Initialize data directory on install
Filename: "{cmd}"; Parameters: "/c if not exist ""%APPDATA%\repoharbor\cache"" mkdir ""%APPDATA%\repoharbor\cache"""; Flags: runhidden
; Postinstall: run RepoHarbor
Filename: "{app}\start.bat"; Description: "立即运行 RepoHarbor"; Flags: postinstall nowait skipifsilent
; Postinstall: view README
Filename: "{app}\README.txt"; Description: "查看说明文档"; Flags: postinstall shellexec nowait skipifsilent

[Code]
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
    lpVendorInfo: String;
  end;

  TSockAddrIn = record
    sin_family: Word;
    sin_port: Word;
    sin_addr: Cardinal;
    sin_zero: array[0..7] of Char;
  end;

function WSAStartup(wVersionRequired: Word; var WSData: TWSAData): Integer;
  external 'WSAStartup@ws2_32.dll stdcall delayload';

function ws_socket(af: Integer; sock_type: Integer; protocol: Integer): Integer;
  external 'socket@ws2_32.dll stdcall delayload';

function ws_bind(s: Integer; var addr: TSockAddrIn; addrlen: Integer): Integer;
  external 'bind@ws2_32.dll stdcall delayload';

function ws_closesocket(s: Integer): Integer;
  external 'closesocket@ws2_32.dll stdcall delayload';

function WSACleanup(): Integer;
  external 'WSACleanup@ws2_32.dll stdcall delayload';

function ws_htons(hostshort: Word): Word;
  external 'htons@ws2_32.dll stdcall delayload';

function IsPortAvailable(Port: Word): Boolean;
var
  WSAData: TWSAData;
  Sock: Integer;
  Addr: TSockAddrIn;
begin
  Result := False;
  if WSAStartup($0202, WSAData) <> 0 then
    Exit;
  try
    Sock := ws_socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if Sock = INVALID_SOCKET then
      Exit;
    try
      Addr.sin_family := AF_INET;
      Addr.sin_port := ws_htons(Port);
      Addr.sin_addr := INADDR_ANY;
      if ws_bind(Sock, Addr, SizeOf(Addr)) = 0 then
        Result := True;
    finally
      ws_closesocket(Sock);
    end;
  finally
    WSACleanup();
  end;
end;

function InitializeSetup(): Boolean;
var
  UninstallString: String;
  ResultCode: Integer;
begin
  Result := True;
  if RegKeyExists(HKLM, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\RepoHarbor_is1') then
  begin
    if MsgBox('检测到旧的管理员模式安装，是否卸载？', mbConfirmation, MB_YESNO) = IDYES then
    begin
      if not Exec(ExpandConstant('{cmd}'), '/c taskkill /F /IM repoharbor-server.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
      begin
        // 进程可能未运行，继续安装
      end;
      if RegQueryStringValue(HKLM, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\RepoHarbor_is1', 'UninstallString', UninstallString) then
      begin
        UninstallString := RemoveQuotes(UninstallString);
        if not Exec(UninstallString, '/SILENT /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
        begin
          MsgBox('卸载旧版本失败，请手动卸载后再运行安装程序。', mbError, MB_OK);
        end;
      end;
    end
    else
    begin
      MsgBox('将继续安装。旧版本仍保留在系统中，' +
             '建议稍后通过"添加/删除程序"手动卸载。', mbInformation, MB_OK);
    end;
  end;
end;

function PrepareToInstall(var Succeeded: Boolean): String;
var
  ResultCode: Integer;
  OutputTempFile: String;
  OutputText: AnsiString;
begin
  Result := '';
  OutputTempFile := ExpandConstant('{tmp}\tasklist_output.txt');
  if not Exec('cmd', '/c tasklist /fi "imagename eq repoharbor-server.exe" > "' + OutputTempFile + '"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
  begin
    // tasklist 执行失败，继续检查端口
  end;
  if FileExists(OutputTempFile) then
  begin
    if not LoadStringFromFile(OutputTempFile, OutputText) then
    begin
      // 读取文件失败，继续安装流程
    end;
    if Pos('repoharbor-server.exe', OutputText) > 0 then
    begin
      if MsgBox('检测到 repoharbor-server.exe 正在运行，是否终止？', mbConfirmation, MB_YESNO) = IDYES then
      begin
        if not Exec('taskkill', '/f /im repoharbor-server.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
        begin
          // taskkill 失败，继续安装流程
        end;
      end
      else
      begin
        Result := 'repoharbor-server.exe 正在运行，请先关闭后重试。';
        Exit;
      end;
    end;
  end;
  if not IsPortAvailable(8427) then
  begin
    if MsgBox('端口 8427 已被占用。' + #13#10 + #13#10 +
              '点击"是"继续安装（安装后请通过 Web UI 修改端口），' + #13#10 +
              '点击"否"取消安装。',
              mbConfirmation, MB_YESNO) = IDNO then
    begin
      Result := '用户取消安装。';
      Exit;
    end;
  end;
end;

function InitializeUninstall(): Boolean;
begin
  Result := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
  begin
    if MsgBox('是否删除用户数据（数据库和缓存）？', mbConfirmation, MB_YESNO) = IDYES then
    begin
      DelTree(ExpandConstant('{userappdata}\repoharbor'), True, True, True);
    end;
  end;
end;
