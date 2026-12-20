// Point shots in a command-bar request: when the words point ("this", "这个") and the bar sent where
// the pointer was, the shot is taken before the run starts, so it shows the screen the user was
// looking at, not the screen after the planner's first move. The bar may have taken shots itself
// during the take (clicks, words heard while speaking): it then sends context.point = {batch} and
// no shot is added here. The planner sees one line naming the shots and their files.
import { isDeictic } from "./deixis.js";

const finite = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);

// The context with context.point filled in: {batch, dir, notes, marks: [{n, x, y, said, marked}]}.
// Never throws: a failed shot leaves the context as it was and is logged.
export async function withPointShots(points, instruction, context, log = () => {}) {
  if (!points || !context || typeof context !== "object") return context;
  try {
    if (context.point?.batch || context.point?.taken) {
      // A shot the bar asked for may still be on its way (taken without batch): wait for it.
      await points.queue;
      const b = points.describe(context.point.batch ?? null, instruction);
      return b ? { ...context, point: summary(b) } : context;
    }
    if (context.point === false || !finite(context.pointer) || !isDeictic(instruction)) return context;
    const r = await points.capture({
      x: context.pointer.x, y: context.pointer.y, said: instruction, source: "voice",
      app: context.app_name ?? context.app, window: context.window_title,
    });
    const b = points.describe(r.batch, instruction);
    return { ...context, point: summary(b) };
  } catch (e) {
    log(`point: no shot for the request: ${e.message}`);
    return context;
  }
}

const summary = (b) => ({
  batch: b.batch, dir: b.dir, notes: `${b.dir}/notes.md`,
  marks: b.marks.map((m) => ({ n: m.n, x: m.x, y: m.y, ...(m.said && { said: m.said }), marked: m.marked })),
});

// "[Point shots: ...]" for the planner, or "".
export function pointLine(c) {
  const p = c?.point;
  if (!p?.batch || !Array.isArray(p.marks) || !p.marks.length) return "";
  const marks = p.marks.map((m) => `mark ${m.n} at screen (${m.x}, ${m.y}): ${m.marked}`).join("; ");
  return `[Point shots: while speaking the user pointed at the screen; OpenSkydive saved batch ${p.batch} (${marks}; notes ${p.notes}). ` +
    "These marks are what \"this\"/\"here\" mean. Pointing alone is not a request to operate that app: if the user wants it sent to a bot or a model, call forward_points; otherwise answer from the shots.]";
}
