; OpenSkydive per-user installer (Inno Setup 7). Compiled by app-win/package.ps1 from a staged directory:
;   ISCC /DAppVersion=X.Y.Z /DStageDir=<stage> /DOutDir=<out> [/DSign /Sosd=<sign command>] OpenSkydive.iss
; It installs with no elevation, by default to %LOCALAPPDATA%\Programs\OpenSkydive (a first install may pick
; another folder or drive, #293; upgrades stay where they are): the app, runtime\node.exe, service\ and
; openskydive-native.exe, where the app (ServiceSupervisor.cs) and the service (src/platform/win32.js) look for them.
; Running a newer Setup over an install upgrades it in place (same AppId), which is how the app updates itself.
; Uninstall removes the program, its Start menu entry, the openskydive:// scheme and the start-at-login value;
; settings and state in %APPDATA%\OpenSkydive and %LOCALAPPDATA%\OpenSkydive stay, as on macOS.

#ifndef AppVersion
  #error Pass /DAppVersion=X.Y.Z
#endif
#ifndef StageDir
  #error Pass /DStageDir=<staged app directory>
#endif
#ifndef IconFile
  #define IconFile StageDir + "\Assets\OpenSkydive.ico"
#endif
#ifndef OutDir
  #define OutDir "."
#endif

[Setup]
AppId={{6C1F3E0B-7A57-4E0C-9D7B-5B0A2E61C0D5}
AppName=OpenSkydive
AppVersion={#AppVersion}
AppVerName=OpenSkydive {#AppVersion}
AppPublisher=OpenSkydive
AppPublisherURL=https://openskydive.bot
AppSupportURL=https://github.com/Mars-CRM-Agent/OpenSkydive/issues
AppUpdatesURL=https://github.com/Mars-CRM-Agent/OpenSkydive/releases
VersionInfoVersion={#AppVersion}
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=
DefaultDirName={userpf}\OpenSkydive
DisableDirPage=auto
; IsOwnFolder alone decides (an empty existing folder is fine): no "folder exists, install anyway?" before it.
DirExistsWarning=no
DefaultGroupName=OpenSkydive
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
OutputDir={#OutDir}
OutputBaseFilename=OpenSkydive-Setup-{#AppVersion}
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\OpenSkydive.exe
UninstallDisplayName=OpenSkydive
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
UsePreviousTasks=yes
#ifdef Sign
SignTool=osd
SignedUninstaller=yes
#endif

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "zhhans"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "zhhant"; MessagesFile: "compiler:Languages\ChineseTraditional.isl"

[CustomMessages]
en.StartAtLogin=Start OpenSkydive when I sign in
zhhans.StartAtLogin=登录时启动 OpenSkydive
zhhant.StartAtLogin=登入時啟動 OpenSkydive
en.DesktopIcon=Create a desktop shortcut
zhhans.DesktopIcon=创建桌面快捷方式
zhhant.DesktopIcon=建立桌面捷徑
en.FolderInUse=OpenSkydive needs a folder of its own. Choose an empty folder or a new one, not a drive root or a folder that holds other files.
zhhans.FolderInUse=OpenSkydive 需要一个单独的文件夹。请选择空文件夹或新文件夹，不能是磁盘根目录或放有其他文件的文件夹。
zhhant.FolderInUse=OpenSkydive 需要一個單獨的資料夾。請選擇空資料夾或新資料夾，不能是磁碟根目錄或放有其他檔案的資料夾。
en.LaunchApp=Open OpenSkydive
zhhans.LaunchApp=打开 OpenSkydive
zhhant.LaunchApp=打開 OpenSkydive

[Tasks]
Name: "startatlogin"; Description: "{cm:StartAtLogin}"
Name: "desktopicon"; Description: "{cm:DesktopIcon}"; Flags: unchecked

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

; No [InstallDelete]: PrepareToInstall moves the previous install aside (SetAside.iss), so an upgrade
; installs into an empty directory and still replaces service\ and runtime\ whole.

[Icons]
Name: "{userprograms}\OpenSkydive"; Filename: "{app}\OpenSkydive.exe"
Name: "{userdesktop}\OpenSkydive"; Filename: "{app}\OpenSkydive.exe"; Tasks: desktopicon

[Registry]
; The same keys and quoting as ProtocolRegistrar.cs and StartupRegistrar.cs, which also keep them current.
Root: HKCU; Subkey: "Software\Classes\openskydive"; ValueType: string; ValueName: ""; ValueData: "URL:OpenSkydive Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\openskydive"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\openskydive\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\OpenSkydive.exe"",0"
Root: HKCU; Subkey: "Software\Classes\openskydive\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\OpenSkydive.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "OpenSkydive"; ValueData: """{app}\OpenSkydive.exe"""; Tasks: startatlogin; Flags: uninsdeletevalue

[Run]
Filename: "{app}\OpenSkydive.exe"; Description: "{cm:LaunchApp}"; Flags: nowait postinstall skipifsilent
; A silent run with /RELAUNCH (the in-app update) opens the new version when it is done. --after-update lets it
; start while this Setup still runs; any other launch in that time gives way to it (UpdateInProgress.cs).
Filename: "{app}\OpenSkydive.exe"; Parameters: "--after-update"; Flags: nowait; Check: RelaunchAfterSilent

[UninstallDelete]
; Only what OpenSkydive itself writes: the user may have put files of their own in a folder they chose.
Type: filesandordirs; Name: "{app}\service"
Type: filesandordirs; Name: "{app}\runtime"
Type: filesandordirs; Name: "{app}\OpenSkydive.exe.WebView2"
Type: files; Name: "{app}\.install-complete"
; A Setup killed while copying leaves its temporary is-*.tmp beside the files, and the next Setup carries it over.
Type: files; Name: "{app}\is-*.tmp"
Type: dirifempty; Name: "{app}"

[Code]
function RelaunchAfterSilent: Boolean;
begin
  Result := WizardSilent and (Pos('/RELAUNCH', Uppercase(GetCmdTail)) > 0);
end;

// Stops every process whose executable lives under the install directory (the app, its node service and the
// detached native helper, which Restart Manager does not see) and every child of that node service (the
// Antigravity decider it runs, whose MCP server is the install's own node.exe and which would start it again),
// then verifies that core executables in the install directory are unlocked before Setup touches any files.
// Never matches by process name alone, so dev builds in other directories stay untouched. Setup's own process
// chain outside the install directory is never stopped; an ancestor OpenSkydive.exe inside the install dir
// (in-app update) is given a short grace period to finish quitting before being stopped. If any install-dir
// process still runs or any core executable remains locked, returns a non-empty error so PrepareToInstall
// aborts cleanly before [Files] and leaves the existing installation intact.
// Setup and the uninstaller are 32-bit: {sysnative} runs the 64-bit PowerShell, and Win32_Process.ExecutablePath
// (unlike Get-Process .Path, empty for a 64-bit process seen from a 32-bit one) names every process's image.
function StopInstalledProcesses(Dir: String): String;
var
  Code: Integer;
  Script, StatusFile: String;
  Detail: AnsiString;
begin
  Result := '';
  if not DirExists(Dir) then Exit;
  StatusFile := ExpandConstant('{tmp}\osd-stop-status.txt');
  DeleteFile(StatusFile);
  Script :=
    '$d = ''' + AddBackslash(Dir) + '''; $st = ''' + StatusFile + '''; ' +
    '$files = @(''OpenSkydive.exe'', ''openskydive-native.exe'', ''runtime\node.exe''); ' +
    'for ($i = 0; $i -lt 10; $i++) { ' +
    '  $all = @(Get-CimInstance Win32_Process); $by = @{}; foreach ($p in $all) { $by[[int]$p.ProcessId] = $p }; ' +
    '  $anc = @{}; $p = $by[[int]$PID]; while ($p -and -not $anc.ContainsKey([int]$p.ProcessId)) { $anc[[int]$p.ProcessId] = 1; $p = $by[[int]$p.ParentProcessId] }; ' +
    '  $own = @($all | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($d, [StringComparison]::OrdinalIgnoreCase) }); ' +
    '  $svc = @($own | Where-Object { $_.Name -eq ''node.exe'' }); ' +
    '  $kids = @($all | Where-Object { $c = $_; @($svc | Where-Object { $_.ProcessId -eq $c.ParentProcessId -and $c.CreationDate -ge $_.CreationDate }).Count -gt 0 }); ' +
    '  $alive = @($own + $kids | Where-Object { [int]$_.ProcessId -ne [int]$PID } | Sort-Object ProcessId -Unique); ' +
    '  $kill = @($alive | Where-Object { -not $anc.ContainsKey([int]$_.ProcessId) -or ($i -ge 4 -and $_.Name -eq ''OpenSkydive.exe'' -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($d, [StringComparison]::OrdinalIgnoreCase)) }); ' +
    '  foreach ($k in $kill) { Stop-Process -Id $k.ProcessId -Force -ErrorAction SilentlyContinue }; ' +
    '  if ($alive.Count -eq 0) { ' +
    '    $locked = @(); ' +
    '    foreach ($rel in $files) { ' +
    '      $fp = Join-Path $d $rel; if (-not (Test-Path $fp)) { continue }; ' +
    '      try { $fs = [IO.File]::Open($fp, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None); $fs.Dispose() } catch { $locked += $rel } ' +
    '    }; ' +
    '    if ($locked.Count -eq 0) { exit 0 }; ' +
    '    Set-Content -Path $st -Value (''locked: '' + ($locked -join '', '')) -Encoding ASCII; ' +
    '  } else { ' +
    '    $desc = @($alive | ForEach-Object { $_.Name + ''('' + $_.ProcessId + '')'' }) -join '', ''; ' +
    '    Set-Content -Path $st -Value (''running: '' + $desc) -Encoding ASCII; ' +
    '  }; ' +
    '  Start-Sleep -Milliseconds 500; ' +
    '}; exit 42';
  if not Exec(ExpandConstant('{sysnative}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -NonInteractive -Command "' + Script + '"',
    '', SW_HIDE, ewWaitUntilTerminated, Code) then
  begin
    Log('StopInstalledProcesses: failed to launch 64-bit PowerShell');
    Result := SetupMessage(msgErrorCloseApplications);
    Exit;
  end;
  if Code <> 0 then
  begin
    Detail := '';
    if FileExists(StatusFile) then LoadStringFromFile(StatusFile, Detail);
    Log('StopInstalledProcesses failed (exit ' + IntToStr(Code) + '): ' + Trim(String(Detail)));
    Result := SetupMessage(msgErrorCloseApplications);
    Exit;
  end;
  Log('StopInstalledProcesses: install directory clear');
end;

procedure RelaunchExistingIfSilent;
var
  Exe: String;
  Code: Integer;
begin
  if not RelaunchAfterSilent then Exit;
  Exe := ExpandConstant('{app}\OpenSkydive.exe');
  if not FileExists(Exe) then Exit;
  Log('PrepareToInstall aborted: relaunching existing ' + Exe);
  Exec(Exe, '--after-update', ExpandConstant('{app}'), SW_SHOWNORMAL, ewNoWait, Code);
end;

#include "SetAside.iss"

// Setup replaces {app}\service and {app}\runtime whole, so it only takes a folder that is its own: the default
// one, an earlier OpenSkydive install, or a folder that is new or empty. Never a new install in a drive root.
function IsOwnFolder(Dir: String): Boolean;
var
  Found: TFindRec;
begin
  Dir := RemoveBackslashUnlessRoot(Dir);
  Result := True;
  if CompareText(Dir, ExpandConstant('{userpf}\OpenSkydive')) = 0 then Exit;
  if FileExists(AddBackslash(Dir) + 'OpenSkydive.exe') then Exit;
  Result := False;
  if CompareText(AddBackslash(ExtractFileDrive(Dir)), AddBackslash(Dir)) = 0 then Exit;
  // SetAside.iss owns <dir>.previous: the install an interrupted upgrade moved aside (recovery needs the partial
  // <dir> accepted). Any other folder of that name is someone's, and Setup would move it.
  if DirExists(PreviousOf(Dir)) then
  begin
    Result := FileExists(PreviousOf(Dir) + '\OpenSkydive.exe');
    Exit;
  end;
  Result := True;
  if not FindFirst(AddBackslash(Dir) + '*', Found) then Exit;
  try
    repeat
      if (Found.Name <> '.') and (Found.Name <> '..') then Result := False;
    until not Result or not FindNext(Found);
  finally
    FindClose(Found);
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := (CurPageID <> wpSelectDir) or IsOwnFolder(WizardDirValue);
  if not Result then SuppressibleMsgBox(CustomMessage('FolderInUse'), mbError, MB_OK, IDOK);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  // Also covers /DIR= and silent runs, which never show the folder page.
  if not IsOwnFolder(ExpandConstant('{app}')) then
  begin
    Result := CustomMessage('FolderInUse');
    Exit;
  end;
  Result := StopInstalledProcesses(ExpandConstant('{app}'));
  if Result = '' then Result := RecoverPrevious(ExpandConstant('{app}'));
  if Result = '' then Result := SetAsidePrevious(ExpandConstant('{app}'));
  if Result <> '' then RelaunchExistingIfSilent;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then FinishSetAside;
end;

procedure DeinitializeSetup;
begin
  RestorePrevious;
end;

// A leftover <app>.previous may be partly deleted. Beside a chosen folder, only one that still looks like
// OpenSkydive is removed; anything else of that name is the user's.
function IsLeftoverCopy(Dir: String): Boolean;
begin
  Result := (CompareText(ExpandConstant('{app}'), ExpandConstant('{userpf}\OpenSkydive')) = 0)
    or FileExists(Dir + '\OpenSkydive.exe') or DirExists(Dir + '\runtime') or DirExists(Dir + '\service');
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
  begin
    StopInstalledProcesses(ExpandConstant('{app}'));
    if IsLeftoverCopy(PreviousOf(ExpandConstant('{app}'))) then
    begin
      StopInstalledProcesses(PreviousOf(ExpandConstant('{app}')));
      DelTree(PreviousOf(ExpandConstant('{app}')), True, True, True);
    end;
    // The app writes these itself (Settings > Start at Login, first launch), so remove them even when the
    // installer did not create them.
    RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'OpenSkydive');
    RegDeleteKeyIncludingSubkeys(HKCU, 'Software\Classes\openskydive');
  end;
end;
