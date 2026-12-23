// The planner of a Mars-billed task (docs/clients/mars-billing.md): Chat Completions at mars_task.base_url with the
// task's credential, never the OpenSkydive account and never another model. Differences from ChatBrain:
//   - one X-Mars-Skydive-Call-Id per logical model call, kept across its retries; a new call gets a new id
//   - redirects are refused, so the credential never follows one to another host
//   - 401, 402, 403 and 409 stop the task at once (invalid credential, credits exhausted, segment paused, a call in
//     progress or already settled): no retry, no fallback, no switch to OpenSkydive's own route
//   - the credential is held in a private field and sent only as Authorization: Bearer
//   - the task grant is asked for at the first call (acquire), so a run starts at once; when its credential is about to
//     expire it is renewed with the bar credential (refresh); without a way to renew, the task stops and says why
//   - text, function tools and inline PNG/JPEG pictures within Mars's limits (media.js); audio, video, external URLs and
//     pictures past the limits are taken out, with a note the planner reads; nothing goes to the OpenSkydive account
import { randomUUID } from "node:crypto";
import { ChatBrain } from "../agent/chat.js";
import { postChat } from "../relay/transport.js";
import { HOSTED_DEFAULT_MODEL } from "../agent/planner-pick.js";
import { forMars } from "./media.js";

/** The request as Mars takes it (media.js); the first version's name. */
export const textOnly = (body) => forMars(body);

export const MARS_PROVIDER = "mars-skydive";
const RETRY = new Set([429, 502, 503, 529]);
const MAX_RETRIES = 2;
const STOPS = new Set([401, 402, 403, 409]);
export { NO_PICTURE } from "./media.js";

export class MarsStop extends Error {
  constructor(status, code, message) { super(message); Object.assign(this, { status, code, switches: false }); }
}

/** fetch with redirects refused: a 3xx answer is an error and nothing is sent to the place it names. */
export function noRedirect(fetchImpl) {
  return async (url, init) => {
    const res = await fetchImpl(url, { ...init, redirect: "manual" });
    if ((res.status >= 300 && res.status < 400) || res.type === "opaqueredirect") throw new MarsStop(res.status, "mars_redirect_refused", "The Mars model endpoint answered with a redirect; the task stops");
    return res;
  };
}

export function marsProvider(task) {
  return { name: MARS_PROVIDER, baseUrl: task?.baseUrl ?? "https://marsdata.ai/api/openskydive/mars/v1", model: HOSTED_DEFAULT_MODEL, convention: "norm1000", contextTokens: 65536 };
}

export class MarsBrain extends ChatBrain {
  #task;
  #fetch;
  constructor(task, { fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, acquire = null, refresh = null, baseUrl } = {}) {
    super(marsProvider(task ?? (baseUrl ? { baseUrl } : null)));
    this.#task = task;
    this.acquire = acquire; // () => MarsTask: the task grant, asked for at the first call
    this.refresh = refresh; // (taskId) => MarsTask: a fresh credential for the same segment
    this.stopCode = null; // the Mars code that stopped this run (segment_paused, credits_exhausted, …)
    this.#fetch = noRedirect(fetchImpl);
    this.sleep = sleep;
    this.marsCalls = []; // the call ids this run used, for the outcome report; `calls` stays empty (no OpenSkydive receipts)
    this.failFast = true;
    this.mediaRemoved = 0;
    this.now = now;
  }

  get marsTask() { return this.#task; } // (AgentRun uses brain.task for its own run id)

  async postTo(c, raw, signal, onRetry) {
    try { return await this.postOnce(c, raw, signal, onRetry); } catch (e) { this.stopCode ??= e.code ?? null; throw e; }
  }

  async postOnce(c, raw, signal, onRetry) {
    if (!this.#task) {
      if (!this.acquire) throw new MarsStop(0, "mars_no_task", "No Mars task for this run");
      this.#task = await this.acquire();
      this.baseUrl = this.#task.baseUrl.replace(/\/+$/, "");
    }
    // A call may take up to timeoutMs: none starts when the credential would expire before it ends; renew it first.
    if (this.#task.expiresAt - this.now() < this.timeoutMs + 5000) {
      if (!this.refresh) throw new MarsStop(0, "mars_task_expiring", "This Mars task reached its time limit; start it again from Mars");
      this.#task = await this.refresh(this.#task.taskId);
    }
    const { body, removed } = forMars(raw);
    this.mediaRemoved += removed;
    const id = randomUUID(); // one logical call: the same id on every retry
    this.marsCalls.push(id);
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await postChat({ ...c, baseUrl: this.baseUrl }, body, { key: this.#task.credential(), signal, headers: { "x-mars-skydive-call-id": id }, fetch: this.#fetch });
      } catch (e) {
        if (signal?.aborted) throw signal.reason;
        if (e instanceof MarsStop) throw e;
        if (attempt >= MAX_RETRIES) throw new MarsStop(0, "mars_unreachable", `The Mars model endpoint is unreachable (${e.cause?.code ?? e.message}); try again`);
        onRetry?.({ status: 0, error: "network", wait_ms: 1000 * (attempt + 1), attempt: attempt + 1 });
        await this.sleep(1000 * (attempt + 1));
        continue;
      }
      if (res.ok) return res;
      const text = await res.text().catch(() => "");
      let code = null;
      try { code = JSON.parse(text)?.error ?? null; } catch { /* not JSON */ }
      if (STOPS.has(res.status)) throw new MarsStop(res.status, code ?? `http_${res.status}`, `Mars stopped this task (HTTP ${res.status}${code ? ` ${code}` : ""})`);
      if (!RETRY.has(res.status) || attempt >= MAX_RETRIES) throw new MarsStop(res.status, code ?? `http_${res.status}`, `The Mars model endpoint failed (HTTP ${res.status})`);
      onRetry?.({ status: res.status, wait_ms: 1000 * (attempt + 1), attempt: attempt + 1 });
      await this.sleep(1000 * (attempt + 1));
    }
  }

  toJSON() { return { name: this.name, model: this.model, calls: this.marsCalls.length }; }
}
