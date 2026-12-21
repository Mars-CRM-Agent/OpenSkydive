// macOS long shot: the window under the pointer is captured with `screencapture`, scrolled down with the
// scroll wheel where the pointer is, and captured again until the page stops moving or `pages` frames are
// taken; stitch.js joins the frames. The window is not brought forward and the pointer does not move:
// a scroll-wheel event goes to the window under the pointer, as the user's own wheel would. At the end
// the page is scrolled back to where it was.
import { execFile } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { readBmp, stitch } from "./stitch.js";
import { encodePng } from "../executor/native/png.js";
import { remarkDarwin } from "./shoot-darwin.js";

const run = (file, args, timeout = 15000) => new Promise((ok, fail) =>
  execFile(file, args, { timeout, maxBuffer: 1 << 20 }, (e, out, err) => (e ? fail(new Error(`${file.split("/").pop()}: ${String(err || e.message).trim()}`)) : ok(String(out).trim()))));
const jxa = (src, arg) => run("/usr/bin/osascript", ["-l", "JavaScript", "-e", src, JSON.stringify(arg)]);

// The pointer (when x/y are not given), the frontmost normal window under it (OpenSkydive's own
// overlays skipped) and the backing scale of its display.
const WINDOW = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run(argv) {
  const a = JSON.parse(argv[0]);
  const screens = ObjC.unwrap($.NSScreen.screens), mainH = screens[0].frame.size.height;
  let x = a.x, y = a.y;
  if (x == null || y == null) { const l = $.NSEvent.mouseLocation; x = l.x; y = mainH - l.y; }
  let scale = 1;
  for (const s of screens) { const f = s.frame, top = mainH - (f.origin.y + f.size.height);
    if (x >= f.origin.x && x < f.origin.x + f.size.width && y >= top && y < top + f.size.height) { scale = s.backingScaleFactor; break; } }
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0)));
  for (const w of list) {
    const b = w.kCGWindowBounds; if (!b || w.kCGWindowLayer !== 0 || w.kCGWindowAlpha === 0) continue;
    if (/^OpenSkydive/.test(w.kCGWindowOwnerName || '')) continue;
    if (x >= b.X && x < b.X + b.Width && y >= b.Y && y < b.Y + b.Height)
      return JSON.stringify({ x, y, scale, window: { x: b.X, y: b.Y, width: b.Width, height: b.Height }, app: w.kCGWindowOwnerName || '', title: w.kCGWindowName || '' });
  }
  return JSON.stringify({ x, y, scale, window: null });
}`;

// Scroll-wheel events at the pointer: dy points down (positive scrolls the page down), in pixels,
// sent in steps so apps with smooth scrolling follow. Built field by field: the variadic
// CGEventCreateScrollWheelEvent cannot be called from JXA.
const SCROLL = `ObjC.import('CoreGraphics');
function run(argv) {
  const a = JSON.parse(argv[0]), steps = Math.max(1, Math.ceil(Math.abs(a.dy) / 40)), per = Math.round(a.dy / steps);
  for (let i = 0; i < steps; i++) {
    const e = $.CGEventCreate(null);
    $.CGEventSetType(e, 22);
    $.CGEventSetIntegerValueField(e, 88, 1);        // kCGScrollWheelEventIsContinuous
    $.CGEventSetIntegerValueField(e, 96, -per);     // kCGScrollWheelEventPointDeltaAxis1
    $.CGEventSetIntegerValueField(e, 11, -Math.sign(per) * 2); // kCGScrollWheelEventDeltaAxis1: lines, what apps read first
    $.CGEventPost(0, e);
    delay(0.012);
  }
  return 'ok';
}`;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// One long shot: {x, y, n, caption, pages} -> files in `paths` (shot, marked, closeup), like shootDarwin.
// The ring goes where the pointer was in the first frame.
export async function longShotDarwin({ x = null, y = null, n = 1, caption = "", pages = 8, radius = 46, close = [560, 340], onGrab, settleMs = 650 }, paths,
  { win = (a) => jxa(WINDOW, a).then(JSON.parse), scroll = (dy) => jxa(SCROLL, { dy }), grab = grabBmp } = {}) {
  const where = await win({ x, y });
  if (!where.window) throw new Error("no window under the pointer to take a long shot of");
  const w = where.window, scale = where.scale || 1;
  const step = Math.max(80, Math.round(w.height * 0.6));
  const frames = [await grab(w, paths.shot)];
  let moved = 0;
  for (let k = 1; k < Math.max(1, Math.min(12, pages)); k++) {
    await scroll(step); moved += step;
    await sleep(settleMs);
    frames.push(await grab(w, paths.shot));
    if (frames.at(-1).data.equals(frames.at(-2).data)) break;
  }
  await scroll(-moved).catch(() => {}); // back to where the page was
  onGrab?.();
  const keep = process.env.OPENSKYDIVE_LONG_FRAMES; // debugging: the raw frames as PNGs in this folder
  if (keep) frames.forEach((f, i) => writeFileSync(`${keep}/frame-${Date.now()}-${i}.png`, encodePng(toRgba(f))));
  const img = stitch(frames, { skipRight: Math.round(18 * scale) });
  writeFileSync(paths.shot, encodePng(toRgba(img)));
  const px = Math.round((where.x - w.x) * scale), py = Math.round((where.y - w.y) * scale);
  const size = await remarkDarwin({ n, caption, radius, close, px, py, scale }, paths);
  return { x: Math.round(where.x), y: Math.round(where.y), px, py, scale, display: w, long: { frames: img.frames, app: where.app, title: where.title }, ...size };
}

// BGRA rows (BMP order) -> RGBA, for the PNG encoder.
function toRgba({ width, height, data }) {
  const out = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i += 4) { out[i] = data[i + 2]; out[i + 1] = data[i + 1]; out[i + 2] = data[i]; out[i + 3] = 255; }
  return { width, height, data: out };
}

// The window's rectangle as a 32-bit BMP, read back as pixels.
async function grabBmp(w, near) {
  const file = `${near}.frame.bmp`;
  await run("/usr/sbin/screencapture", ["-x", "-t", "bmp", "-R", `${w.x},${w.y},${w.width},${w.height}`, file]);
  try { return readBmp(readFileSync(file)); } finally { rmSync(file, { force: true }); }
}
