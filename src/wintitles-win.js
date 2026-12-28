// The Windows side of wintitles.js: the titled top-level windows of an app and the front window of a
// process, read by the foreground route's PowerShell process (executor/front-session-win.js). A running
// session passes its own driver; otherwise a short-lived one is started for the one call.
import { WinFrontDriver } from "./executor/front-session-win.js";
import { guardedApp } from "./keyguard.js";

// Image names (no .exe) of the processes `app` names. WeChat 4.x runs as Weixin.exe, 3.x as WeChat.exe.
export function imageNames(app) {
  if (guardedApp(app) === "WeChat") return ["Weixin", "WeChat"];
  const base = String(app ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
  return base ? [base.replace(/\.exe$/i, "")] : [];
}

async function withDriver(drv, fn) {
  const own = drv ?? new WinFrontDriver();
  try { return await fn(own); } finally { if (!drv) own.close(); }
}

// [{id: HWND, title, onscreen, capturable, x, y, width, height}], front to back; [] when unreadable.
export async function appWindowsWin(app, drv) {
  const names = imageNames(app);
  if (!names.length) return [];
  try { return (await withDriver(drv, (d) => d.call("windows", { names }))).windows ?? []; } catch { return []; }
}

// The HWND of the process's front window, or 0.
export async function topWindowIdWin(pid, drv) {
  try { return Number((await withDriver(drv, (d) => d.call("top", { pid: Number(pid) }))).id) || 0; } catch { return 0; }
}
