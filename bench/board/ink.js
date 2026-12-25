// Is the board on the screen? The service's events say what it sent; only the take's own screen still (drawn.png)
// says what the user saw. A round on the Windows PC (v16, 2026-12-24) placed every answer right while the app had
// hidden the board, so a check on events alone passed a take with nothing on the screen.
// Each text block and stroke of the final board is looked for in the still: pixels near its colour, inside its box,
// that the look the planner saw (taken before the board) did not have there. A take passes when nearly every item
// shows; a board the app logged hidden fails whatever the pixels say.
import { execFileSync } from "node:child_process";

/** A PNG -> {w, h, px: Buffer of RGB}, decoded by ffmpeg (no image library in the repository). */
export function rgbOf(file) {
  const [w, h] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", file], { encoding: "utf8" }).trim().split(",").map(Number);
  const px = execFileSync("ffmpeg", ["-loglevel", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: w * h * 3 + 1024 });
  return { w, h, px };
}

const hex = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c ?? "")); const n = m ? parseInt(m[1], 16) : 0x0a84ff; return [n >> 16, (n >> 8) & 255, n & 255]; };
const near = (img, x, y, [r, g, b], tol) => { const i = (y * img.w + x) * 3; return Math.abs(img.px[i] - r) + Math.abs(img.px[i + 1] - g) + Math.abs(img.px[i + 2] - b) <= tol; };

/** Screen boxes of the board's items: {box: [x0, y0, x1, y1], color, kind}. A text box is generous: ink is counted in it. */
export function inkBoxes(board) {
  const out = [];
  for (const t of board.texts ?? []) {
    const chars = Math.max(1, ...t.lines.map((l) => [...l].length));
    out.push({ kind: "text", color: t.color, box: [t.x - 2, t.y - 2, t.x + chars * t.size + 2, t.y + t.lines.length * t.size * 1.3 + 2] });
  }
  for (const p of board.paths ?? []) {
    const xs = p.pts.map((q) => q[0]), ys = p.pts.map((q) => q[1]), w = (p.width ?? 3) + 2;
    out.push({ kind: "path", color: p.color, box: [Math.min(...xs) - w, Math.min(...ys) - w, Math.max(...xs) + w, Math.max(...ys) + w] });
  }
  return out;
}

/**
 * {shown, items, missing}: how many items have new ink of their colour in the still. display: the screen rectangle the
 * board's coordinates are in; both pictures are scaled to it. A box counts with at least 4 new pixels (0.5% of a large one).
 */
export function inkCheck(drawn, before, board, display, { tol = 90 } = {}) {
  const boxes = inkBoxes(board), missing = [];
  const at = (img, x, y) => [Math.round((x - display.x) * img.w / display.width), Math.round((y - display.y) * img.h / display.height)];
  boxes.forEach((b, n) => {
    const col = hex(b.color), [x0, y0] = at(drawn, b.box[0], b.box[1]), [x1, y1] = at(drawn, b.box[2], b.box[3]);
    let hits = 0, area = 0;
    for (let y = Math.max(0, y0); y < Math.min(drawn.h, y1); y += 1)
      for (let x = Math.max(0, x0); x < Math.min(drawn.w, x1); x += 1) {
        area += 1;
        // A glyph's anti-aliased strokes rarely reach its full colour: a 14 px "1" tick label on the Windows still (v21,
        // 2026-12-25) had 3 pixels within 90 of white and read as missing while plainly on screen.
        const t = b.kind === "text" ? Math.max(tol, 150) : tol;
        if (!near(drawn, x, y, col, t)) continue;
        const [bx, by] = [Math.min(before.w - 1, Math.round(x * before.w / drawn.w)), Math.min(before.h - 1, Math.round(y * before.h / drawn.h))];
        if (!near(before, bx, by, col, t)) hits += 1;
      }
    if (hits < Math.max(4, area * 0.005)) missing.push(n);
  });
  return { items: boxes.length, shown: boxes.length - missing.length, missing };
}

/** The verdict: fails when the app hid the board, when nothing was drawn, or when more than a tenth of the items is not on the still. */
export function inkVerdict(ink, hidden) {
  if (hidden) return { pass: false, why: "the app hid the board" };
  if (!ink) return { pass: false, why: "no screen still" };
  if (!ink.items) return { pass: false, why: "empty board" };
  return ink.shown >= Math.ceil(ink.items * 0.9) ? { pass: true } : { pass: false, why: `${ink.items - ink.shown} of ${ink.items} items not on the screen` };
}

/**
 * Answers pressing on the print beside their blank: seated texts whose ink in the still lies on dark print of the look
 * taken before (a glyph, not the blank's rule: a long horizontal run of dark is a rule). "the most important" ran onto
 * "(important)" and "55" onto "。" while every answer sat on its blank (Mac m24, 2026-12-25); OCR word boxes were too
 * loose for this (the rule read as "一").
 */
export function pressing(drawn, before, board, display) {
  const out = [], sx = drawn.w / display.width, kx = before.w / drawn.w;
  // Print is dark and not ink colour: a look on the Windows PC (v21) already held the board's blue answers.
  const inked = (x, y) => (board.texts ?? []).some((o) => near(before, x, y, hex(o.color), 150));
  const dark = (x, y) => { const i = (y * before.w + x) * 3; return before.px[i] + before.px[i + 1] + before.px[i + 2] < 330 && !inked(x, y); };
  const grey = (x, y) => { const i = (y * before.w + x) * 3; return before.px[i] + before.px[i + 1] + before.px[i + 2] < 560 && !inked(x, y); };
  const rule = (x, y) => { for (let d = -8; d <= 8; d++) if (!dark(Math.min(before.w - 1, Math.max(0, x + d)), y)) return false; return true; };
  for (const t of (board.texts ?? []).filter((x) => x.seated && x.lines.length === 1)) {
    const col = hex(t.color), w = [...t.lines[0]].length * t.size;
    let hits = 0;
    for (let y = Math.round((t.y - display.y) * sx); y < Math.round((t.y + t.size * 1.3 - display.y) * sx); y++)
      for (let x = Math.round((t.x - 2 - display.x) * sx); x < Math.round((t.x + w - display.x) * sx); x++) {
        if (x < 0 || y < 0 || x >= drawn.w || y >= drawn.h || !near(drawn, x, y, col, 150)) continue;
        const bx = Math.min(before.w - 1, Math.round(x * kx)), by = Math.min(before.h - 1, Math.round(y * before.h / drawn.h));
        if (dark(bx, by) && !rule(bx, by) && !(by > 0 && rule(bx, by - 1)) && !(by < before.h - 1 && rule(bx, by + 1))) hits++;
      }
    // The answer's own ink (look pixels): its box, then the nearest print glyph beside it on those rows.
    const ink = [];
    for (let y = Math.round((t.y - display.y) * sx); y < Math.round((t.y + t.size * 1.3 - display.y) * sx); y += 2)
      for (let x = Math.round((t.x - 2 - display.x) * sx); x < Math.round((t.x + w - display.x) * sx); x += 2)
        if (x >= 0 && y >= 0 && x < drawn.w && y < drawn.h && near(drawn, x, y, col, 150)) ink.push([Math.round(x * kx), Math.round(y * before.h / drawn.h)]);
    let gap = Infinity;
    if (ink.length) {
      const X0 = Math.min(...ink.map((p) => p[0])), X1 = Math.max(...ink.map((p) => p[0])), Y0 = Math.min(...ink.map((p) => p[1])), Y1 = Math.max(...ink.map((p) => p[1]));
      for (let y = Y0 + 1; y < Y1; y++) for (let d = 1; d <= 6; d++) for (const x of [X0 - d, X1 + d]) if (x >= 0 && x < before.w && grey(x, y) && !rule(x, y)) gap = Math.min(gap, d);
    }
    // Within two look pixels of a glyph reads as touching it ("a(a+2)(a-2)" on "=", "55" on "。"; clear answers had none in six).
    if (hits >= 12 * (sx / 3.2) ** 2) out.push(`${t.lines[0]} (${hits} px on print)`);
    else if (gap <= 2) out.push(`${t.lines[0]} (touches print)`.replace(/^/, "~"));
  }
  return out;
}
