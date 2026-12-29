// A planner's board items as they are really written, made into the items board.js draws. A live planner mixes the
// two ways mark_screen can be called: {shape: "underline", x, y} inside items, a rect with from and to, one label for
// the whole call. Each of those was dropped with a warning while the rest was drawn, so a request to mark and explain
// ended as a line with no words that the run called done (macOS, 2026-12-25). Everything that has one clear meaning is
// completed here; what has none is a problem, and a call with problems is sent back whole (board-mark.js).
import { graphFromValues } from "./hand-drawn.js";
import { flatItems } from "./board-axes.js";
import { KINDS } from "./board.js";
import { signs } from "./mathtext.js";
import { namedBrackets } from "./choice-answer.js";
import { dataItem, foldSpans } from "./data-items.js";
import { placesForTimes } from "./time-places.js";
import { foldAxes, foldPoints, foldSame, foldWays } from "./fold-axes.js";
import { EXPLAIN } from "./page-mark.js";
import { givenWords } from "./quoted.js";

const fin = (v) => typeof v === "number" && Number.isFinite(v);
const pair = (p) => Array.isArray(p) && fin(p[0]) && fin(p[1]);
const ALIAS = { box: "rect", rectangle: "rect", frame: "rect", square: "rect", ring: "circle", oval: "circle", ellipse: "circle",
  note: "text", label: "text", comment: "text", caption: "text", annotation: "text", underscore: "underline", strokes: "polyline", freehand: "polyline", path: "polyline" };
export const kindOf = (v) => { const k = typeof v === "string" ? v.trim().toLowerCase().replace(/^([a-z]{3,})\1$/, "$1") : null; /* "arrowarrow" (macOS, 2026-12-27) */ return k ? (KINDS.includes(k) ? k : ALIAS[k] ?? (/^[a-z]+,/.test(k) ? kindOf(k.split(",")[0]) : null)) : null; }; // "circle, green, with" (Windows, 2026-12-26)
const NUMERIC = ["x", "y", "w", "h", "r", "rx", "ry", "x1", "y1", "x2", "y2", "size", "width", "height", "unit"];
const ARROW = /箭头|箭頭|\barrow\b/i;
const HOW_ONLY = /^(?:标注|標註|标记|標記|划线|劃線|下划线|下劃線|方框|箭头|箭頭|mark|underline|highlight|annotation|label|note)$/i; // a label that says how it is marked: "标注" was written beside the line (macOS, 2026-12-26)
// A line, a box or an arrow was asked for and no words: the call's label is then its name, and "the arrow to the message"
// was written beside the arrow (macOS, 2026-12-26).
const markOnly = (said) => /圈|框|划|劃|[画畫].{0,8}[线線]|箭头|箭頭|\b(circle|box|frame|underline|arrow|highlight)\b/i.test(said) && !EXPLAIN.test(said) && !/[写寫字]|标注|標註|\b(write|label|say|add|text|words?)\b/i.test(said);
const CHOICE = /^\s*(?:[(（][A-H][)）]|[A-H][.．、])/;
const LONG_LABEL = 14; // letters: a longer label of a shape is a note, laid out as text beside it

/** "12" and "12.5" are numbers; [x, y] given as {x, y} is a pair; {axes: {...}} and {text: {...}} are flat. */
function plain(raw) {
  let out = { ...raw };
  for (const key of ["axes", "text"]) if (out[key] && typeof out[key] === "object" && !Array.isArray(out[key])) { const { [key]: inner, ...rest } = out; out = { ...rest, ...inner, type: raw.type ?? key }; }
  for (const k of NUMERIC) if (typeof out[k] === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(out[k])) out[k] = Number(out[k]);
  for (const [k, alt] of [["from", "start"], ["to", "end"]]) {
    if (out[k] == null && (pair(out[alt]) || fin(out[alt]?.x))) { out[k] = out[alt]; delete out[alt]; }
    if (fin(out[k]?.x) && fin(out[k]?.y)) out[k] = [out[k].x, out[k].y];
  }
  // Words with their place as "from": the names of four forces lay under the question, and the arrows had none (macOS, 2026-12-27).
  if (out.type === "text" && typeof out.text === "string" && pair(out.from) && !pair(out.to) && !fin(out.x) && !fin(out.y)) { const { from, ...rest } = out; out = { ...rest, x: from[0], y: from[1] }; }
  if (Array.isArray(out.points)) out.points = out.points.map((p) => (fin(p?.x) && fin(p?.y) ? [p.x, p.y] : p));
  // A named spot, {point: [x, y], label} or {type: "point", text: "t = 1 s"}: the words were dropped and dots stood alone (macOS, 2026-12-26).
  const spot = pair(out.point) ? out.point : fin(out.point?.x) && fin(out.point?.y) ? [out.point.x, out.point.y] : null;
  if (spot && !fin(out.x) && (out.type ?? "point") === "point") { out.label ??= out.text ?? out.point.label ?? out.point.text; delete out.point; Object.assign(out, { type: "point", x: spot[0], y: spot[1] }); }
  if (out.type == null && out.open === true && out.text == null && fin(out.x) && fin(out.y)) out.type = "point";
  if (["point", "arc", "angle"].includes(out.type) && out.label == null && typeof out.text === "string") { out.label = out.text; delete out.text; }
  if (!pair(out.from) && fin(out.x1) && fin(out.y1)) out.from = [out.x1, out.y1];
  if (!pair(out.to) && fin(out.x2) && fin(out.y2)) out.to = [out.x2, out.y2];
  return out;
}

// A place written into the words, "42 [screen top-left (176, 210)]", is the item's place: five answers were written with it
// in the middle of the page and the run said done (macOS, 2026-12-26). "(3, 4)" alone is a point of the task and stays.
const PLACE = /(?:\\n|\s)*[[(（【][^[\]【】]*?(?:screen|top.?left|position|coord|屏幕|位置|坐标|座標)[^[\]【】\d]*(\d{1,4}(?:\.\d+)?)\s*[,，]\s*(\d{1,4}(?:\.\d+)?)\s*[)）]?\s*[\])）】]\s*$/i;
// "42 @ x: 181, y: 203" is the same, and stood on the line as it is (macOS, 2026-12-26).
const AT = /\s*@\s*[(（[]?\s*(?:x\s*[:=]?\s*)?(\d{1,4}(?:\.\d+)?)\s*[,，]\s*(?:y\s*[:=]?\s*)?(\d{1,4}(?:\.\d+)?)\s*[)）\]]?\s*$/i;
// "B (at q4: blank)" is question 4's answer; the note on where it goes was written as a line of the working (macOS, 2026-12-27).
const AT_Q = /\s*[(（]\s*(?:at\s+q\s*(\d{1,3})[^)）]*|q\s*(\d{1,3})\s*[:：,，]?\s*(?:the\s+)?(?:blank|bracket|answer|空|括号|括號)[^)）]*)[)）]\s*$/i;
function placed(raw) {
  const q = typeof raw.text === "string" ? AT_Q.exec(raw.text) : null, it = q && q.index > 0 ? { ...raw, text: raw.text.slice(0, q.index).trim(), q: raw.q ?? q[1] ?? q[2] } : raw;
  const m = typeof it.text === "string" ? PLACE.exec(it.text) ?? AT.exec(it.text) : null, text = m && it.text.slice(0, m.index).trim();
  return text ? { x: Number(m[1]), y: Number(m[2]), ...it, text } : it;
}

/**
 * strokes, the pen's own argument, given to an item: each stroke is an item of its own. Refused, a box round a message took
 * three calls (macOS, 2026-12-26). A line or a box named beside it (type "freehand", shape "underline") is what is drawn.
 */
function penItems(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.strokes) || raw.points != null) return [raw];
  const { strokes, x, y, ...rest } = raw, spot = (p) => (fin(p?.x) && fin(p?.y) ? [p.x, p.y] : p);
  const all = (strokes.every((p) => pair(spot(p))) ? [strokes] : strokes).map((s) => (Array.isArray(s) ? s : s?.points ?? []).map(spot)).filter((s) => s.length > 1 && s.every(pair));
  if (!all.length) return [raw];
  const named = [raw.type, raw.shape, raw.kind].map(kindOf).find((k) => ["underline", "line", "arrow", "rect"].includes(k));
  // Words given with a drawing of several strokes are its caption: on every stroke they made each an underline of print.
  const { text, label, ...bare } = rest, said = all.length > 2 ? [text ?? label].filter(Boolean) : [];
  return [...all.map((points) => ({ ...(said.length ? bare : rest), type: (all.length === 1 && named) || "polyline", points })), ...said.map((t) => ({ ...bare, type: "text", text: t, x, y }))];
}

/** The kind of an item that names none, by what it gives; null when nothing says. */
function guess(it) {
  if (it.text != null) return pair(it.from) && pair(it.to) ? "line" : null; // other text without a type stays text (board.js), or a choice's circle (board-mark.js)
  if (fin(it.w) && fin(it.h)) return "rect";
  if (fin(it.r) || fin(it.rx)) return "circle";
  if (pair(it.from) && pair(it.to)) return "line";
  return Array.isArray(it.points) ? "polyline" : null;
}

function rect(it) {
  const out = { ...it }, pts = Array.isArray(it.points) ? it.points.filter(pair) : [];
  const ends = pair(it.from) && pair(it.to) ? [it.from, it.to] : pts.length >= 2 ? pts : fin(it.x) && fin(it.y) && pair(it.to) ? [[it.x, it.y], it.to] : null;
  if (!(fin(out.w) && fin(out.h)) && ends) {
    const xs = ends.map((p) => p[0]), ys = ends.map((p) => p[1]);
    Object.assign(out, { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
  }
  // width is a stroke's width, 12 at most: a rect's larger one, given with a height, is its size.
  if (!fin(out.w) && fin(out.width) && fin(out.height)) { out.w = out.width; delete out.width; }
  if (!fin(out.h) && fin(out.height)) out.h = out.height;
  if (fin(out.w) && out.w < 0) { out.x += out.w; out.w = -out.w; }
  if (fin(out.h) && out.h < 0) { out.y += out.h; out.h = -out.h; }
  for (const k of ["from", "to", "points", "height"]) delete out[k];
  if (!(fin(out.x) && fin(out.y) && out.w > 0 && out.h > 0)) out.near = true; // board-mark.js finds its print, or refuses it
  return out;
}

function stroke(it, kind) {
  const pts = Array.isArray(it.points) ? it.points.filter(pair) : [];
  if (!(pair(it.from) && pair(it.to)) && pts.length >= 2) { const { points, ...rest } = it; return { ...rest, from: pts[0], to: pts.at(-1) }; }
  if (pair(it.from) && pair(it.to)) return it;
  if (!fin(it.x) || !fin(it.y)) return it;
  const w = fin(it.w) && it.w > 0 ? it.w : null;
  if (kind === "underline") return { ...it, from: [it.x, it.y], to: [it.x + (w ?? 1), it.y], ...(!w && { near: true }) };
  if (kind === "arrow") return pair(it.to) ? { ...it, from: [it.x, it.y] } : { ...it, from: pair(it.from) ? it.from : [it.x - 70, it.y + 70], to: [it.x, it.y] };
  return pair(it.to) ? { ...it, from: [it.x, it.y] } : w ? { ...it, from: [it.x, it.y], to: [it.x + w, it.y] } : it;
}

/**
 * Where an arrow was asked for and none came: one plain line is it without its head, a line and two short ones from its end are it.
 * An arrow given as one spot at the end of the only line is that line's head: drawn apart, it crossed the words (macOS, 2026-12-26).
 */
function asArrow(items, notes) {
  const lines = items.filter((it) => it.type === "line" && it.on !== "axes" && pair(it.from) && pair(it.to));
  const len = (l) => Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]), same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= 4;
  const drop = (l) => { const i = items.indexOf(l); items.splice(i, 1); for (const n of notes) if (n.beside > i) n.beside--; };
  // A small open shape through the end of the only stroke is its head, drawn by hand: the stroke moved to the words named and
  // the head stayed where it was, a small cross on the print (Windows, 2026-12-26).
  const strokes = items.filter((it) => ["line", "arrow", "underline"].includes(it.type) && it.on !== "axes" && pair(it.from) && pair(it.to)), size = (p) => [0, 1].map((i) => Math.max(...p.map((q) => q[i])) - Math.min(...p.map((q) => q[i])));
  const barbs = strokes.length === 1 ? items.filter((it) => it.type === "polyline" && it.on !== "axes" && Array.isArray(it.points) && it.points.length <= 6 && it.points.every(pair) && Math.max(...size(it.points)) <= Math.min(40, len(strokes[0]))) : [];
  const point = barbs.length === 1 && [strokes[0].to, strokes[0].from].find((p) => barbs[0].points.some((q) => same(q, p)));
  if (point) { Object.assign(strokes[0], { type: "arrow", from: point === strokes[0].to ? strokes[0].from : strokes[0].to, to: point }); return drop(barbs[0]); }
  const arrows = items.filter((it) => it.type === "arrow"), spot = arrows.length === 1 && lines.length === 1 && fin(arrows[0].x) && pair(arrows[0].to) && same(arrows[0].to, [arrows[0].x, arrows[0].y]) ? arrows[0] : null;
  const end = spot && [lines[0].to, lines[0].from].find((p) => same(p, spot.to));
  if (end) { spot.from = end === lines[0].to ? lines[0].from : lines[0].to; return drop(lines[0]); }
  if (arrows.length || ![1, 3].includes(lines.length)) return;
  const [shaft, ...head] = [...lines].sort((p, q) => len(q) - len(p)), tip = [shaft.to, shaft.from].find((p) => head.every((l) => same(l.from, p) || same(l.to, p)));
  if (!tip) return;
  Object.assign(shaft, { type: "arrow", from: tip === shaft.to ? shaft.from : shaft.to, to: tip });
  head.forEach(drop);
}

/** Four strokes that are the sides of an upright box are that box: each found print of its own, and the box fell apart (macOS, 2026-12-26). */
function asBox(items, notes) {
  const sides = items.filter((it) => ["line", "underline"].includes(it.type) && it.on !== "axes" && pair(it.from) && pair(it.to) && it.text == null && !it.label);
  if (sides.length !== 4) return;
  const pts = sides.flatMap((l) => [l.from, l.to]), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const near = (a, b) => Math.abs(a - b) <= 4, on = (axis, v, a, b) => sides.some((l) => near(l.from[axis], v) && near(l.to[axis], v) && near(Math.min(l.from[1 - axis], l.to[1 - axis]), a) && near(Math.max(l.from[1 - axis], l.to[1 - axis]), b));
  if (x1 - x0 < 9 || y1 - y0 < 9 || !on(1, y0, x0, x1) || !on(1, y1, x0, x1) || !on(0, x0, y0, y1) || !on(0, x1, y0, y1)) return;
  const at = items.indexOf(sides[0]), { from, to, near: _, ...rest } = sides[0], old = [...items];
  items.splice(0, items.length, ...old.flatMap((it) => (it === sides[0] ? [{ ...rest, type: "rect", x: x0, y: y0, w: x1 - x0, h: y1 - y0 }] : sides.includes(it) ? [] : [it])));
  for (const n of notes) n.beside = sides.includes(old[n.beside]) ? at : items.indexOf(old[n.beside]);
}

const words = (v) => (typeof v === "string" ? v.trim() : "");

const ADDRESS = /^\s*(?:https?:\/\/)?(?:localhost|[\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:\/\S*)?\s*$/i;
const straight = (p) => p.length === 2 || (p.length > 2 && p.every((q) => Math.abs(q[1] - p[0][1]) <= 2) && (p.every((q, i) => !i || q[0] > p[i - 1][0]) || p.every((q, i) => !i || q[0] < p[i - 1][0])));

/**
 * Items in one form. args: a mark_screen call with items. Returns {items, problems}: problems name each item that says
 * neither what to draw nor where. Words given as a label of a shape that shows none, or for the whole call, become a
 * text item with beside: the item it belongs to, placed in free space (place-note.js).
 */
export function tidyItems(args, { said = "", again = false } = {}) {
  const problems = [], items = [], notes = [];
  const list = placesForTimes(foldSpans(foldWays(foldSame(foldAxes(foldPoints(namedBrackets(flatItems(Array.isArray(args?.items) ? signs(args.items) : [])))))))).flatMap(penItems);
  const strokes = list.filter((r) => ["underline", "line", "arrow", "rect", "circle", "polyline"].includes(kindOf(r?.type ?? r?.shape))).length;
  list.forEach((raw, i) => {
    // A line under an empty pair of brackets marks nothing: the whole answer went back for it (macOS, 2026-12-27).
    if (list.length > 1 && /^[\s\u00a0\u3000()（）_]+$/.test(String((raw?.underline ?? raw)?.text ?? "")) && (raw.underline || raw.type === "underline")) return;
    if (raw === null && list.length > 1) return; // an empty place at the end of the list says nothing
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return problems.push(`item ${i + 1} is not an object`);
    const data = dataItem(raw, i, { again, said: said ?? "" }); // a graph or a track given as values (data-items.js)
    if (data) return data.problem ? problems.push(data.problem) : items.push(data.item);
    let it = placed(plain(raw));
    // {type: "point", from: [x, y], to: the same}: one spot.
    if (kindOf(it.type) === "point" && it.x == null && pair(it.from) && (!pair(it.to) || (it.to[0] === it.from[0] && it.to[1] === it.from[1]))) { const { from, to, ...rest } = it; it = { ...rest, x: from[0], y: from[1] }; }
    // {text: the page's address, label: "steps…\n…"}: the working was in the label and the address was written (macOS, 2026-12-27).
    if ((it.type ?? "text") === "text" && typeof it.label === "string" && /\n|\\n/.test(it.label) && !String(it.text ?? "").includes(it.label)) { const { label, ...rest } = it; it = { ...rest, text: ADDRESS.test(String(it.text ?? "")) || !it.text ? label : `${it.text}\n${label}` }; }
    // A stroke is 12 wide at most: a larger width is the thing's own. {w: 187, h: 68, width: 187} was drawn with a pen of 12, over the words it framed (Windows, 2026-12-26).
    if (it.width > 12 && kindOf(it.type ?? it.shape ?? it.kind) !== "axes") { const { width, ...rest } = it; it = { ...rest, w: fin(it.w) ? it.w : width }; }
    const named = it.type ?? it.shape ?? it.kind, geometry = guess(it);
    const kind = kindOf(named) ?? geometry ?? (it.text == null ? kindOf(args.shape) : null);
    if (named != null && !kindOf(named) && !geometry && it.text == null) return problems.push(`item ${i + 1}: unknown type "${String(named).slice(0, 20)}" (use ${KINDS.join(", ")}, graph, track)`);
    // {label, x, y} beside an arrow is a text there: four of them sent a force diagram back (Mars-Live, 2026-12-27).
    if (!kind && it.text == null && words(it.label)) { const { label, ...rest } = it; it = { ...rest, text: words(label) }; }
    if (!kind && it.text == null) return problems.push(`item ${i + 1} has no type`);
    if (kind) it.type = kind; else delete it.type; // {type: "working", text}: the words are what counts, a refusal lost them (macOS, 2026-12-27)
    // A note without words was drawn as nothing and the run said it was written (macOS, 2026-12-26): the words the user gave.
    if (it.type === "text" && !String(it.text ?? "").trim()) {
      const { label, ...rest } = it, text = words(label) || givenWords(said ?? "");
      if (!text) return problems.push(`item ${i + 1} (text) has no text`);
      it = { ...rest, text };
    }
    // A curve whose points are all one spot draws nothing: the axes stood alone and the run said the graph was done (macOS, 2026-12-26).
    // An underline runs level under what it marks: one stood upright beside a balloon, and the run said done (Windows, 2026-12-29).
    // Among other strokes it may be a box's side (four of them are one box).
    if (strokes === 1 && it.type === "underline" && pair(it.from) && pair(it.to) && Math.abs(it.to[1] - it.from[1]) >= 10 && Math.abs(it.to[1] - it.from[1]) > 3 * Math.abs(it.to[0] - it.from[0])) return problems.push(`item ${i + 1} (underline) is in the wrong place: it runs up and down, and an underline runs level from the left end to the right end under what it marks`);
    if (it.type === "polyline" && Array.isArray(it.points) && it.points.length > 1 && it.points.every((p) => pair(p) && p[0] === it.points[0][0] && p[1] === it.points[0][1])) return problems.push(`item ${i + 1} (polyline): all its points are the same spot, give the points of the whole line`);
    if (it.type === "polyline" && !Array.isArray(it.points) && pair(it.from) && pair(it.to)) it.type = "line"; // a whole graph went back for it (macOS, 2026-12-27)
    // A stroke through two points, or more on one level row in one direction, is a line, and finds its print as one (snap-marks.js).
    if (it.type === "polyline" && it.on !== "axes" && !it.closed && Array.isArray(it.points) && it.points.every(pair) && straight(it.points)) { const { points, closed, ...rest } = it; it = { ...rest, type: "line", from: points[0], to: points.at(-1) }; }
    if (it.type !== "axes") delete it.shape;
    if (it.type === "rect" && it.on !== "axes") it = rect(it);
    if (["line", "arrow", "underline"].includes(it.type) && it.on !== "axes") it = stroke(it, it.type);
    // {label: "F=10 N", text: "F=1"} on an arrow is its label twice, once cut short (macOS, 2026-12-27).
    if (["line", "arrow"].includes(it.type) && words(it.text) && words(it.label).startsWith(words(it.text)) && pair(it.from)) { const { text, ...rest } = it; it = rest; }
    if (it.type === "circle" && !fin(it.r) && !fin(it.rx) && fin(it.w) && fin(it.h)) it = { ...it, x: it.x + it.w / 2, y: it.y + it.h / 2, rx: it.w / 2, ry: it.h / 2, boxed: true };
    if (HOW_ONLY.test(words(it.label))) delete it.label;
    // "B." as a ring's label is the choice it goes round, not a note: a second "B." stood beside the page's (macOS, 2026-12-26).
    if (it.type === "circle" && it.on !== "axes" && it.text == null && CHOICE.test(words(it.label))) { it.text = words(it.label); delete it.label; }
    const label = words(it.label), silent = ["rect", "circle"].includes(it.type);
    if (label && it.on !== "axes" && (silent || (["line", "arrow", "underline"].includes(it.type) && [...label].length > LONG_LABEL))) {
      notes.push({ type: "text", text: label, ...(it.color && { color: it.color }), beside: items.length });
      delete it.label;
    }
    items.push(it);
  });
  asBox(items, notes);
  if (kindOf(args?.shape) === "arrow" || ARROW.test(said)) asArrow(items, notes);
  // The call's own label says what the marks mean; it used to be read only for a mark without items. Beside words of the
  // call's own it is a title or a report ("marked and explained"), and that was written on the page too (macOS, 2026-12-26).
  const whole = markOnly(said ?? "") ? "" : words(args?.label);
  // Not beside a graph: the graph has its own formula, and the call's label was the reply ("对数函数图像已画出。", macOS, 2026-12-28).
  if (whole && items.length && !items.some((it) => it?.type === "graph" || (it?.graph && typeof it.graph === "object")) && ![...items.filter((it) => it.type === "text" || it.type == null), ...notes].some((it) => words(it.text))) notes.push({ type: "text", text: whole, beside: Math.max(0, items.findIndex((it) => it.type !== "text")) });
  return { items: graphFromValues([...items, ...notes], said ?? ""), problems };
}

const bare = (v) => String(v ?? "").toLowerCase().replace(/\\[a-z]+|[^\p{L}\p{N}]/gu, "");

/**
 * A line under words that are not on the page but were an answer of this run's earlier call is that answer: sent again after a
 * fix, "42" came back as an underline of "42", and stray lines stood where the answers had been (macOS, 2026-12-26).
 * state.wrote keeps the run's text items; words: the look's print, null when it was not read.
 */
export function keepAnswers(items, words, state) {
  if (!state || !Array.isArray(items)) return items;
  const printed = bare((words ?? []).map((l) => (l.tokens ?? []).map((t) => t[0]).join("")).join(" ")), before = state.wrote ?? [];
  const out = items.map((it) => {
    const was = it?.type === "underline" && bare(it.text) && !items.some((o) => o?.type === "text" && bare(o.text) === bare(it.text)) && before.find((o) => bare(o.text) === bare(it.text));
    if (!was || (was.q == null && printed.includes(bare(it.text)))) return it;
    return { ...was, x: fin(it.x) ? it.x : was.x, y: fin(it.y) ? it.y : was.y };
  });
  state.wrote = [...out.filter((it) => it?.type === "text" && it.on !== "axes" && bare(it.text)), ...before];
  return out;
}
