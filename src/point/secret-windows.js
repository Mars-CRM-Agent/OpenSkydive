// A look (look.js) or a point shot (shoot.js) is a picture of the whole display, so a password manager's window that shows on it is painted
// black before anything reads or keeps the picture: the planner, the OCR, the ink grid and the Points folder all get the painted
// one. guarded() wraps the platform capture, so every look and shot passes here. The windows are listed before and after the capture; when
// what shows of a password manager changed in between, the capture is taken again, and when the windows cannot be
// listed or painted there is no picture at all, only an error.
// A window hides a password manager behind it only when it is surely opaque. Overlays (OpenSkydive's own drawing
// layer covers the display and is clear), layered windows and terminals (often see-through) never count, so the
// worst mistake is too much black.
import { decodePng, encodePng } from "../executor/native/png.js";
import { knownHighRisk } from "../executor/highrisk.js";
import { jxa } from "../osa/pool.js";
import { Worker } from "node:worker_threads";

const CELL = 8, TRIES = 3, BLACK = 0, CORNER = 32; // rounded corners show what is behind them
// Password managers beyond the ones highrisk.js keeps from being controlled.
const MORE = /^(?:lastpass|enpass|proton ?pass|nordpass|roboform|strongbox|keeper(?: password manager| desktop)?|macpass|buttercup|secrets|1password.*|bitwarden|dashlane|keepass\w*|keeweb|passwords|keychain access)(?:\.exe)?$/i;
const SEE_THROUGH = /ghostty|iterm|terminal|warp|alacritty|kitty|wezterm|hyper|tabby/i;
const LAYERED = 0x80000, CLICK_THROUGH = 0x20;

// A Store app's window belongs to the shared frame host: its title names the app.
const namesOf = (w) => [w.app, w.owner, /^applicationframehost$/i.test(w.owner ?? "") ? w.title : null].filter(Boolean).map(String);
/** Is this window a password manager's? A window whose program is unknown counts as one. */
export const isSecret = (w) => { const n = namesOf(w); return !n.length || n.some((s) => knownHighRisk(s)?.kind === "password" || MORE.test(s.trim())); };
const shown = (w) => !w.cloak && w.width > 0 && w.height > 0 && w.alpha !== 0;
const opaque = (w) => (w.layer ?? 0) === 0 && (w.alpha ?? 1) >= 1 && !((w.ex ?? 0) & (LAYERED | CLICK_THROUGH)) && !namesOf(w).some((n) => /openskydive/i.test(n) || SEE_THROUGH.test(n));

/** What shows of password managers on a display: rectangles in screen coordinates. windows: front first. */
export function secretRects(windows, d) {
  if (!windows.some((w) => shown(w) && isSecret(w))) return [];
  const cols = Math.ceil(d.width / CELL), rows = Math.ceil(d.height / CELL), hide = new Uint8Array(cols * rows);
  for (let i = windows.length - 1; i >= 0; i--) { // back to front, as the screen is drawn
    const w = windows[i];
    if (!shown(w)) continue;
    const secret = isSecret(w);
    if (!secret && !opaque(w)) continue;
    // A password manager takes every cell it touches, an opaque window only the cells it covers whole, corners not.
    const lo = secret ? Math.floor : Math.ceil, hi = secret ? Math.ceil : Math.floor;
    const r1 = Math.min(rows, hi((w.y + w.height - d.y) / CELL)), c1 = Math.min(cols, hi((w.x + w.width - d.x) / CELL));
    const inX = (x) => x >= w.x + CORNER && x <= w.x + w.width - CORNER, inY = (y) => y >= w.y + CORNER && y <= w.y + w.height - CORNER;
    for (let r = Math.max(0, lo((w.y - d.y) / CELL)); r < r1; r++) for (let c = Math.max(0, lo((w.x - d.x) / CELL)); c < c1; c++) {
      if (secret) hide[r * cols + c] = 1;
      else if ((inX(d.x + c * CELL) && inX(d.x + (c + 1) * CELL)) || (inY(d.y + r * CELL) && inY(d.y + (r + 1) * CELL))) hide[r * cols + c] = 0;
    }
  }
  const out = [];
  for (let r = 0; r < rows; r++) for (let c = 0, from = -1; c <= cols; c++) {
    const on = c < cols && hide[r * cols + c];
    if (on && from < 0) from = c;
    if (!on && from >= 0) { out.push({ x: d.x + from * CELL, y: d.y + r * CELL, width: (c - from) * CELL, height: CELL }); from = -1; }
  }
  return out;
}

/** The display's picture with those rectangles black. */
export function paintOver(png, rects, d, level) {
  const img = decodePng(png), kx = img.width / d.width, ky = img.height / d.height;
  for (const r of rects) {
    // One pixel more on each side: scaling the capture mixes neighbouring pixels.
    const x0 = Math.max(0, Math.floor((r.x - d.x) * kx) - 1), x1 = Math.min(img.width, Math.ceil((r.x + r.width - d.x) * kx) + 1);
    const y0 = Math.max(0, Math.floor((r.y - d.y) * ky) - 1), y1 = Math.min(img.height, Math.ceil((r.y + r.height - d.y) * ky) + 1);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * img.width + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = BLACK; img.data[i + 3] = 255; }
  }
  return encodePng(img, level);
}

/** paintOver on a thread of its own, for a picture at the display's full size (paint-worker.js). */
export const paintAside = (png, rects, display) => new Promise((ok, fail) => {
  const w = new Worker(new URL("./paint-worker.js", import.meta.url), { workerData: { png, rects, display } });
  w.once("message", (out) => ok(Buffer.from(out)));
  w.once("error", fail);
  w.once("exit", () => fail(new Error("the painter ended without a picture"))); // no effect after the picture
});

const untitled = (w) => (w && isSecret(w) ? { ...w, title: "" } : w);

/**
 * The capture `take` with password managers painted out. list(shot) answers {before, after}: the display's windows
 * front first on both sides of that capture; begin() runs before it (macOS lists there).
 */
export function guarded(take, { begin = async () => null, list, paint = paintOver }) {
  return async (options) => {
    for (let n = 1; n <= TRIES; n++) {
      let first, shot, seen;
      try { first = await begin(); } catch (e) { throw unsafe(e); }
      shot = await take(options);
      try { seen = await list(shot, first); } catch (e) { throw unsafe(e); }
      // A display always has some window or desktop; an empty or missing list means it could not be read.
      if (![seen?.before, seen?.after].every((l) => Array.isArray(l) && l.length)) throw unsafe(new Error("the list of windows is empty"));
      const a = secretRects(seen.before, shot.display), b = secretRects(seen.after, shot.display);
      if (JSON.stringify(a) !== JSON.stringify(b)) continue;
      let png = shot.png;
      let full = shot.full;
      if (a.length) try { png = await paint(shot.png, a, shot.display); if (full) full = await paint(full, a, shot.display); } catch (e) { throw unsafe(e); }
      const { windowsAfter, ...rest } = shot;
      return { ...rest, png, ...(full && { full }), window: untitled(shot.window), ...(shot.windows && { windows: shot.windows.map(untitled) }), ...(Array.isArray(windowsAfter) && { windowsAfter: windowsAfter.map(untitled) }), hidden: a.length > 0 };
    }
    throw unsafe(new Error("a password manager's window kept moving"));
  };
}
const unsafe = (e) => new Error(`no picture was taken, because password managers on the screen could not be hidden: ${e.message}`);

const WINDOWS = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run() {
  const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0))) || [], ids = {};
  return JSON.stringify(all.map((w) => {
    const pid = w.kCGWindowOwnerPID, b = w.kCGWindowBounds;
    if (!(pid in ids)) { const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid); ids[pid] = a && !a.isNil() && a.bundleIdentifier && !a.bundleIdentifier.isNil() ? String(ObjC.unwrap(a.bundleIdentifier)) : ''; }
    return { app: ids[pid], owner: w.kCGWindowOwnerName || '', x: b.X, y: b.Y, width: b.Width, height: b.Height, layer: w.kCGWindowLayer, alpha: w.kCGWindowAlpha ?? 1 };
  }));
}`;
export const macWindows = async () => JSON.parse(await jxa(WINDOWS, [], { timeout: 5000 }));
export const guardDarwin = (take, windows = macWindows, paint = paintOver) => guarded(take, { paint, begin: windows, list: async (_shot, before) => ({ before, after: await windows() }) });
/** Windows lists them in the capture's own script, just before and just after it (look-win32.js). */
export const guardWin32 = (take, paint = paintOver) => guarded(take, { paint, list: async (shot) => ({ before: shot.windows, after: shot.windowsAfter }) });
