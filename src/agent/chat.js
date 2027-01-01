// Planner brain over the OpenAI-compatible Chat Completions API with tool calling (oMLX,
// Ollama, LM Studio, vLLM, llama.cpp, hosted open-model gateways, relays), or an Anthropic Messages
// relay through src/relay/transport.js, with failover to the provider's fallbacks. Streams text, and hands each
// tool call to `onToolCall` the moment its arguments are complete, so the loop can execute it
// while the model is still writing the next one. A call is complete when its arguments parse
// as a JSON object, when the next call index starts, or when the stream ends.

import { resolveApiKey } from "../config.js";
import { FREE_USED_TEXT } from "../account/free.js";
import { postChat } from "../relay/transport.js";
import { fallbacksOf, switchesOn, unanswered } from "../relay/chain.js";
import { quotaGone } from "./failure.js";
import { newCallId } from "./receipts.js";
import { isCloud } from "../account/index.js";

// A provider that failed is skipped for this long while it has fallbacks, so each turn does not wait on it again.
const COOL_MS = 60000;

export class ChatBrain {
  constructor(cfg) {
    this.name = cfg.name;
    this.baseUrl = cfg.baseUrl.replace(/\/+$/, "");
    this.model = cfg.model;
    this.convention = cfg.convention; // how the model writes screen coordinates (grounding.js CONVENTIONS)
    this.apiKey = resolveApiKey(cfg);
    this.extraBody = cfg.agentExtraBody ?? cfg.extraBody ?? {};
    this.toolChoice = cfg.agentToolChoice ?? cfg.toolChoice;
    this.maxTokens = cfg.agentMaxTokens ?? 1024;
    this.timeoutMs = cfg.timeoutMs ?? 120000;
    this.cfg = cfg;
    this.fallbacks = fallbacksOf(cfg);
    this.cool = new Map(); // provider name -> time it may be tried again
    this.calls = []; // receipt ids of the hosted calls this brain made (receipts.js)
    this.troubles = 0; // model calls that failed, were retried or moved on
    // Ask for the usage chunk at the end of each stream (stream_options.include_usage); a server
    // that refuses the field gets the request again without it, and is not asked again.
    this.streamUsage = cfg.streamUsage !== false;
    this.usage = emptyUsage(); // summed over every turn of this brain (one brain per run)
  }

  // The providers to try, in order: this one, then its fallbacks; one that failed lately goes last.
  candidates() {
    const all = [this.cfg, ...this.fallbacks];
    const now = Date.now();
    return [...all.filter((c) => !(this.cool.get(c.name) > now)), ...all.filter((c) => this.cool.get(c.name) > now)];
  }

  // The request body for candidate c: this brain's own settings for itself, c's model and extras for a fallback.
  bodyFor(c, base) {
    if (c === this.cfg) return { model: this.model, ...base, max_tokens: this.maxTokens, ...this.extraBody };
    return { model: c.model, ...base, max_tokens: this.maxTokens, ...(c.agentExtraBody ?? c.extraBody ?? {}) };
  }

  // One model turn. Resolves { text, toolCalls, finishReason, ms, firstTokenMs, usage }; rejects with
  // the signal's reason when aborted (steer or stop).
  async turn({ messages, tools, toolChoice, signal, onText, onThought, onToolCall, onRetry, effort }) {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new Error(`model timeout after ${this.timeoutMs} ms`)), this.timeoutMs);
    const relay = () => ctl.abort(signal.reason);
    signal?.addEventListener("abort", relay, { once: true });
    try {
      if (signal?.aborted) throw signal.reason;
      if (!this.model || !String(this.model).trim()) {
        throw new Error(`${this.name}: no model name configured. Set a model name in Settings → Model.`);
      }
      const build = (c) => {
        const body = this.bodyFor(c, { messages, tools, stream: true }); if (effort && body.reasoning_effort) body.reasoning_effort = effort; // this turn's own level (quick-effort.js)
        if (toolChoice !== undefined) body.tool_choice = toolChoice;
        else if (tools?.length && this.toolChoice !== undefined && body.tool_choice === undefined) body.tool_choice = this.toolChoice;
        if (this.streamUsage && body.stream_options === undefined) body.stream_options = { include_usage: true };
        return body;
      };
      const res = await this.post(build, ctl.signal, onRetry);
      const sentMs = Date.now() - t0; // request sent and answered with headers (retries included)
      const acc = new ToolCallAccumulator(onToolCall);
      let text = "";
      let finishReason = null;
      let firstTokenMs = null;
      let reported = null;
      for await (const data of sseData(res.body)) {
        if (data === "[DONE]") break;
        const chunk = JSON.parse(data);
        if (chunk.usage) reported = chunk.usage; // the last chunk, often with no choices
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        const d = choice.delta ?? {};
        if (d.content || d.tool_calls || d.reasoning_content || d.reasoning) firstTokenMs ??= Date.now() - t0;
        const thought = d.reasoning_content ?? d.reasoning ?? (isThought(d.extra_content) ? d.content : null);
        if (thought) onThought?.(thought);
        else if (d.content) { text += d.content; const v = d.content.replace(/<\/?thought>/g, ""); if (v) onText?.(v); }
        for (const tc of d.tool_calls ?? []) acc.add(tc);
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }
      acc.finish();
      const usage = { ...readUsage(reported), bytes: res.sentBytes ?? 0 };
      addUsage(this.usage, usage);
      return { text: stripThought(text), raw: text, toolCalls: acc.calls, finishReason, ms: Date.now() - t0, firstTokenMs, sentMs, usage };
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      this.troubles++;
      throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", relay);
    }
  }
}

// Rate limits and overloads are retried with the server's delay (Retry-After, or Google's
// retryDelay), else exponential backoff; the wait is interruptible by stop and steer.
const RETRY = new Set([429, 502, 503, 529]); // 529: an overloaded Anthropic relay
const MAX_RETRIES = 4;

// A request that got no answer at all (Node's fetch rejects with "fetch failed": the connection
// was reset or timed out connecting, or the name did not resolve) is retried the same way: no
// response means the server never answered it. A refused connection is not retried (nothing
// listens there: a local model that is not running, reach.js). The error names the cause.
// With fallbacks, a provider that fails is not retried: the request moves to the next one at once
// (onRetry gets switched_to), and only the last candidate gets the retries above.
ChatBrain.prototype.post = async function post(build, signal, onRetry) {
  const list = this.candidates();
  for (let i = 0; ; i++) {
    const c = list[i];
    const last = i === list.length - 1;
    try {
      return await this.postTo(c, build(c), signal, onRetry, last ? MAX_RETRIES : 0);
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      if (last || !e.switches) throw e;
      if (list.length > 1) this.cool.set(c.name, Date.now() + COOL_MS);
      onRetry?.({ status: e.status ?? 0, error: e.why ?? null, from: c.name, switched_to: list[i + 1].name, wait_ms: 0, attempt: 0 });
    }
  }
};

ChatBrain.prototype.postTo = async function postTo(c, body, signal, onRetry, maxRetries) {
  const self = c === this.cfg;
  const key = self ? this.apiKey : resolveApiKey(c);
  const target = self ? { ...c, baseUrl: this.baseUrl } : c;
  for (let attempt = 0; ; attempt++) {
    let res;
    // A hosted call carries a receipt id: the server tells what it cost, failed ones included (receipts.js).
    const id = isCloud(c.name) ? newCallId() : null;
    if (id) this.calls.push(id);
    try {
      // The id rides in the query: the account server's gateway forwards the query, not unlisted headers. A fallback
      // brain's calls say so (osd_fallback=1): the server does not bill them, up to a daily cap (fallback.js). Each call
      // names its task (osd_task) so an unfinished task can be refunded (refund.js).
      res = await postChat(target, body, { key, signal, task: this.task ?? null, ...(id && { query: `osd_call=${id}${this.task ? `&osd_task=${this.task}` : ""}${this.fallbackCalls ? "&osd_fallback=1" : ""}`, headers: { "x-openskydive-call": id } }) });
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      this.troubles++;
      const why = netCause(e);
      if (/ECONNREFUSED/.test(why) || attempt >= maxRetries) {
        const tries = attempt ? `, ${attempt + 1} attempts` : "";
        throw Object.assign(new Error(`${c.name} (${target.baseUrl}) unreachable: ${e.message} (${why}${tries}). Check Settings → Model, start your local model server, or connect an MCP agent.`, { cause: e }), { switches: unanswered(e, signal) || /ECONNREFUSED/.test(why), why });
      }
      const wait = retryDelay(null, "", attempt);
      onRetry?.({ status: 0, error: why, wait_ms: wait, attempt: attempt + 1 });
      await sleepFor(wait, signal);
      continue;
    }
    if (res.ok) { res.sentBytes = Buffer.byteLength(JSON.stringify(body)); return res; }
    const text = await res.text();
    if (res.status === 400 && body.stream_options && /stream_options/.test(text)) {
      if (self) this.streamUsage = false; // this server does not know the field: send without it from now on
      body = { ...body };
      delete body.stream_options;
      attempt--;
      continue;
    }
    // Signed out, the install's free credits are spent (account/free.js): the run asks for sign-in, no retry.
    if (res.status === 402 && /sign_in_required/.test(text)) throw Object.assign(new Error(FREE_USED_TEXT), { status: 402, code: "free_used" });
    this.troubles++;
    // failFast: a used-up quota is told to the user at once (fallback.js), so it is not retried.
    if (!RETRY.has(res.status) || attempt >= maxRetries || (this.failFast && quotaGone(res.status, text))) throw Object.assign(new Error(`${c.name}: HTTP ${res.status} ${text.slice(0, 400)}`), { status: res.status, switches: switchesOn(res.status) });
    const wait = retryDelay(res.headers.get("retry-after"), text, attempt);
    onRetry?.({ status: res.status, wait_ms: wait, attempt: attempt + 1 });
    await sleepFor(wait, signal);
  }
};

const sleepFor = (ms, signal) => new Promise((ok, fail) => {
  const t = setTimeout(ok, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); fail(signal.reason); }, { once: true });
});

// Token use of one response, from the usage object of the OpenAI format and its common variants:
// cached prompt tokens as prompt_tokens_details.cached_tokens (OpenAI, Gemini, Doubao) or
// prompt_cache_hit_tokens (DeepSeek); reasoning as completion_tokens_details.reasoning_tokens.
// thoughts: tokens total_tokens counts beyond prompt and completion (Gemini's thinking), billed as output on top of it.
// A response without usage counts as one request with unknown tokens (reported 0).
export function readUsage(u) {
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const thoughts = n(u?.total_tokens - n(u?.prompt_tokens) - n(u?.completion_tokens));
  return {
    requests: 1, reported: u ? 1 : 0,
    input: n(u?.prompt_tokens),
    cached: n(u?.prompt_tokens_details?.cached_tokens ?? u?.prompt_cache_hit_tokens),
    output: n(u?.completion_tokens),
    reasoning: n(u?.completion_tokens_details?.reasoning_tokens),
    thoughts,
    image: n(u?.prompt_tokens_details?.image_tokens),
  };
}

export const emptyUsage = () => ({ requests: 0, reported: 0, input: 0, cached: 0, output: 0, reasoning: 0, thoughts: 0, image: 0, bytes: 0 });

export function addUsage(sum, u) {
  for (const k of Object.keys(emptyUsage())) sum[k] = (sum[k] ?? 0) + (u?.[k] ?? 0);
  return sum;
}

// "fetch failed" hides the reason in e.cause (undici): its code, else its message.
export function netCause(e) {
  const c = e?.cause;
  const code = c?.code ?? c?.errors?.[0]?.code;
  return code ? `${code}${c.message && !c.message.includes(code) ? `: ${c.message}` : ""}` : c?.message ?? e?.message ?? String(e);
}

export function retryDelay(header, body, attempt) {
  const s = Number(header) || Number(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body)?.[1]);
  return Math.min(30000, s ? Math.ceil(s * 1000) : 2000 * 2 ** attempt);
}

// Gemma on Google's gateway wraps its thinking in <thought> tags inside content; the flagged
// thought deltas never reach text, but the closing tag can arrive in a plain delta.
export function stripThought(text) {
  return text.replace(/<thought>[\s\S]*?<\/thought>/g, "").replace(/<\/?thought>/g, "").trim();
}

// SSE `data:` payloads from a fetch body.
export async function* sseData(body) {
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
  if (buf.trim().startsWith("data:")) yield buf.trim().slice(5).trim();
}

// Merges streamed tool-call fragments by index and emits each call once, as soon as complete.
export class ToolCallAccumulator {
  constructor(onComplete) {
    this.onComplete = onComplete;
    this.calls = [];
    this.emitted = new Set();
  }

  add(frag) {
    const i = frag.index ?? this.calls.length;
    for (let k = 0; k < i; k++) this.emit(k); // a later index means earlier calls are done
    const c = (this.calls[i] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
    if (frag.id) c.id = frag.id;
    if (frag.extra_content) c.extra_content = frag.extra_content; // e.g. Gemini thought_signature
    if (frag.function?.name) c.function.name += frag.function.name;
    if (frag.function?.arguments) c.function.arguments += frag.function.arguments;
    if (complete(c)) this.emit(i);
  }

  emit(i) {
    const c = this.calls[i];
    if (!c || this.emitted.has(i)) return;
    this.emitted.add(i);
    c.id ||= `call_${i}_${Date.now().toString(36)}`;
    c.function.arguments = repairArgs(c.function.arguments);
    this.onComplete?.(c, i);
  }

  finish() {
    this.calls.forEach((_, i) => this.emit(i));
  }
}

// Doubao Seed models write a point as its own "x y" pair inside the x field ({"x": 169 18}),
// with thinking on or off (Ark doubao-seed-2-1-pro-260915, 2026-12-20). Such arguments are not JSON;
// read as {"x": 169, "y": 18} they are. Anything else that does not parse is left as it is.
export function repairArgs(a) {
  try { JSON.parse(a || "{}"); return a; } catch {}
  const fixed = String(a).replace(/"(x|x1|x2)"\s*:\s*(-?\d+(?:\.\d+)?)[\s,]+(-?\d+(?:\.\d+)?)(?=\s*[,}])/g,
    (_, k, x, y) => `"${k}": ${x}, "${k.replace("x", "y")}": ${y}`);
  try { JSON.parse(fixed); return fixed; } catch { return a; }
}

function complete(c) {
  const a = c.function.arguments.trim();
  if (!c.function.name || !a.endsWith("}")) return false;
  try { return typeof JSON.parse(a) === "object"; } catch { return false; }
}

// Thought parts flagged under any vendor key of extra_content: Google's own API uses
// extra_content.google.thought, the OpenSkydive gateway renames that key to "mars".
export const isThought = (x) => !!x && typeof x === "object" && Object.values(x).some((v) => !!v?.thought);
