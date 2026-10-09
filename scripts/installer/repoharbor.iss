; ─────────────────────────────────────────────────────────────────────
; RepoHarbor Inno Setup Installer Script
;
; Usage:
;   iscc /DVersion="0.7.1" scripts\installer\repoharbor.iss
;
; Output: dist/repoharbor-v{Version}-windows-x64-setup.exe
; ─────────────────────────────────────────────────────────────────────

#ifndef Version
  #define Version "0.7.1"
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
Source: "repoharbor-paused.ico"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "start.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\RepoHarbor"; Filename: "{app}\repoharbor-server.exe"; IconFilename: "{app}\repoharbor.ico"
Name: "{group}\Uninstall RepoHarbor"; Filename: "{uninstallexe}"
Name: "{userdesktop}\RepoHarbor"; Filename: "{app}\repoharbor-server.exe"; IconFilename: "{app}\repoharbor.ico"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional options:"
Name: "autostart"; Description: "Start automatically on boot"; GroupDescription: "Additional options:"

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
; Postinstall: view README
Filename: "{app}\README.txt"; Description: "View README"; Flags: postinstall shellexec nowait skipifsilent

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
    if MsgBox('An old administrator-mode installation was detected. Uninstall it?', mbConfirmation, MB_YESNO) = IDYES then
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
          MsgBox('Failed to uninstall the old version. Please uninstall manually and run the installer again.', mbError, MB_OK);
        end;
      end;
    end
    else
    begin
      MsgBox('Installation will continue. The old version remains in the system.' +
             ' It is recommended to uninstall it later via "Add/Remove Programs".', mbInformation, MB_OK);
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
      if MsgBox('repoharbor-server.exe is running. Terminate it?', mbConfirmation, MB_YESNO) = IDYES then
      begin
        if not Exec('taskkill', '/f /im repoharbor-server.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) then
        begin
          // taskkill failed, continue installation
        end;
      end
      else
      begin
        Result := 'repoharbor-server.exe is running. Please close it and try again.';
        Exit;
      end;
    end;
  end;
  if not IsPortAvailable(8427) then
  begin
    if MsgBox('Port 8427 is already in use.' + #13#10 + #13#10 +
              'The server will automatically find an available port on startup.' + #13#10 +
              'Click "Yes" to continue installation, or' + #13#10 +
              'click "No" to cancel installation.',
              mbConfirmation, MB_YESNO) = IDNO then
    begin
      Result := 'Installation cancelled by user.';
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
begin
  if CurUninstallStep = usPostUninstall then
  begin
    if MsgBox('Delete user data (database and cache)?', mbConfirmation, MB_YESNO) = IDYES then
    begin
      DelTree(ExpandConstant('{userappdata}\repoharbor'), True, True, True);
    end;
  end;
end;
