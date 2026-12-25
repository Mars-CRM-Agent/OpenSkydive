// Voice follow-ups to a run in progress (founder 2026-12-24: "用户追加一句时接着做，不从头重新规划"). A spoken
// sentence that only adds to the task waits in the run's inbox for its next turn: the step under way and the model
// reply streaming in go on. A sentence that changes or stops the task still aborts them and replans, as every typed
// steer does (loop.js steer). The same sentence sent twice (a take sent early on a pause, then again whole) counts once.
import { spoken } from "./stage.js";
import { stageRun } from "./stage-deps.js";

// Words that take back or redirect what the run is doing: those steers cannot wait for the current step.
const CHANGE = /不对|不是|不要|别|停|取消|算了|换成|换一?个|改成|改为|重新|错了|搞错|\b(?:no|not|stop|cancel|instead|wait|actually|never ?mind|undo|wrong|rather)\b/i;
const EDGE = /^[\s，,。.;；、!！?？]+|[\s，,。.;；、!！?？]+$/g;
const bare = (s) => String(s ?? "").replace(EDGE, "");

/** How a steer joins the run: "repeat" (already heard; nothing to do), "add" (queue it, no abort) or "change". */
export function steerKind(said, text) {
  const now = bare(text), last = bare(said?.at(-1));
  if (!now || now === last) return { kind: "repeat" };
  if (last && now.startsWith(last)) return { kind: CHANGE.test(now.slice(last.length)) ? "change" : "add", text: bare(now.slice(last.length)) };
  return { kind: CHANGE.test(now) ? "change" : "add", text: String(text).trim() };
}

// An outside app's task (tasks.js, run.external) stays in the background even when the user speaks to it (founder rule 2).
const shown = (run, context) => spoken(context) && !run.external;

/** A run starting from spoken words works in front of the user (stage.js). */
export function voiceStart(run, context, deps) { if (shown(run, context)) stageRun(run, deps); }

/** Steers a run on behalf of RunManager.steer: spoken steers to a chat run go by steerKind; typed ones abort as before.
 *  A spoken steer also puts the run (back) in front (stage.js). */
export function steerRun(run, text, context, deps) {
  if (shown(run, context)) run.stage ? run.stage.arm() : stageRun(run, deps); // spoken again: shown in front again
  if (!spoken(context) || run.live) return run.steer(text, context);
  const k = steerKind(run.said, text);
  if (k.kind === "repeat") return run.rt?.log?.(`steer: "${text}" was already heard; nothing to add`);
  run.steer(k.text, context, k.kind === "add");
}
