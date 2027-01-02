# Crash report symbols

A crash report names the crash site as the device saw it: on macOS a binary name, its Mach-O UUID and an offset
(`OpenSkydive+0x1985f4`), on Windows a .NET method name with its source file and line when the PDB shipped. This page
says where each build keeps the symbol files that turn the macOS offsets back into function names and lines, and how
to use them.

## Where the symbols are kept

Every build archives its own symbols on the machine that built it, under `$OPENSKYDIVE_SYMBOLS_DIR`
(default `~/.local/state/openskydive/symbols` on macOS, `%LOCALAPPDATA%\OpenSkydive\symbols` on Windows):

| Platform | Written by | Folder | Files |
|---|---|---|---|
| macOS | `app/build.sh` (also `bin/release.js prepare`) | `macos/<version>-<build>-<release\|debug>-<Mach-O UUID>/` | `OpenSkydive.app.dSYM` |
| Windows | `app-win/build.ps1` | `windows/<version>-<commit>-<release\|debug>/` | `OpenSkydive*.pdb` |

`build` in a macOS report is the app's `CFBundleVersion` (the commit count); `image_id` of an own frame is the
executable's Mach-O UUID, which names the folder. On Windows `build` is the first 12 characters of the commit the exe
was built from. Keep the release folders for as long as reports of that version can arrive (90 days after the
version's last download).

## macOS: offset to function

The offset is from the start of the executable's `__TEXT` segment, which the app links at `0x100000000`:

```sh
DSYM=~/.local/state/openskydive/symbols/macos/<version>-<build>-release-<UUID>/OpenSkydive.app.dSYM
dwarfdump --uuid "$DSYM"                                  # must equal the report's image_id
atos -o "$DSYM/Contents/Resources/DWARF/OpenSkydive" -arch arm64 -l 0x100000000 \
  $(printf '0x%x' $((0x100000000 + 0x1985f4)))            # one address per own frame
```

`atos` prints `function (in OpenSkydive) (File.swift:line)`. Frames of system libraries (`own: false`) are resolved
against that macOS version's own symbols, when needed, on a Mac running the same version.

## Windows: method to line

Windows frames already carry the method name. With the PDB beside the exe they also carry `file` and `line`; for a
build that shipped without its PDB, open the archived PDB of that commit in Visual Studio or `dotnet-symbol`-aware
tools and look the method up by name. Find the folder by the report's `app_version` and `build` (the commit):
`image_id` of a Windows frame is the module's ModuleVersionId (MVID), which is not the PDB id.

### Crashes no handler sees

An exception in a DispatcherQueue callback makes WinUI fail fast (stowed exception `0xC000027B`) before
`Application.UnhandledException` or `AppDomain.UnhandledException` runs, and a native fault ends the process the
same way. Windows still records each one in the Application log: `Application Error` event 1000 (exception code,
faulting module and offset, process id and start time) and `Windows Error Reporting` event 1001 of the same report
id (for a stowed exception, the inner error and the module and offset WER buckets it by). At the next launch the
service reads this executable's own events, read-only, and queues one `signal` report per crash
(`src/telemetry/win-events.js`):

- `type`: the exception code, plus the inner error when WER names another one, e.g. `0xC000027B:0x80131509`
  (`0x80131509` is .NET's InvalidOperationException).
- frames: the faulting module and offset from event 1000, then WER's module and offset (for a stowed exception the
  module that raised it, e.g. `combase.dll`). Resolve an offset against that module's public symbols (`.dll` + offset
  in WinDbg); the managed method is not in these events.
- `id`: UUIDv5 of `"<exe name>:<report id>"`, so a crash read again is a duplicate on the server.

Events from before collection was turned on, from another copy of the exe, from a packaged app, and from a process
whose crash the in-process handler already wrote (`crash-reports/handled-processes`) are skipped. A crash younger than
two minutes without its WER event waits for a later launch. Nothing on the machine is configured for this: no WER
LocalDumps key and no other system setting.

An exception in a XAML event handler (a button's Click, a window's Closed) reaches
`Application.UnhandledException`, but rebuilt from the WinRT error without a stack. The report then uses the same
thread's last thrown exception when its HResult matches; FirstChanceException only remembers it, so an exception that
is caught never becomes a report. XAML does not always end the process after that event: an exception in a window's
Closed handler is reported and the app runs on. So this report waits in `crash-reports/unconfirmed` and is sent only
when the service finds that process's Application Error event at the next launch. It then goes as one report under the
event's id, kind and type (`0xC000027B:0x80131509`, the inner error), with the .NET frames first and the event's
faulting module and offset after them; with no event two minutes on, the process lived and the report is deleted.

## Debug builds

`app/build.sh --debug` and `app-win/build.ps1 -Configuration Debug` report the `testing` channel and add the launch
option `--crash-test`, which crashes the app two seconds after launch. Release builds have neither. On Windows it
takes where to throw: `thread` (default), `queue` (a DispatcherQueue item), `timer` (a DispatcherQueueTimer tick),
`click` and `close` (a small test window, shown without focus, whose button Click or Closed handler throws once a UI
test presses the button or closes it), and `handled` (throws and catches; must leave no report).
