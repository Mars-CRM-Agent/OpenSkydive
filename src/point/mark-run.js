// mark_screen inside a run of the built-in agent (agent/loop.js): which picture the planner's coordinates come from,
// and whether what it drew is what it says. Measured on a user's Mac, 2026-12-25 (Mars-Live, 23 runs): marks placed by
// an earlier run's picture, words left out or over the page, and "marked it again" from a run that called no tool, all
// ended as done. The state of a run is dropped with its final event.
import { imageSize } from "../vision/grounding.js";
import { unfinished } from "../agent/repeat.js";
import { notDoneClaim } from "../agent/verify.js";
import { platformLook, readLook } from "./look.js";
import { markOut, markScreen, wantsMark } from "./mark.js";
import { boardLook } from "./board-mark.js";
import { classicToItem, MARK_FIRST, EXPLAIN, requestOf, requiresStroke } from "./page-mark.js";
import { dropMarkState, gridOf, markState, noteLook } from "./mark-state.js";

/** May this run draw on the screen? Its words ask for it, it carries point shots, or it follows a request that did (runs.js). */
export const marks = (run) => !!run.context?.point?.batch || !!run.context?.marked || wantsMark(run.saidMessages());

/** After an observe or an action: the window picture the planner now reads coordinates from, and a look taken with it. */
export async function noteWindow(run, app, image, text) {
  if (!marks(run)) return;
  const quoted = /on-device OCR of a (\d+)x(\d+) frame/.exec(text ?? ""), size = image ? imageSize(image) : quoted ? { width: +quoted[1], height: +quoted[2] } : null;
  const frame = size ? await Promise.resolve(run.rt?.engine?.x?.windowFrame?.(app)).catch(() => null) : null;
  if (!(frame?.width > 0 && frame.height > 0)) return;
  const norm = !quoted && gridOf(run);
  // Taken now, read later: the page may scroll while the planner thinks (aim.js follow).
  const look = readLook({ norm: false, frame, take: run.take ?? platformLook() }).then((r) => { r.look.frame = frame; r.look.words(); return r.look; }, () => null);
  markState(run).picture = { kind: "window", app, width: size.width, height: size.height, frame, norm, look };
}

/** One mark_screen call of a run, as a tool result {text, image?}. */
export async function runMark(run, args) {
  const st = markState(run), said = requestOf(run.saidMessages().slice(st.from ?? 0).map((m) => m.content)) ?? run.saidMessages().at(-1)?.content, classic = classicToItem(args, { said, context: run.context });
  st.said = said; // the words of this request, for the print they name (quoted.js)
  if (classic?.error && !(st.refused > 0)) {
    st.refused = 1;
    const seen = await boardLook({ norm: gridOf(run), ...(run.take && { take: run.take }) });
    if (seen.image) noteLook(run);
    return { text: `error: nothing was drawn: ${classic.error}${seen.image ? ` The picture that follows is the user's screen now.${MARK_FIRST}` : ""}`, ...(seen.image && { image: seen.image }) };
  }
  if (classic?.args) args = classic.args;
  const items = Array.isArray(args.items) && args.items.length > 0;
  // A picture drawn on the bare screen (screen-draw.js) reads no page: its coordinates are the screen's.
  const picture = run.context?.screenDraw ? undefined : st.picture;
  const r = markOut(await markScreen({ args, context: run.context, emit: run.emit, norm: gridOf(run), points: run.rt.points, picture, state: st, ...(run.take && { take: run.take }) }));
  st.held = items && /^error: .*nothing was drawn/is.test(r.text ?? "") ? args : null;
  if (classic?.error) st.last = { drawn: true, texts: 0, left: [`the mark is in the wrong place: ${classic.error}`] };
  if (args.look === true && !items && r.image) noteLook(run);
  if (st.sent) { noteLook(run, st.sent); st.sent = null; }
  else if (items && st.last?.look) { const seen = await st.picture?.look; if (seen) seen.drawn = st.last.look.drawn; }
  return r;
}

/**
 * A run whose planner says nothing after its drawing was sent back: that drawing, as far as it can be drawn, and what the planner
 * reads then; null when there is none. The user waited 26 s for an empty screen (macOS, 2026-12-27).
 */
export async function drawHeld(run) {
  const st = markState(run), args = st.held;
  if (!args || st.drawn) return null;
  st.refused = Math.max(2, st.refused);
  const r = await runMark(run, args);
  st.held = null;
  return st.drawn ? `You replied with nothing, so your last items were drawn as they were. mark_screen says: ${r.text} Answer the user in one or two sentences.` : null;
}

const CLAIM = /(已|已经|已經|重新|都|帮你|幫你|给你|為你|为你)[^。！？.!?]{0,10}(标|標|圈|画|畫|框|划|劃|写在|寫在)|(标注|标出|标记|標註|標出|標記|圈出|圈|框出|画|畫|划|劃)(好|上|出来|完)?了|\b(marked|circled|highlighted|underlined|annotated|boxed|drew|drawn)\b/i;
const DENIED = /无法|不能|没能|沒能|没有|沒有|未能|找不到|\b(can't|cannot|could not|couldn't|unable|did not|didn't|not)\b/i;
const SERIOUS = /covers print|off the (picture|screen)|runs out of|left out|unknown type|required|not found|no type|not an object|nothing (was drawn|to draw)|wrong place|was not written|figure asked for is missing|still not right/;

/** What still separates the drawing from the request, or null. answer: the words the run wants to end with. */
export function markGap(run, answer) {
  // The instructions before st.from are done and checked (agent/settle.js): what was drawn for them says nothing here.
  const st = markState(run), from = st.from ?? 0, said = (run.said ?? []).slice(from), asked = wantsMark(run.saidMessages().slice(from));
  if (!asked && !run.context?.marked && !(from && wantsMark(run.saidMessages()))) return null;
  // Marked in the app itself (a yellow row in a sheet) is a mark too; a mark_screen call that drew nothing is not.
  if (!st.drawn) return !(run.verifier?.acted && !st.last) && CLAIM.test(answer) && !DENIED.test(answer)
    ? "nothing is drawn on the screen in this request, and your answer says it is. Call mark_screen now to draw it (look true first if you have no picture of the screen)" : null;
  const left = (st.last?.left ?? []).filter((n) => SERIOUS.test(n));
  if (left.length) return `the marks are not right yet: ${left.slice(0, 4).join("; ")}. Call mark_screen once more with clear true and every item: shorter words, in free space, and printed words named with text`;
  if (asked && st.board && !st.strokes && requiresStroke(said.join("\n"))) return "only words are drawn, and no mark shows what they are about. Call mark_screen with clear true, a rect or underline whose text is the printed words, and the same words as a text item";
  if (asked && st.board && !st.texts && said.some((w) => EXPLAIN.test(w))) return "the user asked for your words on the screen as well, and only the marks are drawn. Call mark_screen with clear true, the same marks, and a text item with the short analysis (no x and y: it is placed beside the mark)";
  return null;
}

/** Counts what a run draws, and holds back an answer that says more than the screen shows: once back, then not done. */
export function guardMarks(run) {
  const emit = run.emit, st = markState(run);
  run.emit = (e) => {
    if (e?.type === "mark") {
      if (e.clear) st.drawn = st.texts = st.strokes = 0;
      if (e.board || (e.shape && e.shape !== "board")) st.drawn++;
      // A text's backing plate is a filled path of the text's own item, no mark: "balloon" alone was drawn for "frame the
      // balloon", and the run said framed (Windows, 2026-12-29).
      const words = new Set((e.board?.texts ?? []).map((t) => t.item));
      if (e.shape !== "board" || e.board?.paths?.some((p) => !p.casing && !(p.fill && words.has(p.item)))) st.strokes++;
      if (e.board) { st.board = true; st.texts += e.board.texts?.length ?? 0; }
      if (e.label) st.texts++;
    }
    if (e?.type === "final") dropMarkState(run);
    return emit(e);
  };
  const v = run.verifier, review = v?.review?.bind(v);
  if (!review) return;
  let asked = false;
  // New words in the same run: once more back for them, and after an answer that stands the count starts again.
  const { steered, settle } = v;
  if (steered) v.steered = () => { asked = false; return steered.call(v); };
  if (settle) v.settle = (n) => { Object.assign(st, { from: n, unfound: null, drawn: 0, texts: 0, strokes: 0, board: false, last: null, figure: false, working: false }); return settle.call(v, n); };
  v.review = async (tools, judge, answer = "", ...rest) => {
    const gap = notDoneClaim(answer, (run.said ?? []).slice(st.from ?? 0)) ? null : markGap(run, answer);
    if (gap && !asked) { asked = true; return { push: `Not finished: ${gap}; then answer. If it cannot be shown, say so plainly.` }; }
    if (gap) return { end: unfinished(run.said ?? []) };
    return review(tools, judge, answer, ...rest);
  };
}
