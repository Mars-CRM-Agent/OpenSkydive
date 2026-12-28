// The titled windows of an app, for apps whose content cannot be read or captured (WeChat 4.x sets
// its windows' sharing type to none, and its AX tree is empty). A WeChat chat opened as its own
// window (double-click in the chat list) is titled with the chat's name, so act {window: title}
// can aim keys and text at one chat without a screenshot (frontplan.js). Windows: wintitles-win.js.
import { resolveBundleId } from "./executor/app-id.js";
import { jxa } from "./osa/pool.js";
import { platform } from "./platform/index.js";
import { appWindowsWin, topWindowIdWin } from "./wintitles-win.js";

const JXA = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run(argv) {
  const want = argv[0].toLowerCase(); const pids = [];
  const all = $.NSWorkspace.sharedWorkspace.runningApplications;
  for (let i = 0; i < all.count; i++) { const a = all.objectAtIndex(i); if ((ObjC.unwrap(a.bundleIdentifier) || '').toLowerCase() === want || (ObjC.unwrap(a.localizedName) || '').toLowerCase() === want) pids.push(a.processIdentifier); }
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, 0))) || [];
  return JSON.stringify(list.filter((w) => pids.includes(w.kCGWindowOwnerPID) && w.kCGWindowLayer === 0 && w.kCGWindowName && w.kCGWindowBounds.Width > 200 && w.kCGWindowBounds.Height > 200)
    .map((w) => ({ id: w.kCGWindowNumber, title: w.kCGWindowName, onscreen: !!w.kCGWindowIsOnscreen, capturable: w.kCGWindowSharingState !== 0, x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, width: w.kCGWindowBounds.Width, height: w.kCGWindowBounds.Height })));
}`;

// [{id, title, onscreen, capturable, x, y, width, height}] for `app` (bundle id or name); [] elsewhere.
// `drv`: the foreground session's PowerShell process on Windows.
export async function appWindows(app, drv) {
  if (platform.name === "win32") return appWindowsWin(app, drv);
  if (platform.name !== "darwin") return [];
  const name = (await resolveBundleId(app)) ?? String(app).split("/").filter(Boolean).pop().replace(/\.app$/i, "");
  try { return JSON.parse(await jxa(JXA, [name], { timeout: 5000 })); } catch { return []; }
}

// Whether the app keeps any on-screen window out of screen captures.
export const capturesBlocked = (wins) => wins.some((w) => w.onscreen && !w.capturable);

// The main window of a chat app holds whichever chat was opened last: a title that is only the app's
// name never aims at one chat.
export const isMainTitle = (title) => /^(weixin|wechat|微信)( \(\d+\))?$/i.test(String(title).trim());

// On-screen windows come front to back, so the first one of the process is the one its keys reach.
const TOP = `ObjC.import('CoreGraphics');
function run(argv) {
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || [];
  const w = list.find((v) => v.kCGWindowOwnerPID === Number(argv[0]) && v.kCGWindowLayer === 0 && v.kCGWindowAlpha > 0 && v.kCGWindowBounds.Width > 200 && v.kCGWindowBounds.Height > 200);
  return String(w ? w.kCGWindowNumber : 0);
}`;

// The id of the process's topmost window, or 0 when there is none or it cannot be read.
export async function topWindowId(pid, drv) {
  if (platform.name === "win32") return topWindowIdWin(pid, drv);
  try { return Number(await jxa(TOP, [String(pid)], { timeout: 5000 })) || 0; } catch { return 0; }
}

// One line per on-screen titled window, for observe.
export function describeWindows(app, wins) {
  const shown = wins.filter((w) => w.onscreen);
  if (!shown.length) return "";
  return `Windows of ${app} (act {window: "<title>"} sends text and keys to that window; a chat opened as its own window is titled with the chat's name):\n` +
    shown.map((w) => `- ${JSON.stringify(w.title)}${w.capturable ? "" : " (the app blocks screenshots of it)"}`).join("\n");
}
