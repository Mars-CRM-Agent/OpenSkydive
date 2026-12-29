// OpenAI reasoning-model parameter compatibility for Chat Completions (o1/o3/o4, GPT-5+, GPT-6.1/6.2):
// official OpenAI endpoints reject `max_tokens` (requiring `max_completion_tokens`) and `temperature`,
// and reasoning tokens count against the output budget. Applied in one place (src/relay/transport.js)
// so connection tests, planner, vision, judge and voice intent share the same behavior without
// affecting DeepSeek, local servers, older relays or hosted models.
import { isCloud } from "../account/index.js";

// Reasoning tokens share max_completion_tokens with visible output; keep enough headroom so
// small callers (connection test 1, vision 256, intent 256, planner 1024) do not return empty text.
export const MIN_REASONING_TOKENS = 4096;

const UNSUPPORTED_MAX_TOKENS = /max_completion_tokens/i;
const MAX_TOKENS_REFUSED = /unsupported|not supported|use\s+['"]?max_completion_tokens|instead/i;
const TEMP_REFUSED = /unsupported|not supported|only the default|does not support|not allowed/i;

// Per-(baseUrl, model) quirks learned from HTTP 400 responses, so later turns do not pay an extra round-trip.
const learned = new Map();
// Per-(baseUrl, model) keys where a relay does not serve /responses (Chat Completions only).
const noResponses = new Set();
// In-memory encrypted reasoning items keyed by tool call_id, scoped to (baseUrl, model, task) so they
// never persist to disk or leak across models, keys, runs or non-OpenAI providers.
const reasoningStore = new Map();
const MAX_REASONING_ENTRIES = 256;

const normBase = (u) => String(u ?? "").replace(/\/+$/, "").toLowerCase();
const normModel = (m) => String(m ?? "").trim().toLowerCase();

export function rememberReasoning(callId, { baseUrl, model, task = null, items } = {}) {
  if (!callId || !Array.isArray(items) || !items.length) return;
  if (reasoningStore.size >= MAX_REASONING_ENTRIES) reasoningStore.delete(reasoningStore.keys().next().value);
  reasoningStore.set(callId, { baseUrl: normBase(baseUrl), model: normModel(model), task: task ?? null, items });
}

export function recallReasoning(callId, { baseUrl, model, task = null } = {}) {
  if (!callId) return null;
  const entry = reasoningStore.get(callId);
  if (!entry) return null;
  if (entry.baseUrl !== normBase(baseUrl) || entry.model !== normModel(model) || entry.task !== (task ?? null)) return null;
  return entry.items;
}

/** Remove any extra_content.openai_reasoning before sending to Chat Completions / other providers; keeps Gemini thought_signature. */
export function stripOpenAIReasoning(body) {
  if (!body || !Array.isArray(body.messages)) return body;
  let changed = false;
  const messages = body.messages.map((m) => {
    if (!m || typeof m !== "object") return m;
    let mNext = m;
    if (m.extra_content?.openai_reasoning !== undefined) {
      const { openai_reasoning: _, ...rest } = m.extra_content;
      mNext = { ...mNext };
      if (Object.keys(rest).length) mNext.extra_content = rest; else delete mNext.extra_content;
      changed = true;
    }
    if (Array.isArray(m.tool_calls) && m.tool_calls.some((tc) => tc?.extra_content?.openai_reasoning !== undefined)) {
      const tool_calls = m.tool_calls.map((tc) => {
        if (!tc?.extra_content || tc.extra_content.openai_reasoning === undefined) return tc;
        const { openai_reasoning: _, ...rest } = tc.extra_content;
        const next = { ...tc };
        if (Object.keys(rest).length) next.extra_content = rest; else delete next.extra_content;
        return next;
      });
      mNext = mNext === m ? { ...m, tool_calls } : { ...mNext, tool_calls };
      changed = true;
    }
    return mNext;
  });
  return changed ? { ...body, messages } : body;
}

const MODEL_NOT_FOUND = /model_not_found|model[^.]{0,80}(not[ _]found|not exist|does not exist|unknown|invalid|no such)|(unknown|invalid|no such)[^.]{0,20}model/i;

export function isOpenAIHost(baseUrl) {
  try { return new URL(String(baseUrl ?? "")).hostname.toLowerCase() === "api.openai.com"; } catch { return false; }
}

export function isOpenAIReasoningModel(model) {
  const id = String(model ?? "").trim().toLowerCase().replace(/^openai\//, "");
  return /^o[134](?:$|[-.])/.test(id) || /^gpt-(?:[5-9]|[1-9]\d)(?:$|[-.])/.test(id);
}

/** Whether this OpenAI-format call should route to /responses (auto for reasoning models unless unsupported). */
export function shouldUseResponses(p, body) {
  if (!p || isCloud(p.name) || p.format === "anthropic") return false;
  if (p.format === "openai-responses") return true;
  if (!isOpenAIHost(p.baseUrl) && noResponses.has(cacheKey(p, body))) return false;
  return isOpenAIReasoningModel(body?.model ?? p.model);
}

/** True when a /responses failure on a relay should try /chat/completions. Official api.openai.com never falls back. */
export function shouldFallbackResponses(p, status, text = "") {
  if (!p || p.format === "openai-responses" || isOpenAIHost(p.baseUrl)) return false;
  if ([401, 402, 429].includes(status)) return false;
  if (status === 404 && MODEL_NOT_FOUND.test(String(text))) return false;
  return true;
}

/** Transient 5xx errors fall back for that request only; permanent 4xx / invalid-200 mismatches are cached. */
export const shouldCacheNoResponses = (status) => status < 500;

export function markNoResponses(p, body) {
  if (!p || isOpenAIHost(p.baseUrl)) return;
  const k = cacheKey(p, body);
  if (k) noResponses.add(k);
}

function cacheKey(p, body) {
  const base = String(p?.baseUrl ?? "").replace(/\/+$/, "").toLowerCase();
  const model = String(body?.model ?? p?.model ?? "").trim().toLowerCase();
  return `${base}\0${model}`;
}

function quirksFor(p, body) {
  const known = learned.get(cacheKey(p, body));
  const proactive = isOpenAIHost(p?.baseUrl) && isOpenAIReasoningModel(body?.model ?? p?.model);
  if (!known && !proactive) return null;
  return {
    maxCompletionTokens: !!(proactive || known?.maxCompletionTokens),
    dropTemperature: !!(proactive || known?.dropTemperature),
  };
}

/** Return the request body adapted for OpenAI reasoning models when needed; never mutates `body`. */
export function prepareOpenAIBody(p, body) {
  if (!body || isCloud(p?.name)) return body;
  const q = quirksFor(p, body);
  if (!q) return body;
  let out = null;
  if (q.maxCompletionTokens && body.max_tokens !== undefined) {
    out ??= { ...body };
    const requested = Number(out.max_tokens);
    delete out.max_tokens;
    if (out.max_completion_tokens === undefined) {
      out.max_completion_tokens = Number.isFinite(requested) ? Math.max(requested, MIN_REASONING_TOKENS) : MIN_REASONING_TOKENS;
    }
  }
  if (q.dropTemperature && body.temperature !== undefined) {
    out ??= { ...body };
    delete out.temperature;
  }
  return out ?? body;
}

/** Inspect an HTTP 400 body from an OpenAI-format endpoint; returns true when a new quirk was learned. */
export function learnOpenAI400(p, sentBody, errorText) {
  if (!sentBody || isCloud(p?.name)) return false;
  const text = String(errorText ?? "");
  const key = cacheKey(p, sentBody);
  const cur = { ...(learned.get(key) ?? {}) };
  let changed = false;
  if (sentBody.max_tokens !== undefined && !cur.maxCompletionTokens && /max_tokens/i.test(text) && UNSUPPORTED_MAX_TOKENS.test(text) && MAX_TOKENS_REFUSED.test(text)) {
    cur.maxCompletionTokens = true;
    changed = true;
  }
  if (sentBody.temperature !== undefined && !cur.dropTemperature && /temperature/i.test(text) && TEMP_REFUSED.test(text)) {
    cur.dropTemperature = true;
    changed = true;
  }
  if (changed) learned.set(key, cur);
  return changed;
}

export function resetOpenAICompatCache() {
  learned.clear();
  noResponses.clear();
  reasoningStore.clear();
}
