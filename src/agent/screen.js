// What is on screen when a run starts, as one line before the user's words: the titled windows
// on screen, front first. A request such as "Play 2048" means the game the user has open; without
// this line the planner cannot see it and opens a website in another browser instead. Names and
// window titles only (no pixels); OpenSkydive's own windows and small panels are left out.
import { jxa } from "../osa/pool.js";
import { platform } from "../platform/index.js";

const MAX = 8;
const JXA = `ObjC.import('CoreGraphics');
function run() {
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || [];
  return JSON.stringify(list.filter((w) => w.kCGWindowLayer === 0 && w.kCGWindowBounds.Width > 200 && w.kCGWindowBounds.Height > 150)
    .map((w) => ({ app: w.kCGWindowOwnerName || '', title: w.kCGWindowName || '' })));
}`;

export async function screenWindows({ client, os = platform.name } = {}) {
  if (os !== "darwin" && os !== "win32") return [];
  if (typeof client?.call === "function") {
    try {
      const r = await client.call("windows", {}, { timeoutMs: os === "win32" ? 3000 : 1500, launch: os === "win32" });
      if (Array.isArray(r?.windows)) return r.windows;
    } catch { /* helper not running or older build: fall back to JXA on macOS */ }
  }
  if (os !== "darwin") return [];
  try { return JSON.parse(await jxa(JXA, [], { timeout: 3000 })); } catch { return []; }
}

const clean = (s, n) => String(s).replace(/\s+/g, " ").trim().slice(0, n);

// "[Screen: ...]" or "" when nothing is known.
export function screenLine(wins) {
  const seen = new Set();
  const parts = [];
  for (const w of wins) {
    if (!w.app || /openskydive/i.test(w.app)) continue;
    const s = w.title ? `${clean(w.app, 40)} "${clean(w.title, 80).replace(/"/g, "'")}"` : clean(w.app, 40);
    if (seen.has(s)) continue;
    seen.add(s);
    parts.push(s);
    if (parts.length >= MAX) break;
  }
  return parts.length ? `[Screen: windows on screen, front first: ${parts.join("; ")}]` : "";
}

export const describeScreen = async (opts) => screenLine(await screenWindows(opts));
