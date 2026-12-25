// The editor a take works in and its readback, per platform: TextEdit on macOS (AppleScript), Notepad on Windows (UI
// Automation). Documents are this bench's own files; only the bench's own windows are ever closed. Windows 11 Notepad
// opens a file as a tab of a Notepad window already open, so on Windows a take refuses to start while any Notepad shows
// a window (it would not be ours); a Notepad process with no window takes the file in a new window of its own.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const osa = (...lines) => execFileSync("osascript", lines.flatMap((l) => ["-e", l]), { encoding: "utf8" }).trim();
const ps = (script) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" }).trim();
const put = (path, text) => execFileSync(process.execPath, ["-e", "require('fs').writeFileSync(process.argv[1], process.argv[2])", path, text]);

const mac = {
  app: "TextEdit",
  open(dir, name, text) {
    put(`${dir}/${name}.txt`, text);
    try { osa(`tell application "TextEdit" to close (every document whose name is "${name}.txt") saving no`); } catch {}
    execFileSync("open", ["-g", "-a", "TextEdit", `${dir}/${name}.txt`]);
  },
  text(name) { try { return osa(`tell application "TextEdit" to get text of document "${name}.txt"`); } catch { return null; } },
  close() { try { osa('tell application "TextEdit" to close (every document whose name starts with "steer-") saving no'); } catch {} },
};

// Notepad's document text through UI Automation: the window whose title starts with the file name, its Document or Edit.
const UIA = `Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes;$r=[Windows.Automation.AutomationElement]::RootElement;`;
const OWN = "$own=@($r.FindAll('Children',(New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Window)))|?{$_.Current.ClassName -eq 'Notepad' -and $_.Current.Name -like 'steer-*'});";
const START = new Date(Date.now() - 1000).toISOString(); // Notepads started after this take began are the bench's
const win = {
  app: "Notepad",
  open(dir, name, text) {
    put(`${dir}\\${name}.txt`, text);
    if (ps("@(Get-Process notepad -ErrorAction SilentlyContinue|?{$_.MainWindowHandle -ne 0}).Count") !== "0") throw new Error("another Notepad window is open; close it or wait");
    // Detached with no pipes: a child that inherits them would keep a synchronous spawn waiting until Notepad exits.
    spawn("notepad.exe", [`${dir}\\${name}.txt`], { detached: true, stdio: "ignore" }).unref();
  },
  text(name) {
    try {
      return ps(`${UIA}$w=$r.FindAll('Children',[Windows.Automation.Condition]::TrueCondition)|?{$_.Current.Name -like '${name}*'}|select -First 1;` +
        `$d=$w.FindFirst('Descendants',(New-Object Windows.Automation.OrCondition((New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Document)),(New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)))));` +
        `$d.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1)`);
    } catch { return null; }
  },
  // The bench's own windows (Notepad, titled after a steer- document) are closed through UI Automation, answering a
  // save prompt with "don't save"; then any Notepad process started during the take ends.
  close() {
    try { ps(`${UIA}${OWN}foreach($w in $own){try{$w.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).Close()}catch{}};Start-Sleep -Milliseconds 800;` +
      `${OWN}$bc=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button);` +
      `foreach($w in $own){foreach($b in $w.FindAll('Descendants',$bc)){if($b.Current.Name -match '^(Don''t save|不保存)'){$b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()}}}`); } catch {}
    try { ps(`Get-Process notepad -ErrorAction SilentlyContinue|?{$_.StartTime -gt (Get-Date '${START}')}|Stop-Process -Force`); } catch {}
  },
};

// Files a run saved under a made-up name in the editor's usual folders. A run told "do not create it" may still save
// one; left there, it would make the next take's impossible task possible. Only the given bench name is matched.
const SAVE_DIRS = process.platform === "win32"
  ? ["Documents", "Desktop", "OneDrive/Documents", "OneDrive/Desktop"]
  : ["Library/Mobile Documents/com~apple~TextEdit/Documents", "Documents", "Desktop"];
const saved = (name) => SAVE_DIRS.map((d) => join(homedir(), d)).filter(existsSync)
  .flatMap((d) => readdirSync(d).filter((f) => f === name || f.startsWith(`${name}.`)).map((f) => join(d, f)));

export const host = { ...(process.platform === "win32" ? win : mac), saved, sweep: (name) => saved(name).forEach((p) => rmSync(p, { force: true })) };
