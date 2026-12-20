// Connection test of one provider (src/providers.js, the Test button of Settings > Model and providers.test over
// MCP): the smallest Chat Completions request (max_tokens 1) with its model and key, which proves the URL,
// the key and the model name together, plus GET /models for the names the server lists (many relays do
// not serve it; that alone is no failure). Results and errors never carry the key (redact).
import { resolveApiKey } from "./config.js";
import { normalizeBaseUrl, redact } from "./providers.js";

const TIMEOUT_MS = 20000;

// What the user can do about a failed status.
function hint(status, body) {
  if (status === 401 || status === 403) return "the API key was refused: check it, and that it is allowed to use this model";
  if (status === 404) return "no Chat Completions endpoint here: OpenSkydive speaks the OpenAI format at <base_url>/chat/completions, so use the relay's OpenAI-compatible base URL (usually ending in /v1), not an Anthropic /v1/messages one";
  if (status === 429) return "the relay is rate limiting or out of credit";
  if (/model/i.test(body) && status >= 400 && status < 500) return "the relay does not know this model name: pick one it lists";
  if (status >= 500) return "the relay answered with a server error; try again or ask its operator";
  return null;
}

/**
 * Test a saved provider (p from config.json) or unsaved settings {baseUrl, model, apiKey}.
 * Returns {ok, status, ms, model, reply?, models?, model_listed?, error?, hint?}.
 */
export async function testProvider(p, { fetch: f = fetch, env = process.env, timeoutMs = TIMEOUT_MS } = {}) {
  let base;
  try { base = normalizeBaseUrl(p.baseUrl); } catch (e) { return { ok: false, error: e.message }; }
  let key;
  try { key = p.apiKey ?? resolveApiKey(p, env); } catch (e) { return { ok: false, error: `API key lookup failed: ${redact(e.message)}` }; }
  const headers = { "content-type": "application/json", ...(key && { authorization: `Bearer ${key}` }) };
  const t0 = Date.now();
  const out = { ok: false, base_url: base, model: p.model };
  try {
    const res = await f(`${base}/chat/completions`, {
      method: "POST", headers, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ model: p.model, messages: [{ role: "user", content: "Reply with OK." }], max_tokens: 1, stream: false }),
    });
    out.status = res.status;
    out.ms = Date.now() - t0;
    const text = await res.text();
    if (res.ok) {
      let reply = "";
      try { reply = String(JSON.parse(text).choices?.[0]?.message?.content ?? ""); } catch { /* a 200 that is not JSON */ }
      Object.assign(out, { ok: true, reply: redact(reply, key).slice(0, 40) });
    } else {
      out.error = `HTTP ${res.status}: ${redact(text, key).replace(/\s+/g, " ").slice(0, 240)}`;
      const h = hint(res.status, text);
      if (h) out.hint = h;
    }
  } catch (e) {
    out.ms = Date.now() - t0;
    out.error = `unreachable: ${redact(e.cause?.message ?? e.message, key)}`;
    out.hint = "check the base URL, and that this computer can reach it (a proxy or firewall may block it)";
  }
  try {
    const r = await f(`${base}/models`, { headers, signal: AbortSignal.timeout(Math.min(timeoutMs, 8000)) });
    if (r.ok) {
      const ids = ((await r.json()).data ?? []).map((m) => m?.id).filter((id) => typeof id === "string");
      if (ids.length) Object.assign(out, { models: ids.slice(0, 40), models_total: ids.length, model_listed: ids.includes(p.model) });
    }
  } catch { /* optional */ }
  return out;
}
