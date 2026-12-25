// One way out to a model provider for the planner, the vision provider and the connection test: callers
// build an OpenAI Chat Completions body and read an OpenAI-shaped answer; a provider with format
// "anthropic" (a relay / 中转站 that speaks only the Anthropic Messages API) is converted on the way out
// and back (anthropic-request.js, anthropic-response.js). docs/relay-providers.md.
import { localBase } from "../local-preset.js";
import { toAnthropic } from "./anthropic-request.js";
import { fromMessage, streamToOpenAI } from "./anthropic-response.js";
import { toResponses } from "./responses-request.js";
import { fromResponse, streamResponsesToOpenAI } from "./responses-response.js";
import { prepareOpenAIBody, learnOpenAI400, shouldUseResponses, shouldFallbackResponses, shouldCacheNoResponses, markNoResponses, isOpenAIHost, stripOpenAIReasoning } from "./openai-compat.js";

export const FORMATS = ["openai", "anthropic"];
export const ANTHROPIC_VERSION = "2023-06-01";

export const formatOf = (p) => (p?.format === "anthropic" ? "anthropic" : "openai");
const base = (p) => String(p.baseUrl ?? "").replace(/\/+$/, "");

export const chatUrl = (p) => `${base(p)}/${formatOf(p) === "anthropic" ? "messages" : "chat/completions"}`;
export const responsesUrl = (p) => `${base(p)}/responses`;
export const modelsUrl = (p) => `${base(p)}/models`;

/**
 * Request headers. Anthropic relays take the key as x-api-key (the official header) or, with
 * auth: "bearer", as Authorization: Bearer (relays set up for ANTHROPIC_AUTH_TOKEN).
 */
export function headersFor(p, key, { json = true } = {}) {
  const h = json ? { "content-type": "application/json" } : {};
  if (formatOf(p) === "anthropic") {
    h["anthropic-version"] = p.anthropicVersion ?? ANTHROPIC_VERSION;
    if (key) {
      if (p.auth === "bearer") h.authorization = `Bearer ${key}`;
      else h["x-api-key"] = key;
    }
  } else if (key) h.authorization = `Bearer ${key}`;
  return h;
}

// Headers of the relay's answer worth keeping on the converted one (rate limits, request ids).
function keptHeaders(res, type) {
  const out = new Headers({ "content-type": type });
  res.headers?.forEach?.((v, k) => { if (/^(x-ratelimit-|anthropic-ratelimit-|request-id|x-request-id|retry-after)/i.test(k)) out.set(k, v); });
  const left = res.headers?.get?.("anthropic-ratelimit-tokens-remaining");
  if (left && !out.has("x-ratelimit-remaining-tokens")) out.set("x-ratelimit-remaining-tokens", left);
  return out;
}

async function postChatCompletions(p, body, { url, hdrs, signal, f }) {
  const clean = stripOpenAIReasoning(body);
  for (let attempt = 0; ; attempt++) {
    const wire = prepareOpenAIBody(p, clean);
    const res = await f(url, { method: "POST", headers: hdrs, signal, body: JSON.stringify(wire) });
    if (res.status !== 400 || attempt >= 2) return res;
    const text = await res.text();
    if (!learnOpenAI400(p, wire, text)) {
      return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
  }
}

function isValidResponsesJson(text) {
  try {
    const j = JSON.parse(text);
    return j && typeof j === "object" && (Array.isArray(j.output) || j.object === "response") ? j : null;
  } catch { return null; }
}

/**
 * POST one Chat Completions body to provider p. Resolves to a Response in the OpenAI shape (JSON, or SSE
 * when body.stream). A failed status comes back untouched, so callers read the relay's own error text.
 */
// headers, query: extra request headers and query (the hosted models' receipt id, src/agent/receipts.js).
export async function postChat(p, body, { key, signal, headers = {}, query = "", task = null, fetch: f = fetch } = {}) {
  p = { ...p, baseUrl: await localBase(p) };
  const anthropic = formatOf(p) === "anthropic";
  const url = query ? `${chatUrl(p)}?${query}` : chatUrl(p);
  const hdrs = { ...headersFor(p, key), ...headers };
  if (anthropic) {
    const res = await f(url, { method: "POST", headers: hdrs, signal, body: JSON.stringify(toAnthropic(stripOpenAIReasoning(body))) });
    if (!res.ok) return res;
    if (body.stream) return new Response(streamToOpenAI(res.body), { status: 200, headers: keptHeaders(res, "text/event-stream") });
    return new Response(JSON.stringify(fromMessage(await res.json())), { status: 200, headers: keptHeaders(res, "application/json") });
  }
  if (shouldUseResponses(p, body)) {
    const ctx = { baseUrl: p.baseUrl, model: body?.model ?? p.model, task };
    const rUrl = query ? `${responsesUrl(p)}?${query}` : responsesUrl(p);
    const res = await f(rUrl, { method: "POST", headers: hdrs, signal, body: JSON.stringify(toResponses(body, ctx)) });
    let failStatus = res.status;
    let failText = null;
    if (res.ok) {
      const ct = res.headers?.get?.("content-type") ?? "";
      if (body.stream) {
        if (isOpenAIHost(p.baseUrl) || !ct || /event-stream/i.test(ct)) {
          return new Response(streamResponsesToOpenAI(res.body, ctx), { status: 200, headers: keptHeaders(res, "text/event-stream") });
        }
        failText = await res.text();
      } else {
        const text = await res.text();
        const parsed = isValidResponsesJson(text);
        if (parsed) return new Response(JSON.stringify(fromResponse(parsed, ctx)), { status: 200, headers: keptHeaders(res, "application/json") });
        failText = text;
      }
    } else {
      failText = await res.text();
    }
    if (!shouldFallbackResponses(p, failStatus, failText)) {
      return new Response(failText, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
    const cc = await postChatCompletions(p, body, { url, hdrs, signal, f });
    if (cc.ok && shouldCacheNoResponses(failStatus)) markNoResponses(p, body);
    return cc;
  }
  return postChatCompletions(p, body, { url, hdrs, signal, f });
}

/** GET the model names a provider lists ({data: [{id}]} in both formats), or null. */
export async function listModels(p, { key, signal, fetch: f = fetch } = {}) {
  const r = await f(modelsUrl({ ...p, baseUrl: await localBase(p) }), { headers: headersFor(p, key, { json: false }), signal });
  if (!r.ok) return null;
  const ids = ((await r.json()).data ?? []).map((m) => m?.id).filter((id) => typeof id === "string");
  return ids.length ? ids : null;
}
