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
// Base URLs that do not serve /responses (relays supporting Chat Completions only).
const noResponses = new Set();

export function isOpenAIHost(baseUrl) {
  try { return new URL(String(baseUrl ?? "")).hostname.toLowerCase() === "api.openai.com"; } catch { return false; }
}

export function isOpenAIReasoningModel(model) {
  const id = String(model ?? "").trim().toLowerCase().replace(/^openai\//, "");
  return /^o[134](?:$|[-.])/.test(id) || /^gpt-(?:[5-9]|[1-9]\d)(?:$|[-.])/.test(id);
}

const baseKey = (p) => String(p?.baseUrl ?? "").replace(/\/+$/, "").toLowerCase();

/** Whether this OpenAI-format call should route to /responses (auto for reasoning models unless unsupported). */
export function shouldUseResponses(p, body) {
  if (!p || isCloud(p.name) || p.format === "anthropic") return false;
  if (p.format === "openai-responses") return true;
  if (noResponses.has(baseKey(p))) return false;
  return isOpenAIReasoningModel(body?.model ?? p.model);
}

/** True when a /responses failure means the relay does not implement the Responses API. */
export function isResponsesFallbackStatus(status, text = "") {
  if ([404, 405, 501].includes(status)) return true;
  if (status === 400 || status === 422) {
    return /unknown\s+(url|endpoint|path|route)|not\s+(found|implemented|supported)|responses\s+api/i.test(String(text));
  }
  return false;
}

export function markNoResponses(p) {
  const k = baseKey(p);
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
}
