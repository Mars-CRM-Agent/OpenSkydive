// Ending a run on the answer written with its last step (on by default; off with agent.closeJudged: false or
// OPENSKYDIVE_CLOSE_JUDGED=0). A task done by typing, keys, clicks or opening spent one more model turn only to say so. Those
// tools take the done_message the native tools have (closing.js). The run ends with that answer only when the same
// check an answer gets today says so: verify.js looks at every changed app afresh and a judge blind to the run says
// DONE, or when the request only asked to open the app that opened. Anything else, a missing verdict included, goes on as
// before, so the planner reads the app and answers itself.
// Never taken: a message about something the request asks to read or tell, one with a number neither the request nor
// the app shows, and one that says the task is not done.
import { judgeOf, notDoneClaim, openOnly, unfinished } from "./verify.js";
import { showOpened } from "./front.js";
import { settleCalcAnswer } from "./calc.js";

export const closeJudgedOn = (settings, env = process.env) => (env.OPENSKYDIVE_CLOSE_JUDGED ? env.OPENSKYDIVE_CLOSE_JUDGED !== "0" : settings?.closeJudged !== false);
export const ACTS = new Set(["type_text", "press_key", "click", "open_app"]);

export const CLOSE_JUDGED_NOTE = " type_text, press_key, click and open_app take it too: when one of them is the last step, give its done_message, " +
  "with the value you expect the app to show (128 × 46 = 5,888). It is used only if the app then shows exactly that; otherwise you are asked again.";

const ASKS = /[?？]|告诉我|看看|看一下|查一下|哪|什么|多少|几[个点号]|有没有|是不是|吗|呢|读|念|总结|\b(?:what|which|who|when|where|how|why|tell me|read|check|find|summari[sz]e|is there|are there)\b/i;
const numbers = (s) => String(s ?? "").replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? [];

/** Whether an answer written before its result was seen may stand for these words and what the apps show now. */
export function tellable(answer, said, states) {
  if (!answer || said.some((s) => ASKS.test(s)) || notDoneClaim(answer, said) || unfinished(answer, said, true)) return false;
  const shown = new Set([...said, ...states].flatMap(numbers));
  return numbers(answer).every((n) => shown.has(n));
}

const argsOf = (call) => { try { return JSON.parse(call.function.arguments || "{}"); } catch { return null; } };

/** The finished result when the turn's last call carries an answer the check confirms, else null. */
export async function closeJudged(run, results) {
  const last = results.at(-1), name = last?.call.function.name, answer = argsOf(last?.call ?? { function: {} })?.done_message?.trim?.();
  if (!run.closeJudged || run.stateful || run.stopped || run.inbox?.length || !ACTS.has(name) || !answer) return null;
  const v = run.verifier, log = (why) => { run.emit({ type: "closing", tool: name, skipped: false, evidence: why }); return null; };
  if (results.some((r) => !/^ok\b/.test(r.text ?? "")) || v?.rejected) return log("a step of the turn was not confirmed");
  if (!tellable(answer, run.said, [...run.latest.values()])) return log("the answer needs what the app shows");
  const signal = run.ctl.signal;
  run.reviewing = true;
  const back = await v.review(run.tools(), judgeOf(run, signal), answer, run.video?.seenAt).catch((e) => { if (signal.aborted) return { stopped: true }; throw e; });
  run.reviewing = false;
  if (back?.stopped || run.stopped || run.inbox.length) return null;
  if (back?.push) { run.thread.push({ role: "user", content: back.push }, { kind: "verify", run: run.id }); return log("sent back by the check"); }
  if (back?.end) return run.finish(false, back.end, "error", "not verified");
  if (!v.doneText && (v.acted || !openOnly(run.said, v.opened))) return log("no verdict");
  await showOpened(run); // "open X" alone: bring it up, as an answer does (front.js)
  const calc = settleCalcAnswer(run, answer);
  if (calc) return log("the calculator shows another number");
  if (await run.aim?.arrive(answer)) return log("the app is not where the request wants it");
  run.emit({ type: "closing", tool: name, skipped: true, evidence: "the check of the screen says done" });
  run.stats.closing_skipped = (run.stats.closing_skipped ?? 0) + 1;
  return run.finish(true, answer);
}
