// "The second line" on a page that prints its line numbers (an editor, a sheet): the number says which line, so the
// mark goes there whatever spot the planner read. On a code page it put a line under line 1, an arrow between two lines
// and a box twice as wide as the code (macOS, 2026-12-26). lines: the look's print, [{tokens: [[text, x, y, w, h], ...]}].
const DIGITS = "零一二三四五六七八九", WORDS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const SAID = /第\s*([零一二两兩三四五六七八九十百\d]{1,5})\s*行|\bline (?:number )?(\d{1,4})\b|\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) line\b/giu;

/** 12, "12", "十二", "一百零五" as a number, or null. */
function numberOf(s) {
  if (/^\d+$/.test(s)) return Number(s);
  let total = 0, digit = null;
  for (const ch of s.replace(/[两兩]/g, "二")) {
    const unit = { 十: 10, 百: 100 }[ch];
    if (unit) { total += (digit ?? 1) * unit; digit = null; } else if (DIGITS.includes(ch)) digit = DIGITS.indexOf(ch); else return null;
  }
  return total + (digit ?? 0) || null;
}

/** A mark's own words that are only a line's number ("2", "第二行", "line 2"), as that number, or null. */
export function lineNumberOf(text) {
  const m = /^\s*(?:第\s*)?([零一二两兩三四五六七八九十百]{1,5}|\d{1,4})\s*行?\s*$|^\s*line\s*(\d{1,4})\s*$/iu.exec(String(text ?? ""));
  return m ? numberOf(m[1] ?? m[2]) : null;
}

/** The one line number the request names, or null: none, or several ("第二行到第五行"). */
export function saidLine(said) {
  const all = [...String(said ?? "").matchAll(SAID)];
  if (all.length !== 1) return null;
  const [, zh, en, word] = all[0];
  return word ? WORDS.indexOf(word.toLowerCase()) + 1 : numberOf(zh ?? en);
}

// The printed line numbers: one column of whole numbers that grow down the page, right edges together, few left out.
// Three are enough when they stand evenly apart: Windows read only 3, 4 and 5 of a code page's dim numbers, and the arrow
// for line 2 stayed on line 4 (Windows, 2026-12-29).
function gutter(lines) {
  const nums = lines.map((l) => l.tokens[0]).filter((t) => /^\d{1,4}$/.test(t[0])).map((t) => ({ n: Number(t[0]), right: t[1] + t[3], y: t[2] + t[4] / 2, h: t[4] }));
  for (const a of nums) {
    const col = nums.filter((b) => Math.abs(b.right - a.right) <= 10).sort((p, q) => p.y - q.y);
    const steps = col.slice(1).map((b, i) => (b.y - col[i].y) / (b.n - col[i].n)), even = steps.every((v) => v > 0 && Math.abs(v - steps[0]) <= 0.15 * steps[0]);
    if ((col.length >= 4 || (col.length === 3 && even)) && col.every((b, i) => !i || b.n > col[i - 1].n) && col.at(-1).n - col[0].n < 2 * col.length) return col;
  }
  return null;
}

/** The box of the printed line the request names by its number, in picture pixels, or null. */
export function numberedLine(said, lines) {
  const n = saidLine(said), col = n ? gutter(lines) : null;
  if (!col) return null;
  // A number the recognizer missed stands midway between its neighbours.
  const up = col.find((b) => b.n === n - 1), down = col.find((b) => b.n === n + 1);
  // One a few lines past the column read stands as far on as its lines are apart.
  const step = (col.at(-1).y - col[0].y) / (col.at(-1).n - col[0].n), near = n >= col[0].n - 3 && n <= col.at(-1).n + 3;
  const at = col.find((b) => b.n === n) ?? (up && down ? { right: up.right, y: (up.y + down.y) / 2, h: up.h } : near && step > 0 ? { right: col[0].right, y: col[0].y + (n - col[0].n) * step, h: col[0].h } : null);
  if (!at) return null;
  const row = lines.flatMap((l) => l.tokens).filter((t) => t[1] >= at.right - 2 && Math.abs(t[2] + t[4] / 2 - at.y) < 0.6 * Math.max(at.h, t[4])).sort((a, b) => a[1] - b[1]);
  if (!row.length) return null;
  // Up to a wide gap: what stands beyond it is another pane.
  let b = { x: row[0][1], y: row[0][2], r: row[0][1] + row[0][3], b: row[0][2] + row[0][4] };
  for (const [, x, y, w, h] of row.slice(1)) {
    if (x - b.r > 8 * h) break;
    b = { x: b.x, y: Math.min(b.y, y), r: Math.max(b.r, x + w), b: Math.max(b.b, y + h) };
  }
  return { x: b.x, y: b.y, w: b.r - b.x, h: b.b - b.y };
}

/** The one mark among items, on that line (b, in the items' space). Several marks stand as they are. kind: the mark a note alone gets with it, or null. */
export function onLine(items, b, kind = null) {
  const marks = items.filter((it) => ["rect", "underline", "line", "arrow"].includes(it?.type) && it.on !== "axes");
  // A note alone: level with the line and clear of its last letter. It has a place now: as a free note it was set in the
  // nearest empty area, between two lines.
  if (!marks.length && items.length === 1 && items[0].free) {
    const { free, ...note } = items[0];
    const mark = ["rect", "arrow", "underline"].includes(kind) ? onLine([{ type: kind, ...(note.color && { color: note.color }) }], b) : [];
    return [{ ...note, x: b.x + b.w + (kind === "arrow" ? 8 : 2) * b.h, y: b.y }, ...mark];
  }
  if (marks.length !== 1) return items;
  const mid = b.y + b.h / 2, pad = Math.max(3, b.h * 0.2);
  return items.map((it) => {
    if (it !== marks[0]) return it;
    const { text, near, ...rest } = it;
    if (it.type === "rect") return { ...rest, x: b.x - 1.5 * pad, y: b.y - pad, w: b.w + 3 * pad, h: b.h + 2 * pad };
    if (it.type === "arrow") return { ...rest, from: [b.x + b.w + 6 * b.h, mid], to: [b.x + b.w, mid] };
    return { ...rest, type: "underline", from: [b.x, b.y + b.h], to: [b.x + b.w, b.y + b.h] };
  });
}
