// mark_screen: the planner annotates the user's screen like a pen ("圈出这里", "在这下面划一条线", "画个箭头指着它",
// "circle where my mouse is"). The service publishes one `mark` event on GET /events; the app draws it on its
// click-through point overlay (macOS PointOverlay.swift, Windows PointOverlay.cs) and fades it after `seconds`.
// A ring is drawn by the app (numbered, as point shots); every other shape and freehand drawing arrives as
// `strokes`, polylines in screen coordinates, drawn in red with a white halo. Nothing moves, nothing comes to
// the front, nothing is typed. Shared by every command-bar planner (agent/loop.js, the channel decider,
// delegate.js). Before this tool the planner only had forward_points, so it answered "no annotation tool" (v0.1.36).
import { platform } from "../platform/index.js";
import { boardCall } from "./board-mark.js";
import { wantsBoard } from "./board-words.js";
import { displayAt } from "./display.js";
import { fitFigure, wantsScreenDraw } from "./screen-draw.js";

export const SHAPES = ["ring", "box", "arrow", "underline", "cross", "check", "freehand"];
export const MAX_STROKES = 40, MAX_POINTS = 400, MAX_SECONDS = 30;

export const MARK_HELP = "Draw on the user's screen like a pen, in red, for a few seconds (an on-screen annotation; nothing is clicked or typed). " +
  "Use it when the user asks to circle, mark, underline, point at, highlight or draw on something on screen (圈出, 圈一下, 标出, 划线, 画个箭头, 框出, circle, underline, arrow). " +
  "shape: ring (default), box, arrow (pointing at the spot), underline, cross, check (a tick), or freehand with strokes. " +
  "x and y are screen coordinates as the [Pointer: ... at screen (x, y)] and [Point shots: mark n at screen (x, y)] lines give them; " +
  "leave both out for where the user is pointing now (the newest point mark, else the mouse pointer). " +
  "strokes: freehand polylines, [[[x, y], [x, y], ...], ...] (scribbles, letters, any figure); with relative true they are offsets from the spot, " +
  "so a figure at the user's pointer needs no coordinates (e.g. a star: relative true, strokes around [0, 0]). label: a few words shown with it. " +
  "To write or draw on the screen like a teacher (solve a page, explain a question, write working, draw a figure, annotate a page): look true returns a picture of the screen; " +
  "then one call with items draws everything together in that picture's coordinates, and it stays until the user clears it (clear true wipes it).";

// The board items, in the coordinates of the last look's picture. Kept in one string: the decider pays for it on every request.
export const ITEMS_HELP = "Board items, all drawn at once. Every item: type, color (white, blue, yellow, green, red, orange, purple, black; default blue). " +
  "text {x, y (top-left), q (an answer's question number as printed, \"11\": it helps put the answer on that question's blank; still give x and y at the blank), text (lines split by \\n; LaTeX or plain maths: \\sqrt{12}, \\frac{22\\pi}{5}, x^2, \\angle, \\neq, \\Rightarrow, ^\\circ), size (letter height, default 16)}; " +
  "line / arrow / underline {from: [x, y], to: [x, y], dashed?}; polyline {points: [[x, y], ...]}; circle {x, y, r} or {x, y, rx, ry}; " +
  "a circle, underline, rect, line or arrow (its tip) on print takes text: the printed words it marks, exactly as on the page (\"exhausted\", \"C\", a sentence); it is drawn on them, so its coordinates may be left out unless the text is printed more than once (always give x and y for a choice letter); " +
  "angle {x, y (vertex), from: [x, y], to: [x, y] (a point on each ray), label?} marks the angle between the rays; arc {x, y (centre), from, to (its ends), label?, major?} draws the smaller arc unless major; " +
  "polygon {points} or {x, y, r, sides, rotate?, labels?: one per vertex, first at the top, counter-clockwise}; " +
  "rect {x, y, w, h}; graph {xname, xunit?, yname, yunit?, points: [[x, y], ...] (values, not places on the screen) or lines: [{points, label?}, ...], label? (the formula), marks?: [{x, y, label}]} draws a whole graph with its axes, numbers and guides; " +
  "track {dir: \"down\", \"up\" or \"right\", unit?, name?, stops: [{at: value, label}, ...], spans?: [{from, to, label}]} draws places along a path to scale; graph and track take no coordinates: they and the working (text of several lines) are laid out together in free space; " +
  "a note about a mark is a text item after it, without x and y: it is put in free space beside the mark; point {x, y, open?, label?}; axes (for geometry on a grid) {x, y (origin), unit (pixels per 1), xmin, xmax, ymin, ymax, xticks?, yticks?}: " +
  "after an axes item, on: \"axes\" puts an item's coordinates (and r) in maths units on those axes.";

export const MARK_PROPERTIES = {
  shape: { type: "string", enum: SHAPES, description: "ring (default), box, arrow, underline, cross, check, or freehand (give strokes)" },
  x: { type: "number", description: "Screen x, as in the [Pointer] or [Point shots] line; omit for where the user points" },
  y: { type: "number", description: "Screen y, as in the [Pointer] or [Point shots] line; omit for where the user points" },
  size: { type: "number", description: "Optional radius of the shape around the spot, in screen units (default about 46)" },
  strokes: { type: "array", items: { type: "array", items: { type: "array", items: { type: "number" } } }, description: "Freehand polylines in screen coordinates, or offsets from the spot with relative" },
  relative: { type: "boolean", description: "strokes are offsets from the spot (x, y, or where the user points when they are left out)" },
  label: { type: "string", description: "Optional few words shown with it, in the user's language" },
  seconds: { type: "number", description: "How long it stays (default 6, 2-30)" },
  look: { type: "boolean", description: "Return a picture of the user's screen to write on (its coordinates are the items' coordinates)" },
  items: { type: "array", description: ITEMS_HELP, items: { type: "object" } },
  clear: { type: "boolean", description: "Wipe the writing on the screen first (alone: just wipe it)" },
};

// Offered once the request asks for a mark on screen or a picture on the screen itself (screen-draw.js), or carries point shots.
const MARK = /圈|标出|标注|标记|框出|框一下|指出|高亮|[划画劃].{0,3}[线線]|下划线|箭头|勾出|对勾|打勾|用笔|屏幕上画|涂|標出|標註|標記|劃線|箭頭|\b(circle|highlight|annotate|mark|point out|underline|arrow|scribble)\b/i;
export const wantsMark = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && MARK.test(m.content)) || wantsBoard(messages) || wantsScreenDraw(messages);
/** A mark_screen result as a tool result: the board's look returns {text, image}, every other call a string. */
export const markOut = (r) => (typeof r === "string" ? { text: r } : r);

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const round = ([x, y]) => [Math.round(x), Math.round(y)];

/** Where to draw: the planner's x/y, else the newest point mark, else the pointer the bar sent, else null. */
export function markSpot(args = {}, context = null) {
  if (finite(args.x) && finite(args.y)) return { x: Math.round(args.x), y: Math.round(args.y), from: "planner" };
  const m = Array.isArray(context?.point?.marks) ? context.point.marks.at(-1) : null;
  if (m && finite(m.x) && finite(m.y)) return { x: m.x, y: m.y, from: "point" };
  const p = context?.pointer;
  if (p && finite(p.x) && finite(p.y)) return { x: Math.round(p.x), y: Math.round(p.y), from: "pointer" };
  return null;
}

/** The planner's freehand strokes, cleaned: finite [x, y] points, 2 or more per stroke, capped. */
export function cleanStrokes(strokes) {
  if (!Array.isArray(strokes)) return [];
  return strokes.filter(Array.isArray).slice(0, MAX_STROKES)
    .map((s) => s.filter((p) => Array.isArray(p) && finite(p[0]) && finite(p[1])).slice(0, MAX_POINTS).map(round))
    .filter((s) => s.length >= 2);
}

/** A shape around (x, y) as strokes; r is its radius in screen units. A ring is drawn by the app itself. */
export function shapeStrokes(shape, x, y, r) {
  const pts = (list) => list.map(round);
  switch (shape) {
    case "box": return [pts([[x - r, y - r * 0.7], [x + r, y - r * 0.7], [x + r, y + r * 0.7], [x - r, y + r * 0.7], [x - r, y - r * 0.7]])];
    case "underline": return [pts([[x - r * 1.4, y + r * 0.45], [x + r * 1.4, y + r * 0.45]])];
    case "check": return [pts([[x - r * 0.7, y], [x - r * 0.2, y + r * 0.5], [x + r * 0.8, y - r * 0.6]])];
    case "cross": return [pts([[x - r * 0.6, y - r * 0.6], [x + r * 0.6, y + r * 0.6]]), pts([[x + r * 0.6, y - r * 0.6], [x - r * 0.6, y + r * 0.6]])];
    case "arrow": {
      // From below-left to just short of the spot, so the head points at it without covering it.
      const tip = [x - r * 0.25, y + r * 0.25], tail = [x - r * 2.2, y + r * 2.2], h = r * 0.55;
      return [pts([tail, tip]), pts([[tip[0] - h, tip[1]], tip, [tip[0], tip[1] + h]])];
    }
    default: return [];
  }
}

/**
 * Publishes the mark; returns the text the planner reads. emit: the run's event sink (adds run_id).
 * points: the service's Points (src/point/index.js), used to find the pointer when no spot is known.
 * context.screenDraw (a picture on the screen itself, runs.js): a freehand figure is centred on the display under
 * the pointer, scaled to fit (screen-draw.js fitFigure), and stays the longest time. display: test seam.
 */
export async function markScreen({ args = {}, context = null, emit, points = null, os = platform.name, take, display = displayAt, picture, state, norm = context?.board?.norm ?? false }) {
  const board = await boardCall(args, emit, { os, norm, take, picture, state }); // picture, state: aim.js // take: the screen capture (test seam)
  if (board) return board;
  // {} where a page is to be solved drew a ring at the pointer and answered "ok" six times; nothing was written (macOS, 2026-12-27).
  if (!Object.keys(args ?? {}).length && wantsBoard([{ role: "user", content: String(state?.said ?? "") }])) return 'error: nothing was drawn: the call was empty. Call mark_screen with items: the working as one {type: "text", text}, and a figure as one {type: "graph", ...} or {type: "track", ...}.';
  let strokes = cleanStrokes(args.strokes);
  let relative = args.relative === true;
  const shape = SHAPES.includes(args.shape) ? args.shape : strokes.length ? "freehand" : "ring";
  let spot = markSpot(args, context);
  const onDisplay = !!context?.screenDraw && shape === "freehand" && strokes.length > 0;
  if (onDisplay) {
    const screen = await display(spot ?? { x: 0, y: 0 }, os);
    if (screen) {
      strokes = fitFigure(strokes, screen);
      spot = { x: Math.round(screen.x + screen.width / 2), y: Math.round(screen.y + screen.height / 2), from: "screen" };
      relative = false;
    }
  }
  if (!spot && !relative && shape === "freehand" && strokes.length) spot = { x: strokes[0][0][0], y: strokes[0][0][1], from: "planner" };
  if (!spot && points) {
    // No coordinates and no pointer from the bar (an MCP caller, a typed request with the pointer over the bar):
    // a point shot finds the pointer and keeps a picture of what was marked.
    try {
      const r = await points.capture({ said: clip(args.label, 120) || undefined, source: "agent" });
      if (finite(r?.mark?.x) && finite(r?.mark?.y)) spot = { x: r.mark.x, y: r.mark.y, from: "pointer" };
    } catch { /* no shot: said below */ }
  }
  if (!spot) return "error: no spot to mark: give x and y (screen coordinates)";
  if (relative) strokes = strokes.map((st) => st.map(([dx, dy]) => [spot.x + dx, spot.y + dy]));
  if (shape === "freehand" && !strokes.length) return "error: freehand needs strokes: [[[x, y], [x, y], ...], ...] in screen coordinates";
  // Windows screen coordinates are physical pixels: the same look needs about 1.5x the macOS points.
  const r = Math.min(400, Math.max(12, finite(args.size) ? args.size : os === "win32" ? 64 : 46));
  const drawn = shape === "freehand" ? strokes : [...shapeStrokes(shape, spot.x, spot.y, r), ...strokes];
  const seconds = onDisplay ? MAX_SECONDS : Math.min(MAX_SECONDS, Math.max(2, finite(args.seconds) ? args.seconds : 6));
  const label = clip(args.label, 80);
  emit({ type: "mark", x: spot.x, y: spot.y, seconds, shape, ...(drawn.length && { strokes: drawn }), ...(label && { label }) });
  const where = spot.from === "screen" ? "centred on the user's screen" : spot.from === "point" ? "where the user pointed" : spot.from === "pointer" ? "at the mouse pointer" : "there";
  const what = shape === "freehand" ? `${drawn.length} freehand stroke(s)` : `a red ${shape}`;
  return `ok: ${what} is shown on the user's screen at (${spot.x}, ${spot.y}), ${where}, for ${seconds} s. Tell the user it is marked; do not take a screenshot to check it.`;
}

/** A mark_screen result as MCP tool content (the channel decider, delegated runs): the look's picture goes as an image. */
export function mcpMark(r) {
  const o = markOut(r), err = o.text.startsWith("error");
  const image = o.image ? [{ type: "image", data: o.image.toString("base64"), mimeType: o.image[0] === 0xff ? "image/jpeg" : "image/png" }] : [];
  return { content: [{ type: "text", text: o.text }, ...image], ...(err && { isError: true }) };
}
