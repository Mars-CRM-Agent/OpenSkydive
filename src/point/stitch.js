// Long shots (docs/point-shots.md): the window under the pointer is captured, scrolled and captured again,
// and the frames are stitched into one tall image. This file is the pure part: words that ask for a long
// shot, 32-bit BMP read and write (what `screencapture -t bmp` and System.Drawing give, no image library
// needed), and the stitch itself.

// Words that ask for a long (scrolling) screenshot.
const LONG = /长截图|长截屏|长图|滚动截图|滚动截屏|整页截图|整页截屏|長截圖|長截屏|長圖|滾動截圖|整頁截圖|\b(long|scrolling|full[- ]page)\s+(screenshot|screen\s*shot|capture)s?\b/i;
export const isLongShot = (text) => LONG.test(String(text ?? ""));

// A 32-bit BMP (BI_RGB or BI_BITFIELDS with BGRA masks) -> {width, height, data: BGRA rows top-down}.
export function readBmp(buf) {
  if (buf.toString("latin1", 0, 2) !== "BM") throw new Error("not a BMP file");
  const off = buf.readUInt32LE(10), width = buf.readInt32LE(18), h = buf.readInt32LE(22), bpp = buf.readUInt16LE(28);
  if (bpp !== 32) throw new Error(`BMP with ${bpp} bits per pixel is not supported`);
  const height = Math.abs(h), stride = width * 4, data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const src = off + (h < 0 ? y : height - 1 - y) * stride;
    buf.copy(data, y * stride, src, src + stride);
  }
  return { width, height, data };
}

// {width, height, data: BGRA top-down} -> a 32-bit top-down BMP (BITMAPV4 header, BGRA masks).
export function writeBmp({ width, height, data }) {
  const head = 14 + 108, out = Buffer.alloc(head + data.length);
  out.write("BM", 0, "latin1"); out.writeUInt32LE(out.length, 2); out.writeUInt32LE(head, 10);
  out.writeUInt32LE(108, 14); out.writeInt32LE(width, 18); out.writeInt32LE(-height, 22);
  out.writeUInt16LE(1, 26); out.writeUInt16LE(32, 28); out.writeUInt32LE(3, 30); out.writeUInt32LE(data.length, 34);
  out.writeUInt32LE(2835, 38); out.writeUInt32LE(2835, 42);
  out.writeUInt32LE(0x00ff0000, 54); out.writeUInt32LE(0x0000ff00, 58); out.writeUInt32LE(0x000000ff, 62); out.writeUInt32LE(0xff000000, 66);
  out.writeUInt32LE(0x73524742, 70); // 'sRGB'
  data.copy(out, head);
  return out;
}

// One profile per row: the mean brightness of BINS column bands (without the right edge, where an
// overlay scrollbar comes and goes), and whether the row is flat (nearly one colour), since flat rows
// match anywhere and prove nothing. Profiles, not exact pixels: smooth scrolling lands on sub-pixel
// offsets and a translucent toolbar shows the page through it, so no two frames share exact rows.
const BINS = 48;
export function rowHashes({ width, height, data }, skipRight = 0) {
  const w = Math.max(1, width - skipRight), bins = Math.min(BINS, w), per = w / bins;
  const prof = new Float32Array(height * bins), flat = new Uint8Array(height);
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    let lo = 255, hi = 0;
    for (let b = 0; b < bins; b++) {
      const x0 = Math.floor(b * per), x1 = Math.floor((b + 1) * per);
      let sum = 0;
      for (let x = x0; x < x1; x++) { const p = row + x * 4; sum += data[p] * 0.3 + data[p + 1] * 0.59 + data[p + 2] * 0.11; }
      const v = sum / Math.max(1, x1 - x0);
      prof[y * bins + b] = v; if (v < lo) lo = v; if (v > hi) hi = v;
    }
    flat[y] = hi - lo < 3 ? 1 : 0;
  }
  return { prof, flat, height, bins };
}

// Mean difference of two rows over the column bands in use (all, or those that move).
const rowDiff = (a, i, b, j, use = null) => {
  const n = a.bins;
  let d = 0, c = 0;
  for (let k = 0; k < n; k++) { if (use && !use[k]) continue; d += Math.abs(a.prof[i * n + k] - b.prof[j * n + k]); c++; }
  return c ? d / c : 0;
};

// Column bands that change between the frames at the same rows: the scrolled page. A sticky side panel
// (a table of contents, a settings column) stays put while the page moves past it, so it is left out
// of the matching.
function movingBins(a, b, top, end) {
  const n = a.bins, use = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    let still = 0, rows = 0;
    for (let i = top; i < end; i += 4) { rows++; if (Math.abs(a.prof[i * n + k] - b.prof[i * n + k]) < 1) still++; }
    use[k] = rows && still / rows < 0.8 ? 1 : 0;
  }
  return use.some(Boolean) ? use : null;
}
const SAME = 1.5; // mean brightness difference of rows that show the same pixels

// Rows at the top and bottom that did not move between two frames: the window's title bar, toolbar and
// any fixed header or footer. Returns {top, bottom}; top === height means nothing moved.
export function fixedBands(a, b) {
  const n = a.height;
  let top = 0;
  while (top < n && rowDiff(a, top, b, top) < SAME) top++;
  if (top === n) return { top: n, bottom: 0 };
  let bottom = 0;
  while (bottom < n - top && rowDiff(a, n - 1 - bottom, b, n - 1 - bottom) < SAME) bottom++;
  return { top, bottom };
}

// How far the content moved up from a to b, in rows: the shift under which most rows match (flat rows
// do not count). Counting matching rows, not adding up differences, keeps a translucent toolbar or a
// header that appears on scroll from outweighing the page. Returns {shift, score}; shift 0 when fewer
// than half of the rows match at any shift.
export function findShift(a, b, top, bottom) {
  const end = a.height - bottom, band = end - top;
  const use = movingBins(a, b, top, end);
  let best = { shift: 0, score: 0 };
  for (let d = 1; d < band - 8; d++) {
    let hit = 0, seen = 0;
    for (let i = top; i + d < end; i += 2) {
      if (b.flat[i] && a.flat[i + d]) continue;
      seen++; if (rowDiff(a, i + d, b, i, use) < 2.5) hit++;
    }
    if (seen < 8) continue;
    const score = hit / seen;
    if (score > best.score) best = { shift: d, score };
  }
  return best.score >= 0.5 ? best : { shift: 0, score: best.score };
}

// Frames (same size, each scrolled further down) -> one image: the fixed top of the first frame, the
// moving band of every frame without the rows already shown, and the fixed bottom of the last frame.
// Stops at a frame that did not move (the end of the page). Returns {width, height, data, frames}.
export function stitch(frames, { skipRight = 0 } = {}) {
  if (!frames.length) throw new Error("no frames");
  const { width, height } = frames[0], stride = width * 4;
  const rows = (img, from, to) => img.data.subarray(from * stride, to * stride);
  const hashes = frames.map((f) => rowHashes(f, skipRight));
  let top = 0, bottom = 0;
  const parts = [];
  let used = 1;
  for (let k = 1; k < frames.length; k++) {
    const bands = fixedBands(hashes[k - 1], hashes[k]);
    if (bands.top >= height) break; // did not move: the end
    if (k === 1) ({ top, bottom } = bands);
    const { shift } = findShift(hashes[k - 1], hashes[k], top, bottom);
    if (!shift) break;
    parts.push(rows(frames[k], height - bottom - shift, height - bottom));
    used = k + 1;
  }
  const last = frames[used - 1];
  const all = [rows(frames[0], 0, height - bottom), ...parts, rows(last, height - bottom, height)];
  const data = Buffer.concat(all);
  return { width, height: data.length / stride, data, frames: used };
}
