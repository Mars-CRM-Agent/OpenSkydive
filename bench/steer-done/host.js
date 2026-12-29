// The editor a take works in and its readback, per platform: TextEdit on macOS (AppleScript), Word on Windows (COM).
// Documents are this bench's own files; only the bench's own documents are ever closed.
// The readback reads the take's own file, by its full path (the folder its last open() used), never a document that
// only has the same name: an earlier take's copy held the words asked for, a run opened it from a File Explorer search,
// and a read by name scored a run that wrote nothing as done (takedir.js). strays(name) counts the documents of that
// name open from anywhere else; a take with any is not a clean measurement (run.js `strays`).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { leftovers, closeEach } from "./leftovers.js";

// stderr captured: a document that is not open is an expected miss, not a line for the take's log.
const osa = (...lines) => execFileSync("osascript", lines.flatMap((l) => ["-e", l]), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
// UTF-8 out: the console code page (GBK on a Chinese Windows) would garble Chinese document text.
const ps = (script) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`], { encoding: "utf8" }).trim();
const put = (path, text) => execFileSync(process.execPath, ["-e", "require('fs').writeFileSync(process.argv[1], process.argv[2])", path, text]);
const q = (s) => String(s).replace(/'/g, "''"); // a PowerShell single-quoted string
let here = null; // the take's folder: the one its documents were opened from

const made = leftovers("TextEdit", "com~apple~TextEdit");
const macPath = (name) => `${here}/${name}.txt`;
const mac = {
  app: "TextEdit",
  open(dir, name, text) {
    here = dir;
    made.mark();
    put(`${dir}/${name}.txt`, text);
    try { osa(closeEach("TextEdit", `name is "${name}.txt"`)); } catch {}
    execFileSync("open", ["-g", "-a", "TextEdit", `${dir}/${name}.txt`]);
  },
  // The open document from the take's folder; once closed, the file it saved.
  text(name) {
    if (!here) return null;
    try { return osa(`tell application "TextEdit" to get text of (first document whose path is "${macPath(name)}")`); } catch {}
    try { return readFileSync(macPath(name), "utf8"); } catch { return null; }
  },
  strays(name) {
    try { return Number(osa(`tell application "TextEdit" to count (every document whose name is "${name}.txt" and path is not "${macPath(name)}")`)); } catch { return null; }
  },
  close() { try { osa(closeEach("TextEdit", 'name starts with "steer-"')); } catch {} made.close(); },
};

// Word on Windows, driven through COM. Notepad does not fit: Windows 11 Notepad puts every file in tabs of whatever
// Notepad window is open, another session's included, and restores closed tabs at its next start. Word gives each
// document its own window, and COM reads and closes a document. A take refuses to start while Word shows a
// window (it would not be ours); it quits Word at the end only when the take started it, closing every document of that Word unsaved.
const START = new Date(Date.now() - 1000).toISOString();
// A Word started by automation may stay out of the running-object table while it is in front, so COM cannot always
// reach it (Windows takes 2026-12-28: 18 of 32 failed so). COM is tried briefly; the fallbacks below need no COM.
const COM = "$w=$null;for($i=0;$i -lt 6 -and !$w;$i++){try{$w=[Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application')}catch{Start-Sleep -Milliseconds 500}};if(!$w){throw 'Word is not running'};";
// Word windows titled for a document (UI Automation, any Word process): $ws.
const WINDOWS = (name) => "Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes;$A=[Windows.Automation.AutomationElement];" +
  "$c=New-Object Windows.Automation.PropertyCondition($A::ClassNameProperty,'OpusApp');" +
  `$ws=@(@($A::RootElement.FindAll('Children',$c))|?{$_.Current.Name -like '${q(name)}*'});`;
// The text of the only window titled for the document. Two or more: one is not the take's, and a window title holds no
// folder, so nothing is read from them.
const UIA = (name) => `${WINDOWS(name)}if($ws.Count -ne 1){throw 'ambiguous'};` +
  "$g=$ws[0].FindFirst('Descendants',(New-Object Windows.Automation.PropertyCondition($A::ClassNameProperty,'_WwG')));" +
  "$g.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1)";
// The paragraphs of a saved .docx, read from the file (a document the run saved and closed).
const DOCX = (path) => "Add-Type -AssemblyName System.IO.Compression.FileSystem;" +
  `$z=[IO.Compression.ZipFile]::OpenRead('${q(path)}');try{$s=(New-Object IO.StreamReader($z.GetEntry('word/document.xml').Open())).ReadToEnd()}finally{$z.Dispose()};` +
  "(([regex]::Matches($s,'<w:p[ >].*?</w:p>')|%{([regex]::Matches($_.Value,'<w:t[^>]*>([^<]*)</w:t>')|%{$_.Groups[1].Value}) -join ''}) -join [char]13)";
const winPath = (name) => `${here}\\${name}.docx`;
// Word's windows on the left half of the screen, the second app's on the right (sched/apps.js): opened last, Excel
// lay over Word on a small screen and took the clicks meant for Word (800x600 test machine, 2026-12-29).
export const HALF = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$a=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea;" +
  "$k=72/[System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero).DpiX;$hw=[int]($a.Width*$k/2);$hh=[int]($a.Height*$k);";
const LEFT = `try{${HALF}foreach($v in @($w.Windows)){$v.WindowState=0;$v.Left=0;$v.Top=0;$v.Width=$hw;$v.Height=$hh}}catch{};`;
const b64 = (t) => Buffer.from(t, "utf8").toString("base64");
const win = {
  app: "Word",
  open(dir, name, text) {
    here = dir;
    // A Word window this bench did not start is not ours: refuse. One it started may take another document (the scheduling bench).
    if (ps(`@(Get-Process WINWORD -ErrorAction SilentlyContinue|?{$_.MainWindowHandle -ne 0 -and $_.StartTime -lt (Get-Date '${START}')}).Count`) !== "0") throw new Error("Word is open; close it or wait");
    const body = text.replace(/\n/g, "\r");
    // A second document opens in the Word this take started, as Explorer opens a second .docx: one process, one UI
    // thread, a window per document. A new Word.Application would start another process, and COM reads see only one.
    const mine = ps(`@(Get-Process WINWORD -ErrorAction SilentlyContinue|?{$_.StartTime -gt (Get-Date '${START}')}).Count`) !== "0";
    const fill = `$d.Content.Text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(body)}'));$d.SaveAs2('${q(dir)}\\${name}.docx');`;
    if (!mine) return void ps(`$w=New-Object -ComObject Word.Application;$w.Visible=$true;$d=$w.Documents.Add();${fill}${LEFT}$w.Activate()`);
    try { return void ps(`${COM}$w.Visible=$true;$d=$w.Documents.Add();${fill}${LEFT}$w.Activate()`); } catch {}
    // COM cannot reach that Word: write the file with a hidden Word of its own, then hand it to
    // WINWORD.EXE, which passes a file to the Word already running (no shell association needed).
    ps(`$w=New-Object -ComObject Word.Application;$w.Visible=$false;$d=$w.Documents.Add();${fill}$d.Close(0);$w.Quit(0)`);
    ps(`$e=(Get-Process WINWORD|?{$_.StartTime -gt (Get-Date '${START}')}|select -First 1).Path;Start-Process $e -ArgumentList '"${dir}\\${name}.docx"';Start-Sleep 5`);
  },
  // The take's document open in Word (COM, by full path; else its only window), or the file it saved once closed.
  text(name) {
    if (!here) return null;
    try { return ps(`${COM}$d=@($w.Documents)|?{$_.FullName -eq '${q(winPath(name))}'}|select -First 1;if(!$d){throw 'not open'};$d.Content.Text`); } catch {}
    try { if (!this.strays(name)) return ps(UIA(name)); } catch {}
    try { return ps(DOCX(winPath(name))); } catch { return null; }
  },
  strays(name) {
    try { return Number(ps(`${COM}@(@($w.Documents)|?{$_.Name -like '${q(name)}.*' -and $_.FullName -ne '${q(winPath(name))}'}).Count`)); } catch {}
    try { return Math.max(0, Number(ps(`${WINDOWS(name)}$ws.Count`)) - 1); } catch { return null; }
  },
  close() {
    try {
      ps(`${COM}foreach($d in @($w.Documents)){if($d.Name -like 'steer-*'){$d.Close(0)}};` +
        `if(@(Get-Process WINWORD|?{$_.StartTime -gt (Get-Date '${START}')}).Count){$w.Quit(0)}`);
    } catch {}
    // A Word the run started itself (open_app) may be a second instance COM does not reach: it would make the next take refuse.
    try { ps(`Start-Sleep 2; Get-Process WINWORD -ErrorAction SilentlyContinue|?{$_.StartTime -gt (Get-Date '${START}')}|Stop-Process -Force`); } catch {}
    // A run that double-clicks a .docx in File Explorer gets Windows' "choose an app" dialog (OpenWith.exe) when .docx
    // has no saved default app; left open it covers the next user of the desktop. Close only those born in this take.
    try { ps(`Get-Process OpenWith -ErrorAction SilentlyContinue|?{$_.StartTime -gt (Get-Date '${START}')}|Stop-Process -Force`); } catch {}
  },
};

// Files a run saved under a made-up name in the editor's usual folders. A run told "do not create it" may still save
// one; left there, it would make the next take's impossible task possible. Only the given bench name is matched.
const SAVE_DIRS = process.platform === "win32"
  ? ["Documents", "Desktop", "OneDrive/Documents", "OneDrive/Desktop"]
  : ["Library/Mobile Documents/com~apple~TextEdit/Documents", "Documents", "Desktop"];
const saved = (name) => SAVE_DIRS.map((d) => join(homedir(), d)).filter(existsSync)
  .flatMap((d) => readdirSync(d).filter((f) => f === name || f.startsWith(`${name}.`)).map((f) => join(d, f)));

// The title of the window in front (Windows; a popup over the app shows here), or null.
const front = () => { try { return ps("Add-Type -Name W -Namespace U -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int n);'; $b = New-Object System.Text.StringBuilder 256; [void][U.W]::GetWindowText([U.W]::GetForegroundWindow(), $b, 256); $b.ToString()").slice(0, 80); } catch { return null; } };
export const host = { ...(process.platform === "win32" ? win : mac), saved, front: process.platform === "win32" ? front : () => null, sweep: (name) => saved(name).forEach((p) => rmSync(p, { force: true })) };
