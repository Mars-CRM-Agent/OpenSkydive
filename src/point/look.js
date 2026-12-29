// A look for the screen board (docs/screen-board.md): the display the user's front window is on, as one picture
// the planner reads (the paper, the page, the empty desktop beside it), plus what the service needs to place
// items: the display's frame in screen coordinates, the front window (the drawings' anchor) and a coarse grid of
// which cells hold print. From the grid come the empty areas named to the planner and the placement check
// (check.js). Platform capture: look-darwin.js, look-win32.js. OPENSKYDIVE_LOOK_FILE (a PNG, with
// OPENSKYDIVE_LOOK_DISPLAY "x,y,width,height") stands in for the screen in offline runs (bench/board).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePng, encodePng, resize } from "../executor/native/png.js";
import { encodeShot } from "../agent/shots.js";
import { lookDarwin } from "./look-darwin.js";
import { lookWin32 } from "./look-win32.js";
import { ocrDarwin } from "./ocr-darwin.js";
import { ocrWin32 } from "./ocr-win32.js";
import { tmpdir } from "node:os";
import { otherWindows, overRects, ownRects, withoutOwnWords } from "./own-windows.js";
import { signature } from "./motion.js";
import { guardDarwin, guardWin32 } from "./secret-windows.js";

export const LOOK_WIDTH = 1600, CELL = 10;
let latest = null;
export const latestLook = (maxAgeMs = 30 * 60 * 1000) => (latest && Date.now() - latest.at < maxAgeMs ? latest : null);
export const forgetLook = () => { latest = null; };

function fileLook({ width: w = LOOK_WIDTH } = {}) {
  const full = decodePng(readFileSync(process.env.OPENSKYDIVE_LOOK_FILE));
  const [x, y, width, height] = (process.env.OPENSKYDIVE_LOOK_DISPLAY ?? "").split(",").map(Number);
  const display = Number.isFinite(width) ? { x, y, width, height } : { x: 0, y: 0, width: full.width / 2, height: full.height / 2 };
  const png = encodePng(full.width > w ? resize(full, w) : full);
  return { display, dpi: 1, window: null, png };
}

// The words on the picture (snap.js), read while the planner thinks; none in unit tests, which pass their own.
export const platformOcr = (os = process.platform) => (process.env.NODE_TEST_CONTEXT ? null : os === "darwin" ? ocrDarwin : os === "win32" ? ocrWin32 : null);

// Unit tests (node --test) never capture the real screen: they pass their own take. Password managers are painted out (secret-windows.js).
export const platformLook = (os = process.platform) => (process.env.OPENSKYDIVE_LOOK_FILE ? fileLook : process.env.NODE_TEST_CONTEXT ? null
  : os === "darwin" ? guardDarwin(lookDarwin) : os === "win32" ? guardWin32(lookWin32) : null);

/** Grid of the picture: cells of CELL pixels, 1 where the cell is not one flat colour (print, lines, photos); inkY: the mean
 * picture row of a cell's print, its dark pixels, or its light ones on dark paper (where a blank's underline runs); inkH: how
 * many rows they span (a rule is 1-3, a letter more); inkL / inkR: the first and last column of them in the cell (a blank's rule ends
 * there, not at the cell's edge: "55" was centred over the rule and the "°" after it, Mac m25 2026-12-25). edge: the page window's bottom edge {y, x0, x1} in picture pixels; its frame and what lies
 * below it in the same row of cells are left out there, so a blank just above the edge still reads as a thin rule. */
export function inkGrid(img, cell = CELL, edge = null) {
  const cols = Math.ceil(img.width / cell), rows = Math.ceil(img.height / cell), ink = new Uint8Array(cols * rows), lum = new Float32Array(cols * rows), inkY = new Float32Array(cols * rows), inkH = new Uint8Array(cols * rows), inkL = new Uint8Array(cols * rows), inkR = new Uint8Array(cols * rows);
  const d = img.data, low = new Float32Array(cols * rows), high = new Float32Array(cols * rows);
  const bottom = (r, c) => Math.min(img.height, (r + 1) * cell, edge && c * cell >= edge.x0 && (c + 1) * cell <= edge.x1 && r * cell < edge.y && (r + 1) * cell > edge.y ? edge.y : Infinity);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let lo = 255, hi = 0, sum = 0, n = 0;
    const y1 = bottom(r, c);
    for (let y = r * cell; y < y1; y++) for (let x = c * cell; x < Math.min(img.width, (c + 1) * cell); x++) {
      const i = (y * img.width + x) * 4, l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      if (l < lo) lo = l; if (l > hi) hi = l; sum += l; n++;
    }
    ink[r * cols + c] = hi - lo > 28 ? 1 : 0;
    lum[r * cols + c] = n ? sum / n : 0;
    low[r * cols + c] = lo; high[r * cols + c] = hi;
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (ink[r * cols + c]) {
      let ys = 0, k = 0, top = Infinity, end = -1, left = Infinity, right = -1;
      const lo = low[r * cols + c], hi = high[r * cols + c], mid = (hi + lo) / 2, y1 = bottom(r, c), light = paperAt({ cols, rows, ink, lum }, r, c) < mid;
      for (let y = r * cell; y < y1; y++) for (let x = c * cell; x < Math.min(img.width, (c + 1) * cell); x++) {
        const i = (y * img.width + x) * 4;
        if (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2] < mid !== light) { ys += y; k++; if (y < top) top = y; end = y; if (x < left) left = x; if (x > right) right = x; }
      }
      inkY[r * cols + c] = k ? ys / k : r * cell + cell / 2;
      inkH[r * cols + c] = k ? Math.min(255, end - top + 1) : 0;
      if (k) { inkL[r * cols + c] = left - c * cell; inkR[r * cols + c] = right - c * cell; }
    }
  }
  return { cols, rows, cell, ink, lum, inkY, inkH, inkL, inkR };
}

// The paper a cell with print stands on: the middle tone of the nearest flat cells left, right, above and below. On a dark
// page the print is the lighter part; taking the dark part for it, no blank was found there and the answers stood under
// their lines (macOS, 2026-12-26). White when there is none near.
function paperAt({ cols, rows, ink, lum }, r, c) {
  const near = [];
  for (const [dr, dc] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) for (let n = 1; n <= 40; n++) {
    const y = r + dr * n, x = c + dc * n;
    if (y < 0 || y >= rows || x < 0 || x >= cols) break;
    if (!ink[y * cols + x]) { near.push(lum[y * cols + x]); break; }
  }
  near.sort((a, b) => b - a);
  return near.length ? near[(near.length - 1) >> 1] : 255; // of two, the lighter: an edge reads as it does on white
}

/** Up to `max` large empty rectangles of the grid, biggest first, in picture pixels. */
export function emptyAreas(grid, { max = 5, minW = 150, minH = 90 } = {}) {
  const { cols, rows, cell } = grid, used = Uint8Array.from(grid.ink), out = [];
  for (let k = 0; k < max; k++) {
    const h = new Int32Array(cols);
    let best = null;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) h[c] = used[r * cols + c] ? 0 : h[c] + 1;
      const st = [];
      for (let c = 0; c <= cols; c++) {
        const v = c < cols ? h[c] : 0;
        let start = c;
        while (st.length && st.at(-1)[1] >= v) {
          const [s, hv] = st.pop();
          const area = hv * (c - s);
          if (!best || area > best.area) best = { area, c0: s, c1: c, r1: r + 1, r0: r + 1 - hv };
          start = s;
        }
        st.push([start, v]);
      }
    }
    if (!best || (best.c1 - best.c0) * cell < minW || (best.r1 - best.r0) * cell < minH) break;
    out.push({ x: best.c0 * cell, y: best.r0 * cell, w: (best.c1 - best.c0) * cell, h: (best.r1 - best.r0) * cell });
    for (let r = best.r0; r < best.r1; r++) for (let c = best.c0; c < best.c1; c++) used[r * cols + c] = 1;
  }
  return out;
}

/**
 * Takes a look: {text, image} for the planner, and keeps the look for the items that follow. norm: the planner
 * answers on a 0-1000 grid (true or "live", mark-state.js gridOf). take: the platform capture (test seam).
 */
export async function takeLook({ encode = encodeShot, ...o } = {}) {
  const { look, png } = await readLook(o);
  latest = look;
  look.words();
  return { look, text: lookText(look), image: await lookImage(look, png, encode) };
}

/** The picture of a look as the planner gets it. */
export async function lookImage(look, png = look.png, encode = encodeShot) {
  try { return await encode(png, look.image.width); } catch { return png; }
}

/**
 * One capture as a look, without making it the latest: {look, png}. frame: a window's screen rectangle, to look at
 * that window and its display instead of the front window. look.words() starts reading its printed words, once.
 */
export async function readLook({ norm = false, take = platformLook(), ocr = platformOcr(), frame = null } = {}) {
  if (!take) throw new Error(`the screen board is not available on ${process.platform}`);
  // full: the monitor at its own size too, where the platform gives it (Windows), for its words only.
  const shot = await take({ width: LOOK_WIDTH, full: true, ...(frame && { frame }) });
  const img = decodePng(shot.png);
  const s = shot.display.width / img.width;
  const toImg = (r) => ({ x: Math.round((r.x - shot.display.x) / s), y: Math.round((r.y - shot.display.y) / s), w: Math.round(r.width / s), h: Math.round(r.height / s) });
  const windowImg = shot.window ? toImg(shot.window) : null;
  // The window's frame line is about 2 px: the cells it crosses end above it.
  const edge = windowImg && windowImg.y + windowImg.h < img.height - 2 ? { y: windowImg.y + windowImg.h - 2, x0: windowImg.x, x1: windowImg.x + windowImg.w } : null;
  const grid = inkGrid(img, CELL, edge);
  const image = { width: img.width, height: img.height };
  const look = { at: Date.now(), display: shot.display, dpi: shot.dpi ?? 1, window: shot.window, image, grid, norm };
  look.windowImg = windowImg;
  look.own = ownRects(shot.windows);
  look.others = otherWindows(shot.windows, shot.window);
  // Windows over the page in the list taken before the capture or in the one after it: one list alone missed a window
  // that was on the screen (4 of 76 looks, Windows 2026-12-29), and a mark under it was called done.
  look.over = [...new Map([...overRects(shot.windows, shot.window, shot.display), ...overRects(shot.windowsAfter, shot.window, shot.display)].map((r) => [r.join(), r])).values()];
  look.hidden = !!shot.hidden;
  look.empty = emptyAreas(grid);
  look.sig = signature(img, windowImg); // did the page move since? (motion.js)
  look.png = shot.png;
  dump(`${look.at}-look`, { display: look.display, dpi: look.dpi, window: look.window, ...(shot.windows && { windows: shot.windows }), image, empty: look.empty, norm }, shot.png);
  look.words = () => (look.ocr ??= ocr ? readWords(ocr, shot.full ?? shot.png, image, look) : undefined);
  return { look, png: shot.png };
}

// Recognizes the picture's words in the background: resolves to the lines (or null), and notes how long it took. png may be
// the monitor at its own size: on a 2560 px wide screen scaled to 1600 px, 11 % of a page of 15 px print was read right and
// the sentence the user named never, at its own size 67 % (Windows, 2026-12-28). Its boxes come back in the picture's pixels.
function readWords(ocr, png, image, look) {
  const file = join(tmpdir(), `osd-look-ocr-${process.pid}-${look.at}.png`), t0 = Date.now(), size = pngSize(png) ?? image, k = image.width / size.width;
  writeFileSync(file, png);
  return Promise.resolve().then(() => ocr(file, size.width, size.height))
    .then((lines) => { look.ocrMs = Date.now() - t0; return withoutOwnWords(k === 1 ? lines : scaledLines(lines, k), look); }, () => null)
    .finally(() => rmSync(file, { force: true }));
}

// A PNG's width and height from its header, or null.
const pngSize = (png) => (png?.length > 24 && png.readUInt32BE(12) === 0x49484452 ? { width: png.readUInt32BE(16), height: png.readUInt32BE(20) } : null);
/** Lines whose word boxes [word, x, y, w, h] are scaled by k. */
export const scaledLines = (lines, k) => (!Array.isArray(lines) ? lines : lines.map((l) => ({ ...l, tokens: (l.tokens ?? []).map(([t, ...b]) => [t, ...b.map((v) => Math.round(v * k))]) })));

/** OPENSKYDIVE_BOARD_DUMP=<dir>: each look's picture and facts, and each board with its checks, for test reports. */
export function dump(name, json, png) {
  const dir = process.env.OPENSKYDIVE_BOARD_DUMP;
  if (!dir) return;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(json));
    if (png) writeFileSync(join(dir, `${name}.png`), png);
  } catch { /* a test aid only */ }
}

const box = (r, k = 1) => `x ${Math.round(r.x / k)}-${Math.round((r.x + r.w) / k)}, y ${Math.round(r.y / k)}-${Math.round((r.y + r.h) / k)}`;

/** What the planner reads with the picture. */
export function lookText(look) {
  const { width, height } = look.image, k = look.norm ? width / 1000 : 1, ky = look.norm ? height / 1000 : 1;
  const area = (r) => (look.norm ? `x ${Math.round(r.x / k)}-${Math.round((r.x + r.w) / k)}, y ${Math.round(r.y / ky)}-${Math.round((r.y + r.h) / ky)}` : box(r));
  const space = look.norm ? `on a 0-1000 grid of the picture's width and height (x right, y down)${look.norm === "live" ? "; w, h and r are on that grid too, only size and the unit of axes are in pixels" : ""}` : `in this picture's pixels (${width}x${height}, x right, y down)`;
  const win = look.window ? `The front window (${look.window.owner}${look.window.title ? `: ${look.window.title.slice(0, 60)}` : ""}) spans ${area(look.windowImg)}; drawings stay with it and are cleared when it scrolls or moves.` : "No front window was found.";
  const empty = look.empty.length ? look.empty.map((r) => `[${area(r)}]`).join(", ") : "none large";
  return `ok: the user's screen follows as a picture. Give item coordinates ${space}. ${win} Empty areas (no print): ${empty}. ${look.hidden ? "A password manager's window is painted black: its content is hidden from you. " : ""}` +
    "Read the page on the picture, then draw everything in one mark_screen call with items. Never cover printed text: write each short answer on its blank, and longer working in an empty area.";
}
