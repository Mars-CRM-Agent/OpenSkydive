// Cloud fallback (issue #43): when the planner the user picked (their own key, a relay, a local model, or a live
// video service) fails during a task, the run goes on with the hosted default model (Mars-2.0 Flare) instead of
// ending, and the command bar says why in one sentence. The reason is a code, never displayed text; each app words
// it in its own language (AgentClient decode on macOS and Windows):
//   quota    the key's quota or balance is used up (402, a 429 that names a quota, "insufficient balance")
//   key      the key is missing, invalid or not allowed (401, 403, "API key not valid")
//   busy     the service kept answering 429 after the retries
//   network  no answer at all (refused, reset, DNS, timeout)
//   error    any other failure (5xx, 404, a closed live session, a bad request)
// A hosted planner that fails does not fall back (the same account and credits); signed out, or signed in without
// a plan, the run ends with code "model_failed" and what the user can do next (`gap`: signed_out | no_plan).
// Failed hosted calls are not billed by the server (Mars_CRM routes/openskydive/proxy.rs); the calls the cloud
// model makes after the fallback are billed as usual.
import { isCloud, CLOUD_PROVIDER } from "../account/index.js";
import { agentName } from "../step.js";
import { LIVE_NAMES } from "../status.js";

const QUOTA = /quota|insufficient|balance|billing|credit|exhausted|余额|额度|欠费|arrear|payment required|out of (?:funds|tokens)/i;
const KEY = /api[ _-]?key|unauthori[sz]ed|unauthenticated|invalid[_ ](?:key|token|auth)|incorrect .*key|permission[_ ]denied|forbidden|authentication|access denied|no api key|鉴权|密钥/i;
const NETWORK = /unreachable|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR|socket|timeout|websocket failed|no answer for/i;

/** The reason code of a planner failure (see the header). `names`: the provider's own names, left out of the match
 *  (a relay called "relay-quota-test" that refused the connection is a network failure, not a quota one). */
export function failureKind(e, names = []) {
  const status = e?.status;
  let text = `${e?.message ?? e ?? ""}`;
  for (const n of names) if (n) text = text.split(n).join(" ");
  const http = status ?? Number(/HTTP (\d{3})/.exec(text)?.[1]);
  if (http === 402 || QUOTA.test(text)) return "quota";
  if (http === 401 || http === 403 || KEY.test(text)) return "key";
  if (http === 429) return "busy";
  if (NETWORK.test(text)) return "network";
  return "error";
}

/** A 429 that says the quota or balance is gone, not "slow down": retrying it only delays the fallback. */
export const quotaGone = (status, body) => (status === 402 || status === 429) && /insufficient|balance|billing|exceeded your current quota|quota exceeded|arrear|余额|欠费/i.test(String(body ?? ""));

/** Why no cloud model can take over: "signed_out", "no_plan", or null when one can. */
export function cloudGap(account, providers = []) {
  if (!account?.token) return "signed_out";
  return providers.some((p) => p.name === CLOUD_PROVIDER) ? null : "no_plan";
}

// The display name of a provider in the sentence: a live service's name (not "1.3.0.0"), else its model, else its name.
const label = (p) => String(LIVE_NAMES[p?.realtime] || p?.model || p?.name || "model");

export class CloudFallback {
  // provider: the planner the run starts on; providers: the service's list; account: rt.account;
  // build(p): a planner brain for provider p (RunManager.brain).
  constructor({ provider, providers = [], account = null, build }) {
    this.provider = provider;
    this.cloud = isCloud(provider?.name) ? null : providers.find((p) => p.name === CLOUD_PROVIDER) ?? null;
    this.gap = isCloud(provider?.name) ? null : this.cloud ? null : cloudGap(account, providers);
    this.build = build;
    this.used = null; // { reason, from, to } once the run moved to the cloud model
    this.failed = null; // { reason, from, gap } when it could not
  }

  /** Whether the run should fail fast on a used-up quota (a cloud model is there to take over). */
  get ready() { return !!this.cloud; }

  // The run's planner failed with `err` (not a stop or a steer). Moves the run to the cloud model and returns true,
  // or notes why it cannot and returns false (the run then ends with the error).
  take(err, run) {
    if (this.used || isCloud(this.provider?.name)) return false;
    const reason = failureKind(err, [this.provider?.name, this.provider?.model]);
    if (!this.cloud) {
      if (this.gap) { this.failed = { reason, from: label(this.provider), gap: this.gap }; run.code = "model_failed"; }
      return false;
    }
    const brain = this.build(this.cloud);
    switchBrain(run, brain);
    this.used = { reason, from: label(this.provider), to: label(this.cloud) };
    run.provider = this.cloud.name;
    run.agent = agentName(this.cloud.model || this.cloud.name); // the cursor companion's name for its steps
    run.rt.log?.(`agent ${run.id} fallback: ${this.provider.name} failed (${reason}: ${String(err?.message ?? err).slice(0, 200)}), continuing on ${this.cloud.name}`);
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
  run.stateful = brain?.stateful === true;
  run.shots.norm = brain?.convention === "norm1000yx";
  if (run.verifier) run.verifier.actFirst = false;
}
