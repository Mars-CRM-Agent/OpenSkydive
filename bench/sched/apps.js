// The second app of the scheduling bench (README.md), beside the text app of the steer bench (../steer-done/host.js):
// on macOS Script Editor (its documents are plain text that AppleScript reads), on Windows Excel through COM (each
// workbook its own window, read back by name). Both take input without the app in front. Names start with "sched-".
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { leftovers, closeEach } from "../steer-done/leftovers.js";

const osa = (s) => execFileSync("osascript", ["-e", s], { encoding: "utf8" }).trim();
const ps = (script) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`], { encoding: "utf8" }).trim();

const made = leftovers("Script Editor", "com~apple~ScriptEditor2");

// Script Editor keeps the window of a document closed by Apple event: hidden, attached to no document, until the app
// quits. On the MBP on 2026-12-28 a Script Editor open since login held 15 such windows from two doc-windows rounds
// (and 12 from another test), with `count of documents` 0. So a take records Script Editor's windows and whether it
// ran, and at its end closes only the windows it added that are hidden and without document, then quits a Script
// Editor it started once no document is left. Windows and documents that were there before are never touched.
const seRunning = () => { try { return osa(`application "Script Editor" is running`) === "true"; } catch { return false; } };
const seWindowIds = () => { try { return osa(`tell application "Script Editor" to get id of every window`).split(", ").filter(Boolean).map(Number); } catch { return []; } };
let before = null;
const markWindows = () => { if (!before) { const running = seRunning(); before = { running, ids: new Set(running ? seWindowIds() : []) }; } };
/** AppleScript that closes, of the window ids given, those Script Editor still lists as hidden with no document. */
export const closeHiddenWindows = (ids) => `tell application "Script Editor"
repeat with i in {${ids.map(Number).join(", ")}}
try
set w to window id i
if (visible of w) is false and (miniaturized of w) is false then
set d to true
try
get name of document of w
on error number n
if n is -1728 then set d to false
end try
if d is false then close w
end if
end try
end repeat
end tell`;
function closeWindows() {
  if (!before) return;
  const mark = before;
  before = null;
  if (!seRunning()) return;
  const added = seWindowIds().filter((id) => !mark.ids.has(id));
  if (added.length) try { osa(closeHiddenWindows(added)); } catch {}
  // A Script Editor this take started goes once it holds no document (its windows of closed documents with it).
  if (!mark.running) try { osa(`tell application "Script Editor" to if (count of documents) is 0 then quit`); } catch {}
}

const mac = {
  app: "Script Editor",
  open(dir, name, text) {
    markWindows();
    made.mark();
    writeFileSync(`${dir}/${name}.applescript`, text);
    execFileSync("open", ["-g", "-a", "Script Editor", `${dir}/${name}.applescript`]);
  },
  text(name) { try { return osa(`tell application "Script Editor" to get contents of document "${name}.applescript"`); } catch { return null; } },
  close() { try { osa(closeEach("Script Editor", 'name starts with "sched-"')); } catch {} made.close(); closeWindows(); },
};

// A take refuses to start while Excel shows a window it did not open (not ours), and quits the Excel it started.
const START = new Date(Date.now() - 1000).toISOString();
const COM = "$x=[Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application');";
const win = {
  app: "Excel",
  open(dir, name, text) {
    const mine = ps(`@(Get-Process EXCEL -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.StartTime -lt [datetime]'${START}' }).Count`);
    if (mine !== "0") throw new Error("an Excel window that is not this bench's is open: close it first");
    ps(`$x=New-Object -ComObject Excel.Application; $x.Visible=$true; $x.DisplayAlerts=$false; $b=$x.Workbooks.Add(); ` +
      `$b.Sheets.Item(1).Range('A1').Value2='${text.replace(/'/g, "''")}'; $b.SaveAs('${dir}\\${name}.xlsx'); $null=[Runtime.InteropServices.Marshal]::ReleaseComObject($x)`);
  },
  text(name) {
    try {
      return ps(`${COM} $b=@($x.Workbooks | Where-Object { $_.Name -like '${name}.*' })[0]; if ($b) { ($b.Sheets.Item(1).UsedRange.Value2 | ForEach-Object { $_ }) -join ' | ' }`);
    } catch { return null; }
  },
  close() {
    try {
      ps(`${COM} @($x.Workbooks | Where-Object { $_.Name -like 'sched-*' }) | ForEach-Object { $_.Close($false) }; ` +
        `if (@(Get-Process EXCEL -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -ge [datetime]'${START}' }).Count) { $x.Quit() }`);
    } catch {}
    // An Excel the run started itself may not be the instance COM reaches: end it too, or the next take refuses.
    try { ps(`Start-Sleep 2; Get-Process EXCEL -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -ge [datetime]'${START}' } | Stop-Process -Force`); } catch {}
  },
};

export const app2 = process.platform === "win32" ? win : mac;
