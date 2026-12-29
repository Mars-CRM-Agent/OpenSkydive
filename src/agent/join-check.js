// A take that only became a request because it was joined with the take held before it (intent.js HeldTake, JOIN_PROMPT)
// is judged once more as one sentence before it starts or steers a run. Windows test PC, 2026-12-28: the app's audio
// stalled 3 s mid-sentence, Mars Voice ended the burst there ("the app sent no audio", voice/mars-relay.js), and one
// line of talk came as "他。他现在。读。屏幕。上的。" then "表头。"; the first was left out and held, the second was judged
// with it and the joined "it is reading the table header" came back a request that steered the drawing in progress.
// Judged whole, with the full stops a cut stream puts between words taken out, such a line reads as talk. A joined
// request that the local rule already takes (intent-local.js quickVerdict) needs no second call; a second judge that
// fails or does not answer leaves the first verdict.
import { joinTakes } from "./intent.js";
import { quickVerdict, unpause } from "./intent-local.js";

/**
 * `verdict`: the joined take's verdict; `before`: the held take; `text`: the new take; `judge(whole)`: resolves a
 * verdict for the whole sentence alone ({instruction, by}). Resolves `verdict`, or a "left out" one when the whole
 * sentence reads as talk.
 */
export async function confirmJoin(verdict, { before, text, judge }) {
  if (!verdict?.instruction || !verdict.joined || !before) return verdict;
  const whole = joinTakes(unpause(before), unpause(text)); // each take on its own: the stop between them may end a sentence
  if (quickVerdict(whole)) return verdict;
  let again = null;
  try { again = await judge(whole); } catch { return verdict; }
  if (again?.by !== "model" || again.instruction) return verdict;
  return { ...verdict, instruction: false, joined: false, by: "model", reason: "joined with the take before, the whole sentence reads as talk", rejoined: true };
}
