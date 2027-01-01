// One sentence that may hold several tasks is split by a small model (sched.js split), which takes 1.5 to 2 s and nearly
// always finds one task. The run used to start after that answer. Now it starts at once and plans its first turn while
// the split is asked; nothing of that turn is shown or run until the answer is in:
//   - one task: the held text and tool calls are passed on, and the turn goes on as if it had just arrived;
//   - several: the turn is dropped unseen, the run takes the first task's words and plans again, and the scheduler
//     starts the others, as before.
// The gate sits on the run's brain and, for a planner swapped in meanwhile (fallback.js), on its tool calls.
import { isCorrection } from "../apps/words.js";
import { boardWords } from "../point/board-words.js";
import { wantsDraw, wantsMark } from "./tools.js";
import { withContext, ASK_LEAD } from "./thread.js";
import { REPEAT_NOTE, RepeatCheck } from "./repeat.js";
import { isSpoken } from "./audio-words.js";

/** Whether a run may plan these words before they are split: not when starting it twice would show or change something. */
export function canPlanAhead(instruction, context) {
  const asked = [{ role: "user", content: instruction }];
  return !context?.point && !isCorrection(instruction) && !boardWords(instruction) && !wantsDraw(asked) && !wantsMark(asked);
}

const aborted = (signal) => new Promise((_, no) => { if (signal?.aborted) no(signal.reason); else signal?.addEventListener("abort", () => no(signal.reason), { once: true }); });

/**
 * Holds `run`'s first turn until `split` (a promise of the task list, never rejecting) answers. onParts(parts) is called
 * at once when there are several and the user has not stopped the run. systemOf(words): the system prompt for them.
 */
export function planAhead(run, split, { onParts, systemOf } = {}) {
  let settled = false, rest = null; // rest: the first task's words, until the run has taken them
  const held = split.then((parts) => {
    settled = true;
    if (parts.length < 2 || run.stopped) return;
    rest = parts[0];
    run.instruction = parts[0];
    run.said[0] = parts[0];
    onParts?.(parts);
  });
  const brain = run.brain, turn = brain.turn.bind(brain), exec = run.exec.bind(run);

  brain.turn = async (req) => {
    if (settled && !rest) return turn(req);
    if (!settled) {
      const ctl = new AbortController(), late = [];
      let open = false;
      const hold = (fn) => fn && ((...a) => { if (open) fn(...a); else late.push(() => fn(...a)); });
      const first = turn({ ...req, signal: req.signal ? AbortSignal.any([req.signal, ctl.signal]) : ctl.signal, onText: hold(req.onText), onThought: hold(req.onThought), onRetry: hold(req.onRetry), onToolCall: hold(req.onToolCall) });
      first.catch(() => {}); // read below, or dropped with the turn
      await Promise.race([held, aborted(req.signal)]);
      if (!rest) { open = true; for (const f of late) f(); return first; }
      ctl.abort(new Error("split"));
    }
    await takeFirst();
    return turn({ ...req, messages: run.view(), tools: run.tools() });
  };
  run.exec = async (call, signal, ...more) => {
    if (!settled) await Promise.race([held, aborted(signal).catch(() => {})]);
    if (rest) { await takeFirst(); return { call, text: `cancelled: this task is now only "${run.instruction}"; the rest of the request runs beside it. Plan it again.` }; }
    return exec(call, signal, ...more);
  };

  // The run's messages as if it had started with the first task's words; what the user added meanwhile stays.
  async function takeFirst() {
    rest = null;
    const t = run.thread, words = run.instruction;
    const added = t.log.slice(run.runStart).filter((m) => m.meta?.kind === "steer");
    t.log.length = run.runStart;
    run.repeat = isSpoken(words) ? null : t.asked.repeats(words);
    if (!isSpoken(words)) run.verifier.repeat = new RepeatCheck(run.repeat);
    if (systemOf) run.system = systemOf(words);
    const seen = run.screen ? await run.screen().catch(() => "") : "", said = withContext(words, run.context);
    t.push({ role: "user", content: (seen ? `${seen}\n` : "") + (run.repeat ? `${REPEAT_NOTE}\n` : "") + said }, { kind: "instruction", run: run.id });
    run.askFirst = said.includes(ASK_LEAD);
    for (const m of added) t.push({ role: m.role, content: m.content }, m.meta);
  }
}
