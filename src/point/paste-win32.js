// Windows half of the visible forward (paste.js): one STA PowerShell finds the app's main window (process
// name, then window title; an app in the tray or a Store app is opened first), wins the foreground with AttachThreadInput (an Alt tap would put some apps'
// menus in keyboard mode), checks before every key that the window is still in front, pastes each image
// (bitmap plus PNG on the clipboard) and then the words with Ctrl+V, and puts the clipboard's text or
// image back (every clipboard call retried while a clipboard manager holds it). Nothing is sent. Arguments travel as JSON in an environment variable (Chinese stays intact).
import { execFile } from "node:child_process";

const VK = { ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, win: 0x5b, enter: 0x0d, return: 0x0d, tab: 0x09, escape: 0x1b, esc: 0x1b, space: 0x20 };

// "ctrl+l" -> [0x11, 0x4C]: the keys pressed in order and released in reverse.
export function winKeys(spec) {
  return String(spec).split("+").map((s) => s.trim().toLowerCase()).filter(Boolean).map((k) => {
    if (k in VK) return VK[k];
    if (/^[a-z0-9]$/.test(k)) return k.toUpperCase().charCodeAt(0);
    if (/^f([1-9]|1[0-2])$/.test(k)) return 0x6f + Number(k.slice(1));
    throw new Error(`unknown key: ${k}`);
  });
}

const PS = String.raw`$ErrorActionPreference = 'Stop'
$a = $env:OSD_PASTE_ARGS | ConvertFrom-Json
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class OsdFront {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
'@
$want = [string]$a.app
function Find { $c = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 }
  $r = $c | Where-Object { $_.ProcessName -ieq $want -or $_.ProcessName -ieq ($want -replace '\s', '') } | Select-Object -First 1
  if (-not $r) { $r = $c | Where-Object { $_.MainWindowTitle -like "*$want*" } | Select-Object -First 1 }
  $r }
$p = Find
if (-not $p) {
  # Running in the tray (no main window) or a Store app: open it the way the Start menu does, then wait for its window.
  $run = Get-Process | Where-Object { $_.ProcessName -ieq $want -and $_.Path } | Select-Object -First 1
  $pkg = if ($run) { Get-AppxPackage | Where-Object { $_.InstallLocation -and $run.Path.StartsWith($_.InstallLocation) } | Select-Object -First 1 }
  if ($pkg) { $id = @((Get-AppxPackageManifest $pkg).Package.Applications.Application)[0].Id; Start-Process "shell:AppsFolder\$($pkg.PackageFamilyName)!$id" }
  elseif ($run) { Start-Process $run.Path }
  for ($i = 0; $i -lt 25 -and -not $p; $i++) { Start-Sleep -Milliseconds 400; $p = Find }
}
if (-not $p) { throw "no open window of $want" }
$h = $p.MainWindowHandle
if ([OsdFront]::IsIconic($h)) { [void][OsdFront]::ShowWindow($h, 9) }
$fg = [OsdFront]::GetForegroundWindow(); $tmp = 0
$fgThread = [OsdFront]::GetWindowThreadProcessId($fg, [ref]$tmp); $me = [OsdFront]::GetCurrentThreadId()
[void][OsdFront]::AttachThreadInput($me, $fgThread, $true)
[void][OsdFront]::BringWindowToTop($h); [void][OsdFront]::SetForegroundWindow($h)
[void][OsdFront]::AttachThreadInput($me, $fgThread, $false)
Start-Sleep -Milliseconds 400
function Must { $f = [OsdFront]::GetForegroundWindow(); $fp = 0; [void][OsdFront]::GetWindowThreadProcessId($f, [ref]$fp); if ($fp -ne $p.Id) { throw "front-lost:$($fp):" } }
function Chord($keys) { Must; foreach ($k in $keys) { [OsdFront]::keybd_event([byte]$k, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 25 }
  for ($i = $keys.Count - 1; $i -ge 0; $i--) { [OsdFront]::keybd_event([byte]$keys[$i], 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 25 } }
# Clipboard managers open the clipboard right after each change, and a call meanwhile fails with
# CLIPBRD_E_CANT_OPEN (0x800401D0): retry each call for about 3 s (SetText retries for 1 s on its own). A block's result is its return value
# (an assignment inside the block would land in the block's own scope).
function Clip([scriptblock]$b) { $sw = [Diagnostics.Stopwatch]::StartNew(); while ($true) { try { return (& $b) } catch {
  $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
  if (-not ($e -is [System.Runtime.InteropServices.ExternalException]) -or $sw.ElapsedMilliseconds -ge 3000) { throw }
  Start-Sleep -Milliseconds 50 } } }
$savedText = $null; $savedImage = $null
if (Clip { [System.Windows.Forms.Clipboard]::ContainsText() }) { $savedText = Clip { [System.Windows.Forms.Clipboard]::GetText() } }
elseif (Clip { [System.Windows.Forms.Clipboard]::ContainsImage() }) { $savedImage = Clip { [System.Windows.Forms.Clipboard]::GetImage() } }
$n = 0
try {
  Must
  foreach ($k in $a.keys) { Chord $k; Start-Sleep -Milliseconds 350 }
  foreach ($path in $a.images) {
    $img = [System.Drawing.Image]::FromFile($path); $ms = New-Object System.IO.MemoryStream
    $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $d = New-Object System.Windows.Forms.DataObject; $d.SetImage($img); $d.SetData('PNG', $false, $ms)
    Clip { [System.Windows.Forms.Clipboard]::SetDataObject($d, $true) }; Start-Sleep -Milliseconds 150
    Chord @(0x11, 0x56); Start-Sleep -Milliseconds ([int]$a.settleMs); $img.Dispose(); $n++
  }
  if ($a.text) { Clip { [System.Windows.Forms.Clipboard]::SetText([string]$a.text) }; Start-Sleep -Milliseconds 150; Chord @(0x11, 0x56); Start-Sleep -Milliseconds 500 }
} finally {
  # The paste already happened: a clipboard that stays busy is reported, not thrown.
  $restored = $true
  try {
    if ($null -ne $savedText) { Clip { [System.Windows.Forms.Clipboard]::SetText($savedText) } }
    elseif ($null -ne $savedImage) { Clip { [System.Windows.Forms.Clipboard]::SetImage($savedImage) } }
    else { Clip { [System.Windows.Forms.Clipboard]::Clear() } }
  } catch { $restored = $false }
}
@{ images = $n; text = [bool]$a.text; window = $p.MainWindowTitle; clipboardRestored = $restored } | ConvertTo-Json -Compress
`;

// PowerShell writes errors to stderr as CLIXML ("#< CLIXML" then <S S="Error">…</S> records): the words only.
export function psError(stderr) {
  const t = String(stderr ?? "");
  if (!t.includes("CLIXML")) return t.trim().split("\n")[0];
  const parts = [...t.matchAll(/<S S="Error">([^<]*)<\/S>/g)].map((m) => m[1].replace(/_x000D__x000A_/g, " "));
  return parts.join("").replace(/\s+/g, " ").trim().slice(0, 300) || "unknown error";
}

export const pasteScript = () => Buffer.from(PS, "utf16le").toString("base64");

export function pasteWin32({ app, images, text, keys = [] }, { run = execFile } = {}) {
  const env = { ...process.env, OSD_PASTE_ARGS: JSON.stringify({ app, images, text, keys: keys.map(winKeys), settleMs: 1200 }) };
  const args = ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", pasteScript()];
  return new Promise((ok, fail) => run("powershell.exe", args, { env, timeout: 60000, windowsHide: true, maxBuffer: 1 << 20 }, (e, out, err) => {
    if (e) {
      const msg = psError(err) || e.message;
      const lost = /front-lost:(\d*):/.exec(msg);
      return fail(new Error(lost ? `another window took the front; the paste into ${app} stopped` : `paste into ${app}: ${msg}`));
    }
    try { ok(JSON.parse(String(out).trim().split("\n").pop())); } catch { fail(new Error(`paste into ${app}: unreadable answer ${String(out).slice(0, 200)}`)); }
  }));
}
