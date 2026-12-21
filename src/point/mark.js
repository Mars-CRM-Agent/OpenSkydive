// mark_screen: the planner circles a spot on the user's screen ("圈出这里", "圈出鼠标所在的位置",
// "circle where my mouse is"). The service publishes one `mark` event on GET /events; the app draws a
// numbered red ring there on its click-through point overlay (macOS PointOverlay.swift, Windows
// PointOverlay.cs) and fades it after `seconds`. Nothing moves, nothing comes to the front, nothing is
// typed. Shared by every command-bar planner (agent/loop.js, the channel decider, delegate.js).
// Before this tool the planner only had forward_points, so it answered "no annotation tool" (v0.1.36).

export const MARK_HELP = "Circle a spot on the user's screen with a red ring that stays a few seconds (an on-screen annotation, nothing is clicked or typed). " +
  "Use it when the user asks to circle, mark, highlight or point out something on screen (圈出, 圈一下, 标出, 标注, 框出, circle, highlight). " +
  "x and y are screen coordinates as the [Pointer: ... at screen (x, y)] and [Point shots: mark n at screen (x, y)] lines give them; " +
  "leave both out to circle where the user is pointing now (the newest point mark, else the mouse pointer). label: a few words shown under the ring.";

export const MARK_PROPERTIES = {
  x: { type: "number", description: "Screen x, as in the [Pointer] or [Point shots] line; omit for where the user points" },
  y: { type: "number", description: "Screen y, as in the [Pointer] or [Point shots] line; omit for where the user points" },
  label: { type: "string", description: "Optional few words shown under the ring, in the user's language" },
  seconds: { type: "number", description: "How long the ring stays (default 6, 2-30)" },
};

// Offered once the request asks for a mark on screen, or carries point shots.
const MARK = /圈|标出|标注|标记|框出|框一下|指出|高亮|標出|標註|標記|\b(circle|highlight|annotate|mark|point out)\b/i;
export const wantsMark = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && MARK.test(m.content));

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Where to draw: the planner's x/y, else the newest point mark, else the pointer the bar sent, else null. */
export function markSpot(args = {}, context = null) {
  if (finite(args.x) && finite(args.y)) return { x: Math.round(args.x), y: Math.round(args.y), from: "planner" };
  const m = Array.isArray(context?.point?.marks) ? context.point.marks.at(-1) : null;
  if (m && finite(m.x) && finite(m.y)) return { x: m.x, y: m.y, from: "point" };
  const p = context?.pointer;
  if (p && finite(p.x) && finite(p.y)) return { x: Math.round(p.x), y: Math.round(p.y), from: "pointer" };
  return null;
}

/**
 * Publishes the mark; returns the text the planner reads. emit: the run's event sink (adds run_id).
 * points: the service's Points (src/point/index.js), used to find the pointer when no spot is known.
 */
export async function markScreen({ args = {}, context = null, emit, points = null }) {
  let spot = markSpot(args, context);
  if (!spot && points) {
    // No coordinates and no pointer from the bar (an MCP caller, a typed request with the pointer over the bar):
    // a point shot finds the pointer and keeps a picture of what was circled.
    try {
      const r = await points.capture({ said: clip(args.label, 120) || undefined, source: "agent" });
      if (finite(r?.mark?.x) && finite(r?.mark?.y)) spot = { x: r.mark.x, y: r.mark.y, from: "pointer" };
    } catch { /* no shot: said below */ }
  }
  if (!spot) return "error: no spot to circle: give x and y (screen coordinates)";
  const seconds = Math.min(30, Math.max(2, finite(args.seconds) ? args.seconds : 6));
  const label = clip(args.label, 80);
  emit({ type: "mark", x: spot.x, y: spot.y, seconds, ...(label && { label }) });
  const where = spot.from === "point" ? "where the user pointed" : spot.from === "pointer" ? "at the mouse pointer" : "there";
  return `ok: a red ring is shown on the user's screen at (${spot.x}, ${spot.y}), ${where}, for ${seconds} s. Tell the user it is circled; do not take a screenshot to check it.`;
}
