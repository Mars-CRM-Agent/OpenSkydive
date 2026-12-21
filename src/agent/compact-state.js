// A shorter app state for the planner and the judge, with the same element indices. The
// accessibility tree text (one element per line: tabs for depth, then "<index> <role> <attributes>")
// spends most of its length on two things the model does not need twice:
//   - invisible bidi marks (U+200E and friends) around every number, and a Help text that repeats
//     the Value;
//   - long runs of rows of the same shape: Calculator's history list (about 50 rows of the same
//     two texts) filled the 12,000-character cap before its keypad, so the model saw old results
//     and no buttons (2026-12-20).
// A run of RUN_MIN or more sibling subtrees of one shape keeps its first KEEP_HEAD and last
// KEEP_TAIL rows and one line saying how many were left out and which indices they hold. Nothing
// else changes: the lines kept are the tree's own lines, so an index the model reads is still valid.
// Content is never collapsed: the rows of a table or grid and whatever a document, text area or web
// area holds are what a task copies or checks (a table pasted into Numbers, a page's text).
export const RUN_MIN = 10;
const KEEP_HEAD = 3;
const KEEP_TAIL = 2;
const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const CONTENT = /^\t*\d+ (table|grid|text area|document|web area|outline\b(?! row))/;

const depthOf = (l) => /^\t*/.exec(l)[0].length;
const indexOf = (l) => /^\t*(\d+) /.exec(l)?.[1] ?? null;

// "Help: X, ... Value: X" -> drop the Help; marks go everywhere.
export function cleanLine(l) {
  const s = l.replace(MARKS, "");
  const v = /, Value: (.*)$/.exec(s)?.[1];
  if (!v) return s;
  if (s.includes(`Help: ${v}, `)) return s.replace(`Help: ${v}, `, "");
  return s.endsWith(`, Help: ${v}`) ? s.slice(0, -`, Help: ${v}`.length) : s;
}

// The shape of a line: depth, role words and ID, without index, labels or values.
function shapeOf(l, base) {
  const body = l.replace(/^\t*\d+ /, "").replace(/^\t*/, "");
  const role = /^([a-z][a-z ]*?)(?= [A-Z]|,|$)/.exec(body)?.[1] ?? body.split(" ")[0];
  const id = /ID: ([^,]+)/.exec(body)?.[1] ?? "";
  return `${depthOf(l) - base}:${role}:${id}`;
}

// The subtrees (as [start, end) line ranges) of the children at depth d inside lines[from, to).
function children(lines, from, to, d) {
  const out = [];
  for (let i = from; i < to; i++) {
    if (depthOf(lines[i]) !== d) continue;
    let j = i + 1;
    while (j < to && depthOf(lines[j]) > d) j++;
    out.push([i, j]);
    i = j - 1;
  }
  return out;
}

// Lines with long same-shape sibling runs collapsed, recursively.
function collapse(lines, from, to, d, out, content = false) {
  const kids = children(lines, from, to, d);
  if (!kids.length) { for (let i = from; i < to; i++) out.push(lines[i]); return; }
  for (let i = from; i < kids[0][0]; i++) out.push(lines[i]);
  const sig = kids.map(([a, b]) => lines.slice(a, b).map((l) => shapeOf(l, d)).join("|"));
  for (let k = 0; k < kids.length;) {
    let e = k + 1;
    while (e < kids.length && sig[e] === sig[k]) e++;
    const run = e - k;
    const emit = ([a, b]) => { out.push(lines[a]); collapse(lines, a + 1, b, d + 1, out, content || CONTENT.test(lines[a])); };
    if (run >= RUN_MIN && !content) {
      for (let x = k; x < k + KEEP_HEAD; x++) emit(kids[x]);
      const hidden = kids.slice(k + KEEP_HEAD, e - KEEP_TAIL);
      const first = indexOf(lines[hidden[0][0]]);
      const last = indexOf(lines[hidden.at(-1)[1] - 1]);
      out.push(`${"\t".repeat(d)}… ${hidden.length} more rows like these (elements ${first}–${last}) not shown; to reach one, click it by description or scroll to it and observe`);
      for (let x = e - KEEP_TAIL; x < e; x++) emit(kids[x]);
    } else for (let x = k; x < e; x++) emit(kids[x]);
    k = e;
  }
}

export function compactState(text) {
  if (typeof text !== "string" || !text) return text;
  const lines = text.split("\n").map(cleanLine);
  // The tree starts at the first indexed line; anything before it (window headings) is kept.
  const start = lines.findIndex((l) => indexOf(l) !== null);
  if (start < 0) return lines.join("\n");
  const out = lines.slice(0, start);
  const d = Math.min(...lines.slice(start).filter((l) => l.trim()).map(depthOf));
  collapse(lines, start, lines.length, d, out);
  return out.join("\n");
}
