// Point shots in a command-bar request: when the words point ("this", "这个") and the bar sent where
// the pointer was, the shot is taken before the run starts, so it shows the screen the user was
// looking at, not the screen after the planner's first move. The bar may have taken shots itself
// during the take (clicks, words heard while speaking): it then sends context.point = {batch} and
// no shot is added here. The planner sees one line naming the shots and their files.
import { isDeictic } from "./deixis.js";
import { isLongShot } from "./stitch.js";

const finite = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);

// The context with context.point filled in: {batch, dir, notes, marks: [{n, x, y, said, marked}]}.
// Never throws: a failed shot leaves the context as it was and is logged.
export async function withPointShots(points, instruction, context, log = () => {}) {
  if (!points || !context || typeof context !== "object") return context;
  try {
    if (context.point?.batch || context.point?.taken) {
      // A shot the bar asked for may still be on its way (taken without batch): wait for it.
      await points.queue;
      await addLongShot(points, context.point.batch ?? null, instruction, context);
      const b = points.describe(context.point.batch ?? null, instruction);
      return b ? { ...context, point: summary(b, modeOf(points, context)) } : context;
    }
    const long = isLongShot(instruction) && !!points.long;
    if (context.point === false || !finite(context.pointer) || (!isDeictic(instruction) && !long)) return context;
    const r = await points.capture({
      x: context.pointer.x, y: context.pointer.y, said: instruction, source: "voice", long,
      app: context.app_name ?? context.app, window: context.window_title,
    });
    const b = points.describe(r.batch, instruction);
    return { ...context, point: summary(b, modeOf(points, context)) };
  } catch (e) {
    log(`point: no shot for the request: ${e.message}`);
    return context;
  }
}

// "截一张长截图" said while the bar already took shots: one long shot of the window under the pointer
// (or under the last mark) joins that batch, once.
async function addLongShot(points, batch, instruction, context) {
  if (!points.long || !isLongShot(instruction)) return;
  const b = points.get(batch);
  if (b?.marks.some((m) => m.long)) return;
  const at = finite(context.pointer) ? context.pointer : b?.marks.at(-1);
  if (!finite(at)) return;
  await points.capture({ x: at.x, y: at.y, said: instruction, source: "voice", long: true, batch: b?.batch });
}

// The forward mode the bar's setting sent (context.point.mode), else config.json's.
const MODES = new Set(["background", "paste"]);
const modeOf = (points, context) => (MODES.has(context.point?.mode) ? context.point.mode : points.cfg?.forward?.mode ?? "background");

const summary = (b, mode = "background") => ({
  batch: b.batch, dir: b.dir, notes: `${b.dir}/notes.md`, mode,
  marks: b.marks.map((m) => ({ n: m.n, x: m.x, y: m.y, ...(m.said && { said: m.said }), ...(m.long && { long: true }), marked: m.marked })),
});

// "[Point shots: ...]" for the planner, or "".
export function pointLine(c) {
  const p = c?.point;
  if (!p?.batch || !Array.isArray(p.marks) || !p.marks.length) return "";
  const marks = p.marks.map((m) => `mark ${m.n} at screen (${m.x}, ${m.y})${m.long ? " (a long screenshot: the whole scrolled window)" : ""}: ${m.marked}`).join("; ");
  return `[Point shots: while speaking the user pointed at the screen; OpenSkydive saved batch ${p.batch} (${marks}; notes ${p.notes}). ` +
    `These marks are what "this"/"here" mean. Pointing alone is not a request to operate that app: if the user wants them sent or pasted somewhere, call forward_points (forward mode: ${p.mode ?? "background"}); otherwise answer from the shots.]`;
}
