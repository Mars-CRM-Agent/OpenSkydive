// hand_to_user: a step only the user may do (a check that they are human, a sign-in code, a payment
// confirmation) pauses the run instead of being clicked, solved or got around. The tool never touches the
// check: it says in the command bar's status line what the user should do, then waits, reading only whether
// the app's window changed (its accessibility text), never what the check is. The run goes on when
//   - the window changed and then held still for SETTLE_POLLS reads (the user finished; the model observes
//     again and sees whether the check is gone), or
//   - the user speaks or types (a steer such as "好了" aborts the wait and continues the run), or stops it.
// After NOTICE_MS the line says the task stays paused and why; nothing fails and no turn is spent while it
// waits. After LIMIT_MS the run ends paused ("paused: …", like a run paused at its step budget: no refund
// is asked, "continue" resumes it). Before this tool a CAPTCHA kept the run clicking until its budget ran out,
// and it ended unfinished (founder 2026-12-23: "遇到点一下确认是真人的验证会卡死并退积分").
const POLL_MS = 2000;
const SETTLE_POLLS = 2;
const NOTICE_MS = 5 * 60_000;
const LIMIT_MS = 30 * 60_000;
const MAX_PER_RUN = 3;

export const HANDOVER_HELP = "Hand the screen to the user for a step only they may do: a check that they are human " +
  "(CAPTCHA, \"I'm not a robot\", a slider or picture puzzle, 点一下确认是真人, 安全验证), a sign-in or verification code, " +
  "or a payment confirmation. Never click, solve or get around such a check yourself. The run pauses and tells the user; " +
  "the call returns once the window changed and settled (the user finished) or the user speaks. Then observe the app " +
  "again and go on.";

export const HANDOVER_PROPERTIES = {
  app: { type: "string", description: "The app showing the check (e.g. the browser)" },
  reason: { type: "string", description: "What the user must do, in a few words in the user's language (e.g. 点一下「确认是真人」)" },
};

const zh = (said) => /[\u3400-\u9fff]/.test(String(said ?? ""));

/** The status line, in the language of the user's words. */
export function handoverLine(reason, said, { late = false } = {}) {
  const r = String(reason ?? "").trim().slice(0, 80);
  if (zh(said)) return late
    ? `仍在等你完成验证${r ? `（${r}）` : ""}，任务保持暂停；完成后会自动继续，也可以说「继续」`
    : `需要你亲自完成验证${r ? `：${r}` : ""}。完成后我会自动继续`;
  return late
    ? `Still waiting for you to finish the check${r ? ` (${r})` : ""}; the task stays paused and goes on by itself once you finish, or say "continue"`
    : `Please finish this check yourself${r ? `: ${r}` : ""}. I'll go on by myself once you're done`;
}

/** Runs the tool for `run` (an AgentRun). `deps` (tests): read(app) -> text, sleep(ms, signal), now(). */
export async function runHandover(args, { rt, run, signal } = {}, deps = {}) {
  const app = String(args?.app ?? "").trim();
  if (!run) return { text: "error: hand_to_user works only inside a run" };
  run.handovers = (run.handovers ?? 0) + 1;
  if (run.handovers > MAX_PER_RUN) return { text: `error: the user was asked ${MAX_PER_RUN} times in this task; answer with NOT DONE and say which check is left for them` };
  const read = deps.read ?? (async (a) => (a ? await rt?.engine?.x?.ax?.(a) : null));
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? wait;
  const said = run.said?.join(" ");
  const look = async () => { try { const t = await read(app); return typeof t === "string" ? t : null; } catch { return null; } };
  run.status("waiting", handoverLine(args?.reason, said));
  rt?.log?.(`agent ${run.id}: hand_to_user ${app || "?"}: ${String(args?.reason ?? "").slice(0, 80)}`);
  const t0 = now();
  const first = await look();
  let last = first, still = 0, changed = false, noticed = false;
  while (!signal?.aborted) {
    if (!(await sleep(POLL_MS, signal))) break;
    const t = await look();
    if (t !== null && first !== null && t !== first) changed = true;
    still = t !== null && t === last ? still + 1 : 0;
    last = t;
    if (changed && still >= SETTLE_POLLS) {
      run.status("planning", "continuing");
      return { text: `ok: the user finished; ${app || "the app"} changed after ${Math.round((now() - t0) / 1000)} s. Observe it again before going on; if the check is still there, call hand_to_user again.` };
    }
    if (!noticed && now() - t0 >= NOTICE_MS) { noticed = true; run.status("waiting", handoverLine(args?.reason, said, { late: true })); }
    if (now() - t0 >= LIMIT_MS) return endPaused(run, said, args?.reason);
  }
  return { text: "cancelled: the user spoke or stopped the task while the check waited for them" };
}

// The wait ran out: the run ends paused (not failed, no refund), and "continue" picks it up.
function endPaused(run, said, reason) {
  const text = zh(said)
    ? `任务已暂停：等了 30 分钟，验证还没完成${reason ? `（${String(reason).slice(0, 60)}）` : ""}。完成后说「继续」，我接着做。`
    : `Paused: the check${reason ? ` (${String(reason).slice(0, 60)})` : ""} was not finished in 30 minutes. Finish it and say "continue" to go on.`;
  run.finish(false, text, "error", "paused: waiting for the user to finish a check");
  run.stop();
  return { text: "cancelled: the run paused while waiting for the user" };
}

// Resolves true after `ms`, false at once when `signal` aborts.
function wait(ms, signal) {
  return new Promise((ok) => {
    if (signal?.aborted) return ok(false);
    const t = setTimeout(() => { signal?.removeEventListener("abort", stop); ok(true); }, ms);
    const stop = () => { clearTimeout(t); ok(false); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}
