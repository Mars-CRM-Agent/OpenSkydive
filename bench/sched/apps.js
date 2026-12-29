// The second app of the scheduling bench (README.md), beside the text app of the steer bench (../steer-done/host.js):
// on macOS Script Editor (its documents are plain text that AppleScript reads), on Windows Excel through COM (each
// workbook its own window, read back by name). Both take input without the app in front. Names start with "sched-".
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { leftovers, closeEach } from "../steer-done/leftovers.js";
import { HALF } from "../steer-done/host.js";

const osa = (s) => execFileSync("osascript", ["-e", s], { encoding: "utf8" }).trim();
const ps = (script) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`], { encoding: "utf8" }).trim();

const made = leftovers("Script Editor", "com~apple~ScriptEditor2");
// Read back by the take's own file (its full path), never a document that only has the same name (../steer-done/host.js).
let here = null;
const q = (s) => String(s).replace(/'/g, "''");

// Script Editor keeps the window of a document closed by Apple event: hidden, attached to no document, until the app
// quits; `close window id` leaves it too (MBP check 2026-12-28). On the MBP on 2026-12-28 a Script Editor open since
// login held 15 such windows from two doc-windows rounds (and 12 from another test), with `count of documents` 0. So a
// take records whether Script Editor ran at its first open, and at its end quits a Script Editor it started once no
// document is left, which frees those windows. A Script Editor that ran before the take is never quit.
const seRunning = () => { try { return osa(`application "Script Editor" is running`) === "true"; } catch { return false; } };
let startedHere = null;
const markRunning = () => { if (startedHere === null) startedHere = !seRunning(); };
function quitIfStarted() {
  const mine = startedHere;
  startedHere = null;
  if (!mine || !seRunning()) return;
  try { osa(`tell application "Script Editor" to if (count of documents) is 0 then quit`); } catch {}
}

const mac = {
  app: "Script Editor",
  open(dir, name, text) {
    here = dir;
    markRunning();
    made.mark();
    writeFileSync(`${dir}/${name}.applescript`, text);
    execFileSync("open", ["-g", "-a", "Script Editor", `${dir}/${name}.applescript`]);
  },
  // Both ask only a running Script Editor: compiling their `tell` would start it (leftovers.js), and a take that
  // starts with closeAll() would then find it running at its first open and never quit it.
  text(name) { if (!seRunning() || !here) return null; try { return osa(`tell application "Script Editor" to get contents of (first document whose path is "${here}/${name}.applescript")`); } catch { return null; } },
  strays(name) { if (!seRunning() || !here) return 0; try { return Number(osa(`tell application "Script Editor" to count (every document whose name is "${name}.applescript" and path is not "${here}/${name}.applescript")`)); } catch { return null; } },
  close() { if (seRunning()) try { osa(closeEach("Script Editor", 'name starts with "sched-"')); } catch {} made.close(); quitIfStarted(); },
};

// A take refuses to start while Excel shows a window it did not open (not ours), and quits the Excel it started.
const START = new Date(Date.now() - 1000).toISOString();
const COM = "$x=[Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application');";
const win = {
  app: "Excel",
  open(dir, name, text) {
    here = dir;
    const mine = ps(`@(Get-Process EXCEL -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.StartTime -lt [datetime]'${START}' }).Count`);
    if (mine !== "0") throw new Error("an Excel window that is not this bench's is open: close it first");
    ps(`$x=New-Object -ComObject Excel.Application; $x.Visible=$true; $x.DisplayAlerts=$false; $b=$x.Workbooks.Add(); ` +
      `$b.Sheets.Item(1).Range('A1').Value2='${text.replace(/'/g, "''")}'; $b.SaveAs('${dir}\\${name}.xlsx'); try { ${HALF}$x.WindowState=-4143; $x.Left=$hw; $x.Top=0; $x.Width=$hw; $x.Height=$hh } catch {}; $null=[Runtime.InteropServices.Marshal]::ReleaseComObject($x)`);
  },
  text(name) {
    try {
      return ps(`${COM} $b=@($x.Workbooks | Where-Object { $_.FullName -eq '${q(here)}\\${name}.xlsx' })[0]; if ($b) { ($b.Sheets.Item(1).UsedRange.Value2 | ForEach-Object { $_ }) -join ' | ' }`);
    } catch { return null; }
  },
  strays(name) {
    try { return Number(ps(`${COM} @($x.Workbooks | Where-Object { $_.Name -like '${name}.*' -and $_.FullName -ne '${q(here)}\\${name}.xlsx' }).Count`)); } catch { return null; }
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
