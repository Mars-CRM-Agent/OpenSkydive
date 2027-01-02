// Closing-call skip (on by default; off with config agent.skipClosingCall: false or OPENSKYDIVE_SKIP_CLOSING=0). A run
// that finishes with a native tool call usually spends one more model turn only to say it is done. With
// the switch on, native tools that can be read back take an optional done_message: the planner writes the
// answer together with the call that it says finishes the whole request. The run then ends with that
// answer only when all of these hold, and otherwise asks the model as before:
//   - every call of the turn succeeded, and the last one carries done_message;
//   - the app or file system reads back what that call asked for (native-tools/readback.js), read after
//     the call, never taken from the tool's own result text;
//   - no user message is waiting, no check verdict said NOT DONE, and no app changed by clicks or typing is
//     still unchecked (those keep the answer check of verify.js).
// A failed readback is told to the model, so it fixes or reports the gap instead of answering "done".
// The note and done_message go only into a request that offers a tool with a readback (speedNote below).
import { isNativeTool } from "./native-tools/index.js";
import { hasReadback, readback } from "./native-tools/readback.js";
import { ACTS, CLOSE_JUDGED_NOTE, closeJudged } from "./close-judged.js";
import { guardTurns, mergeNote, mergeStepsOn, withCombined } from "./merge.js";

// The environment, when set, wins over the config: "0" turns the switch off, anything else on.
export const skipClosingOn = (settings, env = process.env) => (env.OPENSKYDIVE_SKIP_CLOSING ? env.OPENSKYDIVE_SKIP_CLOSING !== "0" : settings?.skipClosingCall !== false);

export const CLOSING_NOTE = "\n\nIf your last call finishes everything the user asked, put the answer for the user (in their language) in its " +
  "done_message; the run ends once the app confirms it. Never set done_message while anything is left to do, check or read.";

const DONE = { done_message: { type: "string", description: "Only if this call alone finishes everything asked: the answer for the user. Omit it if anything else remains." } };

export function withDone(tools, acts = false) {
  return tools.map((t) => (hasReadback(t.function?.name) || (acts && ACTS.has(t.function?.name)) ? { ...t, function: { ...t.function, parameters: { ...t.function.parameters, properties: { ...t.function.parameters.properties, ...DONE } } } } : t));
}

const argsOf = (call) => { try { return JSON.parse(call.function.arguments || "{}"); } catch { return null; } };

// The finished result of the run (run.finish) when the turn's last call proves the task done, else null.
export async function closeEarly(run, results, { read = readback } = {}) {
  if (!run.skipClosing || run.stateful || run.stopped || run.inbox?.length || !results.length) return null;
  const last = results.at(-1), name = last.call.function.name, args = argsOf(last.call);
  const answer = typeof args?.done_message === "string" ? args.done_message.trim() : "";
  if (run.closeJudged && ACTS.has(name)) return closeJudged(run, results);
  if (!answer || !isNativeTool(name) || !hasReadback(name)) return null;
  if (results.some((r) => !/^ok\b/.test(r.text ?? "")) || run.verifier?.rejected || run.verifier?.unchecked?.size) return null;
  const proof = await read(name, args, last, { rt: run.rt });
  run.emit({ type: "closing", tool: name, skipped: !!proof?.ok, evidence: proof?.ok ? proof.evidence : (proof?.why ?? "no readback for this action") });
  if (!proof?.ok) {
    if (proof?.why) run.thread.push({ role: "user", content: `The app does not confirm that step: ${proof.why}. Do not say the task is done; check the app and fix it, or say what is missing.` }, { kind: "verify", run: run.id });
    return null;
  }
  run.stats.closing_skipped = (run.stats.closing_skipped ?? 0) + 1;
  return run.finish(true, answer);
}

// What one request gets, from the tools that request offers: done_message and its note only when one of
// them can be read back; the merge note only when one is a native tool, naming only the combined actions
// offered. A request with neither is byte for byte the one the switches off would send.
const readable = (t) => isNativeTool(t.function?.name) && hasReadback(t.function?.name);
export const speedTools = (run, t) => { if (run.mergeSteps) t = withCombined(t); return run.skipClosing ? withDone(t, run.closeJudged) : t; };
export const speedNote = (run, t) => (run.skipClosing && run.closeJudged ? CLOSING_NOTE + CLOSE_JUDGED_NOTE : run.skipClosing && t.some(readable) ? CLOSING_NOTE : "") + (run.mergeSteps ? mergeNote(t) : "");

// Install the switched-on speed features on a run (loop.js, once per run): tool schemas and prompt notes per
// request, the turn guard. Flags come from the run (runs.js sets skipClosing and mergeSteps from the settings).
export function installSpeedups(run) {
  if (!run.skipClosing && !run.mergeSteps) return;
  const tools = run.tools.bind(run), view = run.view.bind(run);
  run.tools = () => speedTools(run, tools());
  run.view = () => {
    const note = speedNote(run, tools()), system = run.system;
    if (!note) return view();
    run.system = system + note;
    try { return view(); } finally { run.system = system; }
  };
  if (run.mergeSteps) guardTurns(run);
}

export { mergeStepsOn };
