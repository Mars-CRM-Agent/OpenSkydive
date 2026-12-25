// macOS point shot: the display under the pointer with `screencapture` (Screen Recording of the app
// that hosts the service), then the ring, its number and the words drawn with AppKit in osascript,
// so Chinese captions render with the system fonts. Nothing moves, nothing comes to the front.
// Points are global screen points with a top-left origin on the main display (PointerContext.swift).
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jxa as osaJxa } from "../osa/pool.js";

const run = (file, args, timeout = 10000) => new Promise((ok, fail) =>
  execFile(file, args, { timeout, maxBuffer: 1 << 20 }, (e, out, err) => (e ? fail(new Error(`${file.split("/").pop()}: ${String(err || e.message).trim()}`)) : ok(String(out).trim()))));

// The AppKit drawing runs in the service's resident osascript worker (src/osa/pool.js).
const jxa = (src, arg) => osaJxa(src, [JSON.stringify(arg)], { timeout: 10000 }).catch((e) => { throw new Error(`osascript: ${e.message}`); });

// Where the pointer is (when x/y are not given) and the frame of the display that holds it.
const WHERE = `ObjC.import('AppKit');
function run(argv) {
  const a = JSON.parse(argv[0]);
  const screens = ObjC.unwrap($.NSScreen.screens);
  const mainH = screens[0].frame.size.height;
  let x = a.x, y = a.y;
  if (x == null || y == null) { const l = $.NSEvent.mouseLocation; x = l.x; y = mainH - l.y; }
  let pick = screens[0];
  for (const s of screens) {
    const f = s.frame, top = mainH - (f.origin.y + f.size.height);
    if (x >= f.origin.x && x < f.origin.x + f.size.width && y >= top && y < top + f.size.height) { pick = s; break; }
  }
  const f = pick.frame;
  return JSON.stringify({ x, y, display: { x: f.origin.x, y: mainH - (f.origin.y + f.size.height), width: f.size.width, height: f.size.height }, scale: pick.backingScaleFactor });
}`;

// Draws on the captured display: ring at (px, py) in image pixels, the mark number, and a caption bar.
const MARK = `ObjC.import('AppKit');
function color(h, a) { return $.NSColor.colorWithSRGBRedGreenBlueAlpha(((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255, a); }
function text(s, size, bold, col) {
  const font = bold ? $.NSFont.boldSystemFontOfSize(size) : $.NSFont.systemFontOfSize(size);
  const attrs = $.NSDictionary.dictionaryWithObjectsForKeys($([font, col]), $([$.NSFontAttributeName, $.NSForegroundColorAttributeName]));
  const str = $.NSString.alloc.initWithUTF8String(s);
  return { str, attrs, size: str.sizeWithAttributes(attrs) };
}
function canvas(W, H) {
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, W, H, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0);
  rep.setSize($.NSMakeSize(W, H));
  return rep;
}
function save(rep, path) { rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(path, true); }
function run(argv) {
  const a = JSON.parse(argv[0]);
  const src = $.NSImage.alloc.initWithContentsOfFile(a.shot);
  const reps = ObjC.unwrap(src.representations);
  const W = reps[0].pixelsWide, H = reps[0].pixelsHigh, s = a.scale || 1;
  src.setSize($.NSMakeSize(W, H));
  const rep = canvas(W, H);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  src.drawInRect($.NSMakeRect(0, 0, W, H));
  const r = a.radius * s, cx = a.px, cy = H - a.py;
  const ring = $.NSBezierPath.bezierPathWithOvalInRect($.NSMakeRect(cx - r, cy - r, 2 * r, 2 * r));
  color(0xffffff, 0.9).setStroke; ring.setLineWidth(9 * s); ring.stroke;
  color(0xff3b30, 1).setStroke; ring.setLineWidth(5 * s); ring.stroke;
  const b = 15 * s, bx = cx + r * 0.72, by = cy + r * 0.72;
  color(0xff3b30, 1).setFill; $.NSBezierPath.bezierPathWithOvalInRect($.NSMakeRect(bx - b, by - b, 2 * b, 2 * b)).fill;
  const num = text(String(a.n), 17 * s, true, color(0xffffff, 1));
  num.str.drawAtPointWithAttributes($.NSMakePoint(bx - num.size.width / 2, by - num.size.height / 2), num.attrs);
  $.NSGraphicsContext.currentContext.flushGraphics;
  $.NSGraphicsContext.restoreGraphicsState;
  // Close-up: a crop around the ring, before the caption goes on.
  const cw = Math.min(W, Math.round(a.close[0] * s)), ch = Math.min(H, Math.round(a.close[1] * s));
  const ox = Math.max(0, Math.min(W - cw, Math.round(a.px - cw / 2))), oy = Math.max(0, Math.min(H - ch, Math.round(H - a.py - ch / 2)));
  const marked = $.NSImage.alloc.initWithSize($.NSMakeSize(W, H)); marked.addRepresentation(rep);
  const crop = canvas(cw, ch);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(crop));
  marked.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, cw, ch), $.NSMakeRect(ox, oy, cw, ch), 1, 1);
  $.NSGraphicsContext.currentContext.flushGraphics;
  $.NSGraphicsContext.restoreGraphicsState;
  save(crop, a.closeup);
  if (a.caption) {
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
    const t = text(a.caption, 22 * s, false, color(0xffffff, 1));
    const pad = 14 * s, bh = t.size.height + 2 * pad;
    // A band at the bottom centre (bottom-left origin), so the words never cover what the ring points at;
    // above the ring instead when the ring sits in that band.
    const bw = Math.min(W - 16 * s, t.size.width + 2 * pad), left = (W - bw) / 2;
    const top = cy - r < 40 * s + bh ? Math.min(H - bh - 40 * s, cy + r + 16 * s) : 40 * s;
    color(0x1c1c1e, 0.82).setFill;
    $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(left, top, bw, bh), 10 * s, 10 * s).fill;
    t.str.drawInRectWithAttributes($.NSMakeRect(left + pad, top + pad * 0.8, bw - 2 * pad, t.size.height), t.attrs);
    $.NSGraphicsContext.currentContext.flushGraphics;
    $.NSGraphicsContext.restoreGraphicsState;
  }
  save(rep, a.marked);
  return JSON.stringify({ width: W, height: H });
}`;

/** The display that holds {x, y} (points; null: the pointer now) at its full size: {x, y, display, scale, png}. shoot.js
 * paints password managers out of it before a file of the batch exists. */
export async function grabDarwin({ x = null, y = null } = {}) {
  const { display: d, ...where } = JSON.parse(await jxa(WHERE, { x, y })), dir = mkdtempSync(join(tmpdir(), "osd-shot-"));
  try {
    const raw = join(dir, "raw.png");
    await run("/usr/sbin/screencapture", ["-x", "-t", "png", "-R", `${d.x},${d.y},${d.width},${d.height}`, raw], 15000);
    return { x: where.x, y: where.y, display: d, scale: where.scale || 1, png: readFileSync(raw) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** The ring, its number and the words on the shot in paths.shot; returns where it was. */
export async function drawDarwin({ n = 1, caption = "", radius, close }, { x, y, display: d, scale }, paths) {
  const px = Math.round((x - d.x) * scale), py = Math.round((y - d.y) * scale);
  return { x: Math.round(x), y: Math.round(y), px, py, scale, display: d, ...(await remarkDarwin({ n, caption, radius, close, px, py, scale }, paths)) };
}

// Draws a shot again from its raw capture with new words (the caption grew after the shot was taken).
export async function remarkDarwin({ n, caption = "", radius = 46, close = [560, 340], px, py, scale = 1 }, paths) {
  return JSON.parse(await jxa(MARK, { shot: paths.shot, marked: paths.marked, closeup: paths.closeup, px, py, n, caption, radius, close, scale }));
}
