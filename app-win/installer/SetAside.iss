// Included by OpenSkydive.iss [Code] after StopInstalledProcesses and RelaunchExistingIfSilent.
//
// Inno's rollback neither restores the files it overwrote nor brings back what it deleted, so an upgrade that fails
// halfway (a file locked after the process check, a full disk, Cancel during copying) used to leave a mix of
// versions with no runtime or service. Instead PrepareToInstall renames the previous install to <app>.previous (a
// rename succeeds while an image in it runs and fails only on an open handle) and Setup writes into an empty
// directory:
// - complete: files of the previous install that the package does not ship (left by the user or an older version)
//   are moved over, except service\ and runtime\, which an upgrade always replaced whole; then the copy is deleted;
// - failed or cancelled: DeinitializeSetup puts the previous install back, and relaunches it for a silent update;
// - Setup killed or power lost in between: <app> has no completion marker, so the next Setup moves <app>.previous
//   back before it starts (docs/uninstall.md says how to do it by hand).
// A copy that could not be deleted after a complete install is deleted by the next Setup or by the uninstaller.
// When the drive cannot hold both copies, or <app> is a drive root, Setup upgrades in place as before.

const
  CompleteMarker = '.install-complete';

var
  AppDir, PreviousDir: String;
  InstallDone: Boolean;

function PreviousOf(Dir: String): String;
begin
  Result := RemoveBackslashUnlessRoot(Dir) + '.previous';
end;

function DirSize(Dir: String): Int64;
var
  F: TFindRec;
begin
  Result := 0;
  if not FindFirst(AddBackslash(Dir) + '*', F) then Exit;
  try
    repeat
      if (F.Name = '.') or (F.Name = '..') then continue;
      if F.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then
        Result := Result + DirSize(AddBackslash(Dir) + F.Name)
      else
        Result := Result + (Int64(F.SizeHigh) shl 32) + F.SizeLow;
    until not FindNext(F);
  finally
    FindClose(F);
  end;
end;

// Room for a second copy beside the previous one: its size plus a tenth and 200 MB.
function RoomForTwo(Dir: String): Boolean;
var
  Free, Total, Need: Int64;
begin
  Result := True;
  if not GetSpaceOnDisk64(AddBackslash(ExtractFileDrive(Dir)), Free, Total) then Exit;
  Need := DirSize(Dir);
  Need := Need + Need div 10 + 200 * 1024 * 1024;
  Result := Free >= Need;
  if not Result then Log('Free space ' + IntToStr(Free) + ' < ' + IntToStr(Need) + ' bytes for two copies');
end;

// Moves what Src has and Dst lacks into Dst; at the top, service\, runtime\, the uninstaller and the marker stay.
procedure CarryOver(Src, Dst: String; Top: Boolean);
var
  F: TFindRec;
  S, D, Lower: String;
begin
  if not FindFirst(AddBackslash(Src) + '*', F) then Exit;
  try
    repeat
      if (F.Name = '.') or (F.Name = '..') then continue;
      Lower := Lowercase(F.Name);
      if Top and ((Lower = 'service') or (Lower = 'runtime') or (Lower = CompleteMarker) or (Pos('unins', Lower) = 1)) then
        continue;
      S := AddBackslash(Src) + F.Name;
      D := AddBackslash(Dst) + F.Name;
      if F.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then
      begin
        if DirExists(D) then CarryOver(S, D, False)
        else if RenameFile(S, D) then Log('Kept ' + D);
      end
      else if not FileExists(D) then
        if RenameFile(S, D) then Log('Kept ' + D);
    until not FindNext(F);
  finally
    FindClose(F);
  end;
end;

// A <app>.previous left by an earlier run: superseded (that run completed) or the only good copy (it was killed).
function RecoverPrevious(Dir: String): String;
var
  Prev: String;
begin
  Result := '';
  Prev := PreviousOf(Dir);
  if not DirExists(Prev) then Exit;
  if FileExists(AddBackslash(Dir) + CompleteMarker) then
  begin
    Log('Removing ' + Prev + ', left by a completed upgrade');
    StopInstalledProcesses(Prev);
    CarryOver(Prev, Dir, True);
    DelTree(Prev, True, True, True);
  end
  else
  begin
    Log('An earlier upgrade did not complete: moving ' + Prev + ' back');
    if DirExists(Dir) then DelTree(Dir, True, True, True);
    if DirExists(Dir) or not RenameFile(Prev, Dir) then
    begin
      Log('Could not move ' + Prev + ' back');
      Result := SetupMessage(msgErrorCloseApplications);
      Exit;
    end;
  end;
  if DirExists(Prev) then
  begin
    Log('Could not remove ' + Prev);
    Result := SetupMessage(msgErrorCloseApplications);
  end;
end;

function SetAsidePrevious(Dir: String): String;
begin
  Result := '';
  AppDir := RemoveBackslashUnlessRoot(Dir);
  if not DirExists(AppDir) then Exit;
  if (Length(AppDir) <= 3) or not RoomForTwo(AppDir) then
  begin
    // As before this change: an upgrade replaces the service and runtime whole.
    Log('Upgrading in place');
    DelTree(AppDir + '\service', True, True, True);
    DelTree(AppDir + '\runtime', True, True, True);
    Exit;
  end;
  if not RenameFile(AppDir, PreviousOf(AppDir)) then
  begin
    Log('SetAsidePrevious: could not move ' + AppDir + ' to ' + PreviousOf(AppDir));
    Result := SetupMessage(msgErrorCloseApplications);
    Exit;
  end;
  PreviousDir := PreviousOf(AppDir);
  Log('SetAsidePrevious: moved the previous install to ' + PreviousDir);
end;

procedure FinishSetAside;
var
  App: String;
begin
  App := RemoveBackslashUnlessRoot(ExpandConstant('{app}'));
  SaveStringToFile(AddBackslash(App) + CompleteMarker, '{#AppVersion}', False);
  if PreviousDir = '' then Exit;
  InstallDone := True;
  CarryOver(PreviousDir, App, True);
  DelTree(PreviousDir, True, True, True);
  if DirExists(PreviousDir) then Log('Could not remove ' + PreviousDir + '; the next Setup or the uninstaller will');
end;

procedure RestorePrevious;
begin
  if (PreviousDir = '') or InstallDone then Exit;
  if DirExists(AppDir) then DelTree(AppDir, True, True, True);
  if not DirExists(AppDir) and RenameFile(PreviousDir, AppDir) then
  begin
    Log('RestorePrevious: put the previous install back in ' + AppDir);
    PreviousDir := '';
    RelaunchExistingIfSilent;
  end
  else
    Log('RestorePrevious: ' + AppDir + ' is in use; the next Setup moves ' + PreviousDir + ' back');
end;
