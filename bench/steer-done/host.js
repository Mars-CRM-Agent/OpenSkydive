// The editor a take works in and its readback, per platform: TextEdit on macOS (AppleScript), Word on Windows (COM).
// Documents are this bench's own files; only the bench's own documents are ever closed.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { leftovers, closeEach } from "./leftovers.js";

const osa = (...lines) => execFileSync("osascript", lines.flatMap((l) => ["-e", l]), { encoding: "utf8" }).trim();
// UTF-8 out: the console code page (GBK on a Chinese Windows) would garble Chinese document text.
const ps = (script) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`], { encoding: "utf8" }).trim();
const put = (path, text) => execFileSync(process.execPath, ["-e", "require('fs').writeFileSync(process.argv[1], process.argv[2])", path, text]);

const made = leftovers("TextEdit", "com~apple~TextEdit");
const mac = {
  app: "TextEdit",
  open(dir, name, text) {
    made.mark();
    put(`${dir}/${name}.txt`, text);
    try { osa(closeEach("TextEdit", `name is "${name}.txt"`)); } catch {}
    execFileSync("open", ["-g", "-a", "TextEdit", `${dir}/${name}.txt`]);
  },
  text(name) { try { return osa(`tell application "TextEdit" to get text of document "${name}.txt"`); } catch { return null; } },
  close() { try { osa(closeEach("TextEdit", 'name starts with "steer-"')); } catch {} made.close(); },
};

// Word on Windows, driven through COM. Notepad does not fit: Windows 11 Notepad puts every file in tabs of whatever
// Notepad window is open, another session's included, and restores closed tabs at its next start. Word gives each
// document its own window, and COM reads and closes a document by name. A take refuses to start while Word shows a
// window (it would not be ours); it quits Word at the end only when the take started it, closing every document of that Word unsaved.
const START = new Date(Date.now() - 1000).toISOString();
const COM = "$w=[Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application');";
const b64 = (t) => Buffer.from(t, "utf8").toString("base64");
const win = {
  app: "Word",
  open(dir, name, text) {
    // A Word window this bench did not start is not ours: refuse. One it started may take another document (the scheduling bench).
    if (ps(`@(Get-Process WINWORD -ErrorAction SilentlyContinue|?{$_.MainWindowHandle -ne 0 -and $_.StartTime -lt (Get-Date '${START}')}).Count`) !== "0") throw new Error("Word is open; close it or wait");
    const body = text.replace(/\n/g, "\r");
    ps(`$w=New-Object -ComObject Word.Application;$w.Visible=$true;$d=$w.Documents.Add();` +
      `$d.Content.Text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(body)}'));` +
      `$d.SaveAs2('${dir}\\${name}.docx');$w.Activate()`);
  },
  text(name) {
    try { return ps(`${COM}$d=@($w.Documents)|?{$_.Name -like '${name}.*'}|select -First 1;$d.Content.Text`); } catch { return null; }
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
