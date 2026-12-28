// macOS look for the screen board (look.js): the frontmost ordinary window (not OpenSkydive's own bar or
// overlay) and the display it is on, captured with `screencapture` and scaled with `sips` to the width the
// planner sees. Coordinates are global screen points, top-left origin on the main display (CoreGraphics).
// Needs Screen Recording of the app hosting the service, like point shots; nothing moves or comes to the front.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jxa } from "../osa/pool.js";

const run = (file, args, timeout = 15000) => new Promise((ok, fail) =>
  execFile(file, args, { timeout, maxBuffer: 1 << 20 }, (e, out, err) => (e ? fail(new Error(`${file.split("/").pop()}: ${String(err || e.message).trim()}`)) : ok(String(out)))));

// The front window (front-to-back order, layer 0, not ours) and its display; the pointer's display without one.
const WHERE = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run(argv) {
  const skip = JSON.parse(argv[0]), at = JSON.parse(argv[1] || "null");
  const screens = ObjC.unwrap($.NSScreen.screens);
  const mainH = screens[0].frame.size.height;
  const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || [];
  const fits = (b) => !at || (Math.abs(b.X - at.x) < 4 && Math.abs(b.Y - at.y) < 4 && Math.abs(b.Width - at.width) < 4 && Math.abs(b.Height - at.height) < 4);
  const w = all.find((w) => fits(w.kCGWindowBounds) && w.kCGWindowLayer === 0 && !skip.includes(w.kCGWindowOwnerName) && w.kCGWindowBounds.Width > 120 && w.kCGWindowBounds.Height > 120 && (w.kCGWindowAlpha ?? 1) > 0.1);
  let x, y;
  if (w) { x = w.kCGWindowBounds.X + w.kCGWindowBounds.Width / 2; y = w.kCGWindowBounds.Y + w.kCGWindowBounds.Height / 2; }
  else if (at) { x = at.x + at.width / 2; y = at.y + at.height / 2; }
  else { const l = $.NSEvent.mouseLocation; x = l.x; y = mainH - l.y; }
  let pick = screens[0];
  for (const s of screens) {
    const f = s.frame, top = mainH - (f.origin.y + f.size.height);
    if (x >= f.origin.x && x < f.origin.x + f.size.width && y >= top && y < top + f.size.height) { pick = s; break; }
  }
  const f = pick.frame;
  // Our own bar, badge and notices: nothing is drawn under them. The layers that show the drawings are as large as a screen.
  const full = (b) => screens.some((s) => b.Width >= s.frame.size.width - 2 && b.Height >= s.frame.size.height * 0.9);
  const rect = (w) => ({ owner: w.kCGWindowOwnerName, x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, width: w.kCGWindowBounds.Width, height: w.kCGWindowBounds.Height });
  const own = all.filter((w) => /^OpenSkydive/.test(w.kCGWindowOwnerName || "") && w.kCGWindowLayer > 0 && (w.kCGWindowAlpha ?? 1) > 0.1 && !full(w.kCGWindowBounds))
    .map(rect);
  // Windows of other apps in front of that window (the list runs front to back): a notice, a dialog. Not the system's own layers.
  const over = (w ? all.slice(0, all.indexOf(w)) : []).filter((o) => !/^OpenSkydive|^Window Server$|^Dock$/.test(o.kCGWindowOwnerName || "") && (o.kCGWindowAlpha ?? 1) > 0.1 && !full(o.kCGWindowBounds)).slice(0, 20).map((o) => ({ ...rect(o), over: true }));
  return JSON.stringify({ windows: [...own, ...over],
    display: { x: f.origin.x, y: mainH - (f.origin.y + f.size.height), width: f.size.width, height: f.size.height }, scale: pick.backingScaleFactor,
    window: w ? { id: w.kCGWindowNumber, pid: w.kCGWindowOwnerPID, owner: w.kCGWindowOwnerName, title: w.kCGWindowName || "", x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, width: w.kCGWindowBounds.Width, height: w.kCGWindowBounds.Height } : null,
  });
}`;

/** {display, dpi: 1, window, png}: png is the display at `width` pixels wide (PNG). frame: look at the window with this
 * screen rectangle, on its display (window null when no window on screen has it). */
export async function lookDarwin({ width = 1600, frame = null, skip = ["OpenSkydive", "OpenSkydiveNative", "Window Server", "Dock"] } = {}) {
  const where = JSON.parse(await jxa(WHERE, [JSON.stringify(skip), JSON.stringify(frame)], { timeout: 8000 }));
  const d = where.display, dir = mkdtempSync(join(tmpdir(), "osd-look-"));
  try {
    const raw = join(dir, "raw.png"), out = join(dir, "look.png");
    await run("/usr/sbin/screencapture", ["-x", "-t", "png", "-R", `${d.x},${d.y},${d.width},${d.height}`, raw]);
    await run("/usr/bin/sips", ["--resampleWidth", String(Math.min(width, Math.round(d.width * (where.scale || 1)))), raw, "--out", out]);
    return { display: d, dpi: 1, window: where.window, windows: where.windows, png: readFileSync(out) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
