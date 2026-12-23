// Closing-call skip (off by default: config agent.skipClosingCall, or OPENSKYDIVE_SKIP_CLOSING=1). A run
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
import { isNativeTool } from "./native-tools/index.js";
import { hasReadback, readback } from "./native-tools/readback.js";
import { MERGE_NOTE, guardTurns, mergeStepsOn, withCombined } from "./merge.js";

export const skipClosingOn = (settings, env = process.env) => settings?.skipClosingCall === true || env.OPENSKYDIVE_SKIP_CLOSING === "1";

export const CLOSING_NOTE = "\n\nFinishing: when your last call completes everything the user asked, put the answer for the user in that " +
  "call's done_message (in the user's language). The run then ends as soon as the app confirms the change, without another turn. " +
  "Never set done_message while anything is left to do, to check or to read for the answer.";

const DONE = { done_message: { type: "string", description: "Only when this call alone finishes everything the user asked: the short answer to give the user once it has succeeded. Leave it out when anything else remains." } };

export function withDone(tools) {
  return tools.map((t) => (hasReadback(t.function?.name) ? { ...t, function: { ...t.function, parameters: { ...t.function.parameters, properties: { ...t.function.parameters.properties, ...DONE } } } } : t));
}

const argsOf = (call) => { try { return JSON.parse(call.function.arguments || "{}"); } catch { return null; } };

// The finished result of the run (run.finish) when the turn's last call proves the task done, else null.
export async function closeEarly(run, results, { read = readback } = {}) {
  if (!run.skipClosing || run.stateful || run.stopped || run.inbox?.length || !results.length) return null;
  const last = results.at(-1), name = last.call.function.name, args = argsOf(last.call);
  const answer = typeof args?.done_message === "string" ? args.done_message.trim() : "";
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

// Install the switched-on speed features on a run (loop.js, once per run): tool schemas, prompt notes, the
// turn guard. Flags come from the run (runs.js sets skipClosing and mergeSteps from the agent settings).
export function installSpeedups(run) {
  if (!run.skipClosing && !run.mergeSteps) return;
  const tools = run.tools.bind(run);
  run.tools = () => { let t = tools(); if (run.mergeSteps) t = withCombined(t); return run.skipClosing ? withDone(t) : t; };
  run.system += (run.skipClosing ? CLOSING_NOTE : "") + (run.mergeSteps ? MERGE_NOTE : "");
  if (run.mergeSteps) guardTurns(run);
}

export { mergeStepsOn };
