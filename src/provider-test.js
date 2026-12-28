// Connection test of one provider (src/providers.js, the Test button of Settings > Model and providers.test over
// MCP): the smallest chat request (max_tokens 1) with its model and key, in the provider's format (OpenAI Chat
// Completions or Anthropic Messages, src/relay/transport.js), which proves the URL, the key and the model name
// together, plus GET /models for the names the server lists (many relays do not serve it; that alone is no
// failure). With format "auto" it tries OpenAI first, then Anthropic, and says which answered. Results and
// errors never carry the key (redact).
import { resolveApiKey } from "./config.js";
import { failureKind } from "./agent/failure.js";
import { isLocal } from "./status.js";
import { normalizeBaseUrl, redact } from "./providers.js";
import { postChat, listModels, formatOf } from "./relay/transport.js";

const TIMEOUT_MS = 20000;

// What the user can do about a failed status.
function hint(status, body, format) {
  if (status === 401 || status === 403) return "the API key was refused: check it, and that it is allowed to use this model";
  if (status === 404 || status === 405) {
    return format === "anthropic"
      ? "no Anthropic Messages endpoint here (<base_url>/messages): try format openai, or the relay's Anthropic base URL"
      : "no Chat Completions endpoint here (<base_url>/chat/completions): try format anthropic for a relay that speaks the Anthropic Messages API, or the relay's OpenAI-compatible base URL (usually ending in /v1)";
  }
  if (status === 429) return "the relay is rate limiting or out of credit";
  if (status >= 400 && status < 500 && /model[^.]{0,60}(not[ _]found|not exist|unknown|invalid|no such|not supported|unsupported)|(unknown|invalid|no such)[^.]{0,20}model/i.test(body)) return "the relay does not know this model name: pick one it lists";
  if (status === 400) return "the relay refused the request: read the error above (a model that needs more output tokens, a parameter it does not accept)";
  if (status >= 500) return "the relay answered with a server error; try again or ask its operator";
  return null;
}

// The failure as a code the Settings window words in the app's language (issue #284); `error` and `hint` stay
// English for agents.
function reasonOf(r, p) {
  const text = r.unreachable ? r.error : `HTTP ${r.status}: ${r.body ?? ""}`;
  if ((r.status === 404 || r.status === 405) && !/model/i.test(r.body ?? "")) return "endpoint";
  const kind = failureKind({ status: r.status, message: text }, [p.name, p.model], { local: isLocal(p) });
  if (kind !== "error") return kind;
  return r.status >= 500 ? "server" : "refused";
}

// A reasoning model refuses max_tokens 1 ("max_tokens or model output limit was reached"): ask again with room.
const TOO_SHORT = /max_tokens|max_completion_tokens|output limit|max_output_tokens/i;

// One chat request in one format (and auth style). Resolves {ok, status, ms, reply?, error?}.
async function chatOnce(p, key, opts) {
  const r = await chatTry(p, key, opts, 1);
  return r.status === 400 && TOO_SHORT.test(r.body ?? "") ? chatTry(p, key, opts, 512) : r;
}

async function chatTry(p, key, { fetch: f, timeoutMs }, maxTokens) {
  const t0 = Date.now();
  const out = { ok: false };
  try {
    const res = await postChat(p, { model: p.model, messages: [{ role: "user", content: "Reply with OK." }], max_tokens: maxTokens, stream: false }, { key, fetch: f, signal: AbortSignal.timeout(timeoutMs) });
    out.status = res.status;
    out.ms = Date.now() - t0;
    const text = await res.text();
    if (res.ok) {
      let reply = "";
      try { reply = String(JSON.parse(text).choices?.[0]?.message?.content ?? ""); } catch { /* a 200 that is not JSON */ }
      Object.assign(out, { ok: true, reply: redact(reply, key).slice(0, 40) });
    } else {
      out.error = `HTTP ${res.status}: ${redact(text, key).replace(/\s+/g, " ").slice(0, 240)}`;
      out.body = text;
    }
  } catch (e) {
    out.ms = Date.now() - t0;
    out.error = `unreachable: ${redact(e.cause?.message ?? e.message, key)}`;
    out.unreachable = true;
  }
  return out;
}

/**
 * Test a saved provider (p from config.json) or unsaved settings {baseUrl, model, apiKey, format, auth}.
 * Returns {ok, format, status, ms, model, reply?, models?, model_listed?, auth?, reason?, error?, hint?}.
 */
export async function testProvider(p, { fetch: f = fetch, env = process.env, timeoutMs = TIMEOUT_MS } = {}) {
  const auto = !p.format || p.format === "auto";
  const formats = auto ? ["openai", "anthropic"] : [formatOf(p)];
  let key;
  try { key = p.apiKey ?? resolveApiKey(p, env); } catch (e) { return { ok: false, reason: "key", error: `API key lookup failed: ${redact(e.message)}` }; }
  let r = null;
  let target = null;
  const tried = [];
  for (const format of formats) {
    let base;
    try { base = normalizeBaseUrl(p.baseUrl, format); } catch (e) { return { ok: false, reason: "endpoint", error: e.message }; }
    target = { ...p, baseUrl: base, format };
    r = await chatOnce(target, key, { fetch: f, timeoutMs });
    // An Anthropic relay set up for ANTHROPIC_AUTH_TOKEN wants the key as a bearer token.
    if (format === "anthropic" && r.status === 401 && target.auth !== "bearer" && key) {
      const bearer = { ...target, auth: "bearer" };
      const r2 = await chatOnce(bearer, key, { fetch: f, timeoutMs });
      if (r2.ok) { r = r2; target = bearer; }
    }
    tried.push({ r, target });
    // Auto: an unreachable server or a success ends it; any refusal may be the other format's endpoint
    // (an Anthropic-only relay refuses a bearer key before it looks at the path).
    if (r.ok || r.unreachable) break;
  }
  // Neither answered: report the format whose endpoint exists (not 404/405), else the first.
  if (!r.ok && tried.length > 1) ({ r, target } = tried.find((t) => ![404, 405].includes(t.r.status)) ?? tried[0]);
  const out = { ok: r.ok, format: target.format, base_url: target.baseUrl, model: p.model, ...(target.auth === "bearer" && { auth: "bearer" }) };
  for (const k of ["status", "ms", "reply", "error"]) if (r[k] !== undefined) out[k] = r[k];
  if (!r.ok) {
    out.reason = reasonOf(r, target);
    const h = r.unreachable ? "check the base URL, and that this computer can reach it (a proxy or firewall may block it)" : hint(r.status, r.body ?? "", target.format);
    if (h) out.hint = auto && [404, 405].includes(r.status) ? "neither an OpenAI (/chat/completions) nor an Anthropic (/messages) endpoint answered at this base URL: check the relay's API address" : h;
  }
  // A server that did not answer the chat request will not list models either: do not make the user wait again.
  if (r.unreachable) return out;
  try {
    const ids = await listModels(target, { key, fetch: f, signal: AbortSignal.timeout(Math.min(timeoutMs, 8000)) });
    if (ids) Object.assign(out, { models: ids.slice(0, 40), models_total: ids.length, model_listed: ids.includes(p.model) });
  } catch { /* optional */ }
  return out;
}
