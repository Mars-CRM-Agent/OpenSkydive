// Failover between providers (docs/relay-providers.md, "Failover"): a provider entry may name others in
// `fallbacks` (["relay-b", "local-qwen4"]); when a request to it gets no answer, a key or endpoint refusal,
// a rate limit or a server error, the same request goes to the next one in that order. The planner
// (src/agent/chat.js) and the vision provider (src/vision/index.js) both use it; each candidate keeps its
// own URL, key, model, format and coordinate convention. Written for this project after LiteLLM's
// router fallbacks (MIT); NOTICE.md.

let source = () => [];

/** Where provider names resolve: the running service's providers (set by the Runtime, src/tools.js). */
export function setProviderSource(fn) { source = typeof fn === "function" ? fn : () => []; }

/** The providers p falls back to, in order: known names only, never p itself, a name once, no realtime brains. */
export function fallbacksOf(p, providers = source()) {
  const names = Array.isArray(p?.fallbacks) ? p.fallbacks : [];
  const seen = new Set([p?.name]);
  const out = [];
  for (const n of names) {
    if (typeof n !== "string" || seen.has(n)) continue;
    seen.add(n);
    const c = (providers ?? []).find((x) => x?.name === n);
    if (c && !c.realtime && c.baseUrl) out.push(c);
  }
  return out;
}

/** Whether a failed answer moves on to the next provider: key or endpoint refused, timeout, rate limit, server error. */
export const switchesOn = (status) => [401, 403, 404, 408, 409, 429].includes(status) || status >= 500;

/** A fetch error that means no answer came (not a stop the user asked for). */
export const unanswered = (e, signal) => !signal?.aborted && /fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR|socket|timeout/i.test(`${e?.message ?? e} ${e?.cause?.code ?? ""} ${e?.cause?.message ?? ""}`);
