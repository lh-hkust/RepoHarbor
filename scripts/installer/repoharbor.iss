; ─────────────────────────────────────────────────────────────────────
; RepoHarbor Inno Setup Installer Script
;
; Usage:
;   iscc /DVersion="0.7.1" scripts\installer\repoharbor.iss
;
; Output: dist/repoharbor-v{Version}-windows-x64-setup.exe
; ─────────────────────────────────────────────────────────────────────

#ifndef Version
  #define Version "0.11.1"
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

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "chinesesimplified"; MessagesFile: "ChineseSimplified.isl"

[CustomMessages]
english.ViewChangelog=View Changelog
english.ViewReadme=View README
english.ChangelogTitle=Changelog
english.ChangelogSubtitle=See what changed in this version
english.DesktopShortcut=Create a desktop shortcut
english.AutostartOnBoot=Start automatically on boot
english.AdditionalOptions=Additional options:
english.OldAdminInstall=An old administrator-mode installation was detected. Uninstall it?
english.UninstallOldFailed=Failed to uninstall the old version. Please uninstall manually and run the installer again.
english.OldVersionRemains=Installation will continue. The old version remains in the system. It is recommended to uninstall it later via "Add/Remove Programs".
english.ServerRunning=repoharbor-server.exe is running. Terminate it?
english.ServerRunningCancel=repoharbor-server.exe is running. Please close it and try again.
english.PortInUse=Port 8427 is already in use.%n%nThe server will automatically find an available port on startup.%nClick "Yes" to continue installation, or%nclick "No" to cancel installation.
english.InstallCancelled=Installation cancelled by user.
english.DeleteUserData=Delete user data (database and cache)?
english.WizardTitle=RepoHarbor Setup
chinesesimplified.ViewChangelog=查看更新日志
chinesesimplified.ViewReadme=查看 README
chinesesimplified.ChangelogTitle=更新日志
chinesesimplified.ChangelogSubtitle=查看此版本的变更内容
chinesesimplified.DesktopShortcut=创建桌面快捷方式
chinesesimplified.AutostartOnBoot=开机自动启动
chinesesimplified.AdditionalOptions=附加选项：
chinesesimplified.OldAdminInstall=检测到旧的管理员模式安装。是否卸载？
chinesesimplified.UninstallOldFailed=卸载旧版本失败。请手动卸载后重新运行安装程序。
chinesesimplified.OldVersionRemains=安装将继续。旧版本仍保留在系统中。建议稍后通过"添加/删除程序"卸载。
chinesesimplified.ServerRunning=repoharbor-server.exe 正在运行。是否终止？
chinesesimplified.ServerRunningCancel=repoharbor-server.exe 正在运行。请关闭后重试。
chinesesimplified.PortInUse=端口 8427 已被占用。%n%n服务器启动时会自动查找可用端口。%n点击"是"继续安装，或%n点击"否"取消安装。
chinesesimplified.InstallCancelled=安装已被用户取消。
chinesesimplified.DeleteUserData=删除用户数据（数据库和缓存）？
chinesesimplified.WizardTitle=RepoHarbor 安装程序

[Files]
Source: "..\..\target\release\repoharbor-server.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "repoharbor.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "repoharbor-syncing.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "repoharbor-error.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "repoharbor-paused.ico"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "start.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\CHANGELOG.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\docs\roadmap\changelog.zh-CN.md"; DestDir: "{app}"; DestName: "CHANGELOG.zh-CN.md"; Flags: ignoreversion

[Icons]
Name: "{group}\RepoHarbor"; Filename: "{app}\repoharbor-server.exe"; IconFilename: "{app}\repoharbor.ico"
Name: "{group}\Uninstall RepoHarbor"; Filename: "{uninstallexe}"
Name: "{userdesktop}\RepoHarbor"; Filename: "{app}\repoharbor-server.exe"; IconFilename: "{app}\repoharbor.ico"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "{cm:DesktopShortcut}"; GroupDescription: "{cm:AdditionalOptions}"
Name: "autostart"; Description: "{cm:AutostartOnBoot}"; GroupDescription: "{cm:AdditionalOptions}"

[Registry]
; repoharbor:// protocol association
Root: HKCU; Subkey: "Software\Classes\repoharbor"; ValueType: string; ValueName: ""; ValueData: "URL:RepoHarbor Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\repoharbor"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\repoharbor\DefaultIcon"; ValueType: string; ValueData: "{app}\repoharbor.ico,0"
Root: HKCU; Subkey: "Software\Classes\repoharbor\shell\open\command"; ValueType: string; ValueData: "{app}\repoharbor-server.exe ""%1"""

; Autostart (optional, via Tasks)
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "RepoHarbor"; ValueData: """{app}\repoharbor-server.exe"""; Tasks: autostart; Flags: uninsdeletevalue

; AUMID registration for toast notifications
Root: HKCU; Subkey: "Software\Classes\AppUserModelId\com.repoharbor.RepoHarbor"; ValueType: string; ValueName: "DisplayName"; ValueData: "RepoHarbor"; Flags: uninsdeletekey

[Run]
; Initialize data directory on install
Filename: "{cmd}"; Parameters: "/c if not exist ""%APPDATA%\repoharbor\cache"" mkdir ""%APPDATA%\repoharbor\cache"""; Flags: runhidden
; Postinstall: run RepoHarbor
Filename: "{app}\repoharbor-server.exe"; Description: "Launch RepoHarbor now"; Flags: postinstall nowait skipifsilent
; Postinstall: view README (first install only)
Filename: "{app}\README.txt"; Description: "{cm:ViewReadme}"; Flags: postinstall shellexec nowait skipifsilent; Check: not IsUpdate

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

function MultiByteToWideChar(CodePage: Cardinal; dwFlags: Cardinal; lpMultiByteStr: AnsiString; cbMultiByte: Integer; lpWideCharStr: String; cchWideChar: Integer): Integer;
  external 'MultiByteToWideChar@kernel32.dll stdcall delayload';

function LoadUtf8FileToString(const FileName: String): String;
var
  AnsiContent: AnsiString;
  ContentBytes: AnsiString;
  WideLen: Integer;
begin
  Result := '';
  if not LoadStringFromFile(FileName, AnsiContent) then
    Exit;
  if Length(AnsiContent) = 0 then
    Exit;
  if (Length(AnsiContent) >= 3) and (Ord(AnsiContent[1]) = $EF) and (Ord(AnsiContent[2]) = $BB) and (Ord(AnsiContent[3]) = $BF) then
    ContentBytes := Copy(AnsiContent, 4, Length(AnsiContent) - 3)
  else
    ContentBytes := AnsiContent;
  if Length(ContentBytes) = 0 then
    Exit;
  WideLen := MultiByteToWideChar(65001, 0, ContentBytes, Length(ContentBytes), '', 0);
  if WideLen > 0 then
  begin
    SetLength(Result, WideLen);
    MultiByteToWideChar(65001, 0, ContentBytes, Length(ContentBytes), Result, WideLen);
  end;
end;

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

function IsUpdate(): Boolean;
begin
  Result := RegKeyExists(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{8A7B3C2D-1E4F-4A5B-9C8D-7E6F5A4B3C2D}_is1');
end;

var
  ChangelogPage: TWizardPage;
  ChangelogMemo: TNewMemo;

procedure InitializeWizard();
begin
  if IsUpdate() then
  begin
    ChangelogPage := CreateCustomPage(wpInfoAfter, ExpandConstant('{cm:ChangelogTitle}'), ExpandConstant('{cm:ChangelogSubtitle}'));
    ChangelogMemo := TNewMemo.Create(ChangelogPage);
    ChangelogMemo.Parent := ChangelogPage.Surface;
    ChangelogMemo.Left := ScaleX(0);
    ChangelogMemo.Top := ScaleY(0);
    ChangelogMemo.Width := ChangelogPage.SurfaceWidth;
    ChangelogMemo.Height := ChangelogPage.SurfaceHeight;
    ChangelogMemo.ReadOnly := True;
    ChangelogMemo.ScrollBars := ssVertical;
    ChangelogMemo.WordWrap := True;
  end;
end;

procedure CurPageChanged(CurPageID: Integer);
var
  ChangelogPath: String;
begin
  WizardForm.Caption := ExpandConstant('{cm:WizardTitle}');
  if (ChangelogPage <> nil) and (CurPageID = ChangelogPage.ID) then
  begin
    if ActiveLanguage = 'chinesesimplified' then
      ChangelogPath := ExpandConstant('{app}\CHANGELOG.zh-CN.md')
    else
      ChangelogPath := ExpandConstant('{app}\CHANGELOG.md');
    if FileExists(ChangelogPath) then
      ChangelogMemo.Text := LoadUtf8FileToString(ChangelogPath);
  end;
end;

function ShouldSkipPage(CurPageID: Integer): Boolean;
begin
  Result := False;
  if (CurPageID = ChangelogPage.ID) and (not IsUpdate()) then
    Result := True;
end;

function InitializeSetup(): Boolean;
var
  UninstallString: String;
  ResultCode: Integer;
begin
  Result := True;
  if RegKeyExists(HKLM, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\RepoHarbor_is1') then
  begin
    if MsgBox(ExpandConstant('{cm:OldAdminInstall}'), mbConfirmation, MB_YESNO) = IDYES then
    begin
      if not Exec(ExpandConstant('{cmd}'), '/c taskkill /F /IM repoharbor-server.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
      begin
        // Process may not be running, continue installation
      end;
      if RegQueryStringValue(HKLM, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\RepoHarbor_is1', 'UninstallString', UninstallString) then
      begin
        UninstallString := RemoveQuotes(UninstallString);
        if not Exec(UninstallString, '/SILENT /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
        begin
          MsgBox(ExpandConstant('{cm:UninstallOldFailed}'), mbError, MB_OK);
        end;
      end;
    end
    else
    begin
      MsgBox(ExpandConstant('{cm:OldVersionRemains}'), mbInformation, MB_OK);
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
    // tasklist failed, continue checking port
  end;
  if FileExists(OutputTempFile) then
  begin
    if not LoadStringFromFile(OutputTempFile, OutputText) then
    begin
      // Failed to read file, continue installation
    end;
    if Pos('repoharbor-server.exe', OutputText) > 0 then
    begin
      if MsgBox(ExpandConstant('{cm:ServerRunning}'), mbConfirmation, MB_YESNO) = IDYES then
      begin
        if not Exec('taskkill', '/f /im repoharbor-server.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
        begin
          // taskkill failed, continue installation
        end;
      end
      else
      begin
        Result := ExpandConstant('{cm:ServerRunningCancel}');
        Exit;
      end;
    end;
  end;
  if not IsPortAvailable(8427) then
  begin
    if MsgBox(ExpandConstant('{cm:PortInUse}'), mbConfirmation, MB_YESNO) = IDNO then
    begin
      Result := ExpandConstant('{cm:InstallCancelled}');
      Exit;
    end;
  end;
end;

function InitializeUninstall(): Boolean;
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{cmd}'), '/c taskkill /F /IM repoharbor-server.exe',
       '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  FindRec: TFindRec;
  AppDir: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    AppDir := ExpandConstant('{app}');
    if FindFirst(AppDir + '\*', FindRec) then
    begin
      repeat
        if (FindRec.Name <> '.') and (FindRec.Name <> '..') then
        begin
          if FindRec.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then
            DelTree(AppDir + '\' + FindRec.Name, True, True, True)
          else
            DeleteFile(AppDir + '\' + FindRec.Name);
        end;
      until not FindNext(FindRec);
      FindClose(FindRec);
    end;
    if MsgBox(ExpandConstant('{cm:DeleteUserData}'), mbConfirmation, MB_YESNO) = IDYES then
    begin
      DelTree(ExpandConstant('{userappdata}\repoharbor'), True, True, True);
    end;
  end;
end;
