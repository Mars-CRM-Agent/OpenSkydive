// The apps of a Windows PC: every Start menu entry (Get-StartApps) with its shortcut's program, the taskbar's
// pinned shortcuts, and the apps whose windows are open now (win-host.js). Reading the Start menu takes seconds,
// so inventory.js keeps the answer on disk and refreshes it in the background.
import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { winHost } from "./win-host.js";

const INSTALLED = `$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$sh = New-Object -ComObject WScript.Shell; $links = @{}
$dirs = "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs", "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs"
foreach ($f in Get-ChildItem $dirs -Recurse -Filter *.lnk) { $t = $sh.CreateShortcut($f.FullName).TargetPath; if ($t -match '\\.exe$') { $links[$f.BaseName] = $t } }
$pins = @(Get-ChildItem "$env:APPDATA\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar" -Filter *.lnk | ForEach-Object { @{ name = $_.BaseName; path = $sh.CreateShortcut($_.FullName).TargetPath } })
$apps = @(Get-StartApps | ForEach-Object { $p = $links[$_.Name]; if (-not $p -and $_.AppID -match '^[A-Za-z]:\\\\.*\\.exe$') { $p = $_.AppID }; @{ name = $_.Name; aumid = $_.AppID; path = $p } })
@{ apps = $apps; pins = $pins } | ConvertTo-Json -Compress -Depth 4`;

const SKIP = /^(?:卸载|解除安装|uninstall|remove )|(?:uninstall|卸载|readme|帮助|help|website|网站|官网)$/i;
const HOSTS = /^(?:applicationframehost|textinputhost|searchhost|startmenuexperiencehost|shellexperiencehost|lockapp)\.exe$/i;

const run = (script, exec = execFile) => new Promise((ok, fail) => exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
  { timeout: 30000, windowsHide: true, maxBuffer: 8 << 20 }, (e, out) => (e ? fail(e) : ok(String(out)))));

const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const base = (p) => String(p ?? "").split(/[\\/]/).at(-1).toLowerCase();
// Store apps keep an English AppID on a localized system: Microsoft.WindowsCalculator_8wekyb3d8bbwe!App -> Calculator.
const storeName = (aumid) => /^[^!_]+\.(?:Windows)?([A-Za-z]+)_\w+!/.exec(aumid ?? "")?.[1]?.replace(/([a-z])([A-Z])/g, "$1 $2");

/** The package family of a program under WindowsApps, or of a Store AppUserModelID, lower case; "" for any other. Windows
 *  Terminal's window names no AppUserModelID, so only its package says it is the Start menu's "终端". */
export function familyOf({ path = "", aumid = "" } = {}) {
  const dir = /\\WindowsApps\\([^\\_]+)_[^\\]*_([a-z0-9]{13})\\/i.exec(path ?? "");
  return (dir ? `${dir[1]}_${dir[2]}` : /^([^!]+)!/.exec(aumid ?? "")?.[1] ?? "").toLowerCase();
}

/** Start menu entries as inventory entries. A program opens by path, a Store app by its AppUserModelID. */
export async function installedWin(exec) {
  const v = JSON.parse(await run(INSTALLED, exec));
  if (!list(v.apps).length) throw new Error("the Start menu gave no apps"); // right after sign-in: no list, rather than an empty one
  const pinned = new Set(list(v.pins).map((p) => base(p.path)).filter(Boolean));
  const names = new Set(list(v.pins).map((p) => String(p.name).toLowerCase()));
  return list(v.apps).filter((a) => a?.name && !SKIP.test(a.name) && !/^https?:/i.test(a.aumid ?? "")).map((a) => {
    const store = /!/.test(a.aumid ?? "");
    return { id: store ? a.aumid : a.path || a.aumid, name: a.name, names: [a.name, storeName(a.aumid)].filter(Boolean), path: a.path || "", image: base(a.path), aumid: a.aumid,
      dock: names.has(a.name.toLowerCase()) || (!!a.path && pinned.has(base(a.path))) };
  });
}

const MENUS = () => [process.env.APPDATA, process.env.ProgramData].filter(Boolean).map((d) => join(d, "Microsoft", "Windows", "Start Menu", "Programs"));
const NEW_LINK_MS = 3600_000;
/** Start menu shortcuts of the last hour that `known` lacks, as entries. Get-StartApps lists a new one about 5 s late and
 *  takes 2-5 s; its file is there at once. Older links it leaves out are second names of system tools. */
export async function newLinksWin(known, { dirs = MENUS(), host = winHost(), now = Date.now() } = {}) {
  const has = new Set((known ?? []).flatMap((a) => [a.name, a.path]).filter(Boolean).map((s) => s.toLowerCase())), out = [];
  for (const dir of dirs) for (const f of await readdir(dir, { recursive: true }).catch(() => [])) {
    const name = f.split(/[\\/]/).at(-1).replace(/\.lnk$/i, "");
    if (!/\.lnk$/i.test(f) || SKIP.test(name) || has.has(name.toLowerCase())) continue;
    const file = join(dir, f), made = (await stat(file).catch(() => null))?.birthtimeMs ?? 0;
    if (now - made > NEW_LINK_MS) continue;
    const path = (await host.ask(`link ${Buffer.from(file).toString("base64")}`)).path ?? "";
    if (/\.exe$/i.test(path) && !has.has(path.toLowerCase())) out.push({ id: path, name, names: [name], path, image: base(path), aumid: "", dock: false });
  }
  return out;
}

/** What runs now: {apps: [{id, name, image, path, aumid, windows}], front: id | null, screens, windows}. */
export async function runningWin(host = winHost()) {
  const v = await host.ask("list");
  const windows = list(v.windows).filter((w) => !(w.cloaked && w.aumid && HOSTS.test(w.image) && !w.min) || w.id === v.front);
  const apps = new Map();
  for (const w of windows) {
    const store = /!/.test(w.aumid ?? "") && (HOSTS.test(w.image) || /\\WindowsApps\\/i.test(w.path ?? ""));
    if (!store && HOSTS.test(w.image)) continue;
    if (/^program manager$/i.test(w.title) && /^explorer\.exe$/i.test(w.image)) continue; // the desktop itself
    const id = store ? w.aumid : w.image;
    const key = id.toLowerCase();
    const e = apps.get(key) ?? { id, name: store ? w.title : w.desc || w.image.replace(/\.exe$/i, ""), image: store ? "" : w.image.toLowerCase(), path: w.path ?? "", aumid: w.aumid ?? "", pid: w.pid, windows: [] };
    e.windows.push(w);
    w.app = id;
    apps.set(key, e);
  }
  const front = windows.find((w) => w.id === v.front)?.app ?? null;
  return { apps: [...apps.values()].map((a) => ({ ...a, hidden: a.windows.every((w) => w.min || w.cloaked) })), front, screens: list(v.screens), windows };
}
