// An answer the output limit cut off (finish_reason "length" on a turn with text and no tool call)
// does not end the run: the model is asked to go on from where it stopped, up to MAX_CONTINUES
// times, and the parts are joined into one answer (#135). The thread keeps each part once: the
// earlier parts as assistant messages, the last one as the run's answer.
export const MAX_CONTINUES = 3;
export const CONTINUE = "Your answer was cut off by the output limit. Continue exactly where it stopped: do not repeat anything or start over.";

// A part as streamed, thought tags removed but its edge spaces kept, so the parts join as written.
const part = (r) => String(r.raw ?? r.text ?? "").replace(/<thought>[\s\S]*?<\/thought>/g, "").replace(/<\/?thought>/g, "");

// After a turn: true when the run must ask for the rest (the part and the request are on the thread);
// otherwise r.text becomes the whole answer so far.
export function goOn(run, t, r, results) {
  if (results.length) { run.partial = ""; return false; }
  if (r?.text && r.finishReason === "length" && (run.continues ?? 0) < MAX_CONTINUES) {
    run.continues = (run.continues ?? 0) + 1;
    run.partial = ((run.partial ?? "") + part(r)).trimStart();
    t.push({ role: "assistant", content: r.text }, { kind: "partial", run: run.id });
    t.push({ role: "user", content: CONTINUE }, { kind: "nudge", run: run.id });
    return true;
  }
  if (run.partial && r) r.text = (run.partial + part(r)).trim();
  return false;
}

// What the thread logs as the answer: the text after the parts it already holds.
export function answerTail(run, text) {
  return run.partial && typeof text === "string" && text.startsWith(run.partial) ? text.slice(run.partial.length).trim() : text;
}
