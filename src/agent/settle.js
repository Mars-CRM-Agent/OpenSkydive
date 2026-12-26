// New words that arrive as a run answers (loop.js). A run that had already done its task could end as
// "Error: steered": a run that opened an app and found a chat answered after 22 turns, a new sentence came 2 s later while the
// answer was being checked, and the check's aborted model call ended the run as an error (v0.1.57, 2026-12-25).
// Now a steer never aborts an answer under check (AgentRun.steer): the check finishes first, then
// - an answer that stands is the result of the instructions before the new words: it is kept in the thread,
//   those instructions are settled (ledger.js: a later verdict lists them as checked done), and the run goes
//   on with the new words as its next instruction;
// - an answer that does not stand goes on with the new words too (they may correct it); the instruction it
//   failed stays open, so the run still ends not done when nothing fixes it.
// A steer abort that escapes some other step resumes the run's turns (steeredOut): a steer is never an error.

/** True for the abort error of a steer the run has not yet taken in. */
export function steeredOut(run, e) {
  return !run.stopped && !run.result && run.inbox.length > 0 && !!run.ctl?.signal.aborted && /^steered/.test(e?.message ?? "");
}

/** After an answer was checked (back: Verifier.review's result, or null when it stands): true when new words wait and
 *  the run goes on with them, never ending; false when the run carries on as before (no new words, or the check sends
 *  it back). Only an answer that stands and does not itself say "not done" settles the instructions before the words. */
export function settleAnswer(run, back, text, claimsNotDone = false) {
  if (!run.inbox.length || back?.push) return false;
  if (!back?.end && !claimsNotDone && text) {
    const n = run.said.length - run.inbox.length;
    run.verifier.settle(n);
    if (!run.stateful) run.thread.push({ role: "assistant", content: text }, { kind: "answer", run: run.id }); // a live session heard its own answer
    run.emit({ type: "settled", n });
  }
  return true;
}
