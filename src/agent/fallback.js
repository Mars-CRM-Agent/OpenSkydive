// What a run does when its planner fails (issue #43; founder 2026-12-21: "出错期间不扣分，主要是告诉用户错误是什么；
// 确保能告知用户准确原因的情况下，不需要转云端"). The failure gets a reason code (failure.js), and:
//   - a reason that can be named (quota, credits, plan, key, model, busy, timeout, local, network) ends the run with
//     code "model_failed" and `fallback: { reason, from, hosted?, live? }`; the apps say what went wrong and the next step
//     (live: the user's own live video service, which the command bar's Agent menu turns off, issue #246).
//     No cloud model takes over, so nothing is charged for it.
//   - a reason that cannot be named ("error": a 5xx, a closed live session) hands the task to the hosted default
//     model (Mars-2.0 Flare) only when the user's own, relay, local or live-video planner failed and "Use the hosted
//     model" is on; its calls are marked as fallback calls (?osd_fallback=1, chat.js), which the server does not bill
//     up to a daily cap (Mars_CRM routes/openskydive/waive.rs); the apps read what they cost from the receipts.
//     With hosted off, signed out or without a plan, the run ends with the reason as above.
// A hosted planner that fails never falls back (the same account and credits): it ends with its reason too.
// Failed hosted calls are not billed by the server (Mars_CRM routes/openskydive/proxy.rs).
import { isCloud, CLOUD_PROVIDER } from "../account/index.js";
import { agentName } from "../step.js";
import { LIVE_NAMES, isLocal } from "../status.js";
import { failureKind } from "./failure.js";
import { identityNote } from "./identity.js";

export { failureKind, quotaGone } from "./failure.js";

/** Whether the user turned "Use the hosted model" off (Settings › Account, or by picking one of their own models). */
export function hostedOff(account) {
  if (account?.hostedGap?.() === "off") return true;
  return account?.store?.load?.()?.use_hosted === false || account?.use_hosted === false;
}

// The display name of a provider in the sentence: a live service's name (not "1.3.0.0"), else its model, else its name.
const label = (p) => String(LIVE_NAMES[p?.realtime] || p?.model || p?.name || "model");

export class CloudFallback {
  // provider: the planner the run starts on; providers: the service's list; account: rt.account;
  // build(p): a planner brain for provider p (RunManager.brain).
  constructor({ provider, providers = [], account = null, build }) {
    this.provider = provider;
    this.hosted = isCloud(provider?.name);
    this.cloud = this.hosted || hostedOff(account) ? null : providers.find((p) => p.name === CLOUD_PROVIDER) ?? null;
    this.build = build;
    this.used = null; // { reason, from, to } once the run moved to the cloud model
    this.failed = null; // { reason, from, hosted?, live? } when the run ended on the failure
  }

  // The run's planner failed with `err` (not a stop or a steer). Moves the run to the cloud model and returns true
  // when the cause cannot be named and the cloud model may take over; else notes the reason and returns false (the
  // run then ends with the error, kept as the details).
  take(err, run) {
    if (this.used || err?.code === "free_used") return false;
    const p = this.provider;
    const reason = failureKind(err, [p?.name, p?.model], { local: !!p && isLocal(p) });
    if (reason !== "error" || !this.cloud) {
      this.failed = { reason, from: label(p), ...(this.hosted && { hosted: true }), ...(p?.realtime && !this.hosted && { live: true }) };
      run.code = "model_failed";
      run.rt.log?.(`agent ${run.id} ${p?.name} failed (${reason}: ${String(err?.message ?? err).slice(0, 200)}), told to the user${reason === "error" ? " (no cloud model may take over)" : ""}`);
      return false;
    }
    const brain = this.build(this.cloud);
    brain.fallbackCalls = true; // the server does not bill these calls (waive.rs)
    switchBrain(run, brain);
    this.used = { reason, from: label(p), to: label(this.cloud) };
    run.provider = this.cloud.name;
    run.system = run.system?.replace(identityNote(p), () => identityNote(this.cloud)); // it names the model that works now
    run.agent = agentName(this.cloud.model || this.cloud.name); // the cursor companion's name for its steps
    run.rt.log?.(`agent ${run.id} fallback: ${p.name} failed (${reason}: ${String(err?.message ?? err).slice(0, 200)}), continuing on ${this.cloud.name}`);
    // The new planner must do the task, not answer it from the words alone: without this note a cloud model that took
    // over before any tool ran answered "75" for "在计算器里算 300÷4" and never opened Calculator (e2e 2026-12-20).
    run.thread?.push({ role: "user", content: `(OpenSkydive: the model that was working on this task, ${this.used.from}, failed. You continue it now. Nothing has been done in any app except what the tool results above show: do the task in the app with the tools, then answer from what the app shows.)` }, { kind: "fallback", run: run.id });
    run.emit({ type: "fallback", ...this.used, provider: this.cloud.name });
    run.status("switching", this.used.to); // "改用 · Mars-2.0 Flare": the run goes on, no "failed" word
    return true;
  }

  /** Fields the run's final event carries. */
  final() { return this.used ? { fallback: this.used } : this.failed ? { fallback: this.failed } : {}; }
}

// The run continues on `brain`: a live session and its video end, the new planner reads the thread's projection
// (not the stateful raw log), and screenshots follow its coordinate convention.
export function switchBrain(run, brain) {
  try { run.brain.close?.(); } catch { /* closing anyway */ }
  run.brains = [...(run.brains ?? [run.brain]), brain]; // every brain's hosted calls get their receipts read (receipts.js)
  if (run.video) { run.stats.video_frames = run.video.sent; run.video.stop().catch(() => {}); run.video = null; }
  run.brain = brain;
  brain.task = run.id; // its hosted calls name the same task (refund.js)
  run.stateful = brain?.stateful === true;
  run.shots.norm = brain?.convention === "norm1000yx";
  if (run.verifier) run.verifier.actFirst = false;
}
