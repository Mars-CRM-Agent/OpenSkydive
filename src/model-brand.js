// Which maker's mark a model card shows (Settings > Model, relay and custom API cards, macOS and Windows alike).
// The brand comes from the model, not from the name the user gave the card: a realtime service first, then the
// model id, then the API host, then the card's name. A relay (api.aisa.one, OpenRouter, ...) serving deepseek-v4.1
// still shows DeepSeek. A host that serves many makers' models (Volcengine Ark, DashScope, Vertex AI) names no
// brand by itself, so a model there with an unknown id keeps the initials tile: null means "do not guess".
// Each brand is a file in app/Resources/Brands/<brand>.png; sources and terms are in NOTICE.md.

/** Model id patterns, checked in order; the first that matches wins. */
const MODEL = [
  ["mars", /^mars[-_ ]?\d/i],
  ["deepseek", /deepseek/i],
  ["gemini", /(^|[/_-])gemini([-_.]|$)/i],
  ["doubao", /doubao|seed-?realtime/i],
  ["claude", /claude/i],
  ["qwen", /(^|[/_-])(qwen|qwq|qvq)/i],
  ["openai", /^(openai\/)?(gpt-|chatgpt|o[1-9](-|$)|codex-)/i],
];

/** Hosts that serve one maker's models only. */
const HOST = [
  ["mars", /(^|\.)marsdata\.ai$/i],
  ["deepseek", /(^|\.)deepseek\.com$/i],
  ["gemini", /^generativelanguage\.googleapis\.com$/i],
  ["doubao", /^openspeech\.bytedance\.com$/i],
  ["claude", /^api\.anthropic\.com$/i],
  ["openai", /^api\.openai\.com$/i],
];

/** "realtime" values of live providers (src/agent/realtime.js, src/agent/doubao.js). */
const REALTIME = { "gemini-live": "gemini", doubao: "doubao" };

const first = (table, text) => (text ? table.find(([, re]) => re.test(text))?.[0] ?? null : null);

function hostOf(baseUrl) {
  if (!baseUrl) return "";
  try { return new URL(baseUrl).hostname; } catch { return String(baseUrl).replace(/^[a-z]+:\/\//i, "").split(/[/:]/)[0]; }
}

/** The brand id for a provider entry ({ name, baseUrl | base_url, model, realtime }), or null when unknown. */
export function modelBrand(p = {}) {
  return REALTIME[p.realtime] ?? first(MODEL, p.model) ?? first(HOST, hostOf(p.baseUrl ?? p.base_url)) ?? first(MODEL, p.name);
}
