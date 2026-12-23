// The planner of a Mars-billed task (docs/clients/mars-billing.md): Chat Completions at mars_task.base_url with the
// task's credential, never the OpenSkydive account and never another model. Differences from ChatBrain:
//   - one X-Mars-Skydive-Call-Id per logical model call, kept across its retries; a new call gets a new id
//   - redirects are refused, so the credential never follows one to another host
//   - 401, 402, 403 and 409 stop the task at once (invalid credential, credits exhausted, segment paused, a call in
//     progress or already settled): no retry, no fallback, no switch to OpenSkydive's own route
//   - the credential is held in a private field and sent only as Authorization: Bearer
//   - no new call starts when expires_at is too close (the credential is not renewed in v1): the task stops and says why
//   - text and function tools only: images (screenshots) and audio are taken out of every request, and the planner is
//     told that this step cannot use a picture; nothing goes to the OpenSkydive account instead
import { randomUUID } from "node:crypto";
import { ChatBrain } from "../agent/chat.js";
import { postChat } from "../relay/transport.js";
import { HOSTED_DEFAULT_MODEL } from "../agent/planner-pick.js";

export const MARS_PROVIDER = "mars-skydive";
const RETRY = new Set([429, 502, 503, 529]);
const MAX_RETRIES = 2;
const STOPS = new Set([401, 402, 403, 409]);
const MEDIA = new Set(["image_url", "image", "input_image", "input_audio", "audio", "video", "video_url", "file"]);
export const NO_PICTURE = "[A picture of the screen is not sent in a Mars task: plan from the accessibility text. If this step needs to see the screen, say it cannot be done now.]";

/** The request without any image, audio or video part; each removed part becomes one note the planner can read. */
export function textOnly(body) {
  let removed = 0;
  const messages = (body.messages ?? []).map((m) => {
    if (!Array.isArray(m.content)) return m;
    const parts = m.content.filter((p) => { const media = MEDIA.has(p?.type); if (media) removed++; return !media; });
    if (parts.length === m.content.length) return m;
    return { ...m, content: [...parts, { type: "text", text: NO_PICTURE }] };
  });
  return { body: removed ? { ...body, messages } : body, removed };
}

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
  return { name: MARS_PROVIDER, baseUrl: task.baseUrl, model: HOSTED_DEFAULT_MODEL, convention: "norm1000", contextTokens: 65536 };
}

export class MarsBrain extends ChatBrain {
  #task;
  #fetch;
  constructor(task, { fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
    super(marsProvider(task));
    this.#task = task;
    this.#fetch = noRedirect(fetchImpl);
    this.sleep = sleep;
    this.marsCalls = []; // the call ids this run used, for the outcome report; `calls` stays empty (no OpenSkydive receipts)
    this.failFast = true;
    this.mediaRemoved = 0;
    this.now = now;
  }

  async postTo(c, raw, signal, onRetry) {
    // A call may take up to timeoutMs: none starts when the credential would expire before it ends.
    if (this.#task.expiresAt - this.now() < this.timeoutMs + 5000) throw new MarsStop(0, "mars_task_expiring", "This Mars task reached its time limit; start it again from Mars");
    const { body, removed } = textOnly(raw);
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
