// Point shots in a command-bar request: when the words point ("this", "这个"), the bar sent where the
// pointer was and the user asked for it (to mark the screen, "截图标注这个", or to send what they point at,
// "把这个发给 X"; src/point/invoke.js), the shot is taken before the run starts, so it shows the screen the
// user was looking at, not the screen after the planner's first move. Pointing words alone never take one:
// the planner still reads "this" from the pointer context, with no shot, no ring and no file. The bar may have taken shots itself
// during the take (clicks, words heard while speaking): it then sends context.point = {batch} and
// no shot is added here. The planner sees one line naming the shots and their files.
import { isDeictic } from "./deixis.js";
import { invokesMarks } from "./invoke.js";
import { asksToSend } from "./agent-tool.js";

const finite = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);

// The context with context.point filled in: {batch, dir, notes, marks: [{n, x, y, said, marked}]}.
// Never throws: a failed shot is logged and leaves context.point = {missed: why}, which the planner tells the user.
export async function withPointShots(points, instruction, context, log = () => {}) {
  if (!points || !context || typeof context !== "object") return context;
  try {
    if (context.point?.batch || context.point?.taken) {
      // A shot the bar asked for may still be on its way (taken without batch): wait for it.
      await points.queue;
      const missed = points.missed();
      const b = missed && !context.point.batch ? null : points.describe(context.point.batch ?? null, instruction);
      return b || missed ? { ...context, point: { ...(b && summary(b, modeOf(points, context))), ...(missed && { missed }) } } : context;
    }
    // The bar's point shots are off ({shots: false}): only an explicit request to mark takes one here.
    if (context.point === false || !finite(context.pointer) || !wantsShot(instruction)) return context;
    if (context.point?.shots === false && !invokesMarks(instruction)) return context;
    const r = await points.capture({
      x: context.pointer.x, y: context.pointer.y, said: instruction, source: "voice",
      app: context.app_name ?? context.app, window: context.window_title,
    });
    const b = points.describe(r.batch, instruction);
    return { ...context, point: summary(b, modeOf(points, context)) };
  } catch (e) {
    log(`point: no shot for the request: ${e.message}`);
    const missed = points.missed();
    return missed ? { ...context, point: { missed } } : context;
  }
}

// A shot for words that point and ask for one: marking ("圈一下这里") or sending ("把这个发给 QA").
export const wantsShot = (text) => isDeictic(text) && (invokesMarks(text) || asksToSend(text));

// The forward mode the bar's setting sent (context.point.mode), else config.json's.
const MODES = new Set(["background", "paste"]);
const modeOf = (points, context) => (MODES.has(context.point?.mode) ? context.point.mode : points.cfg?.forward?.mode ?? "background");

const summary = (b, mode = "background") => ({
  batch: b.batch, dir: b.dir, notes: `${b.dir}/notes.md`, mode,
  marks: b.marks.map((m) => ({ n: m.n, x: m.x, y: m.y, ...(m.said && { said: m.said }), marked: m.marked })),
});

// "[Point shots: ...]" for the planner, or "".
export function pointLine(c) {
  const p = c?.point;
  const missed = p?.missed ? `[Point shot not taken: ${p.missed}. Tell the user that, in their language, and never send or describe an earlier shot in its place.]` : "";
  if (!p?.batch || !Array.isArray(p.marks) || !p.marks.length) return missed;
  const marks = p.marks.map((m) => `mark ${m.n} at screen (${m.x}, ${m.y}): ${m.marked}`).join("; ");
  return `[Point shots: while speaking the user pointed at the screen; OpenSkydive saved batch ${p.batch} (${marks}; notes ${p.notes}). ` +
    `These marks are what "this"/"here" mean. Pointing alone is not a request to operate that app: if the user wants them sent or pasted somewhere, call forward_points (forward mode: ${p.mode ?? "background"}); to circle or mark that spot on screen (圈出, 标出, circle), call mark_screen; otherwise answer from the shots.]${missed && ` ${missed}`}`;
}
