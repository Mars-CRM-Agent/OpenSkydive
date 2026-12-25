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

## Debug builds

`app/build.sh --debug` and `app-win/build.ps1 -Configuration Debug` report the `testing` channel and add the launch
option `--crash-test`, which crashes the app two seconds after launch. Release builds have neither.
