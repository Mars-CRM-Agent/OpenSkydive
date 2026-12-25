// The built-in oMLX preset (config.js DEFAULT_PROVIDER) names port 8130, but oMLX listens on 8000 by
// default (issue #253). While the entry is as shipped, requests go to whichever of the two answers:
// 8130 first, so existing setups are unaffected, then 8000 when the server there lists the preset's
// model (many unrelated programs use 8000). The config file is never rewritten.
import { DEFAULT_PROVIDER, resolveApiKey } from "./config.js";

export const ALTERNATE_BASE_URL = "http://127.0.0.1:8000/v1";

const PROBE_MS = 1500;
const FRESH_MS = 20000;

export const isShippedPreset = (p) =>
  !!p && p.name === DEFAULT_PROVIDER.name && p.baseUrl === DEFAULT_PROVIDER.baseUrl && p.model === DEFAULT_PROVIDER.model;

// The model ids the server lists, or null when it does not answer with a model list.
async function listed(baseUrl, key, f, ms) {
  try {
    const r = await f(`${baseUrl}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(ms) });
    if (!r.ok) return null;
    const data = (await r.json())?.data;
    return Array.isArray(data) ? data.map((m) => m?.id) : null;
  } catch {
    return null;
  }
}

export function localPresetResolver({ fetch: f = (...a) => fetch(...a), now = Date.now, ms = PROBE_MS } = {}) {
  let last = null; // { baseUrl, at }: only a server that answered is remembered
  return async function localBase(p) {
    if (!isShippedPreset(p)) return p?.baseUrl;
    if (last && now() - last.at < FRESH_MS) return last.baseUrl;
    const key = resolveApiKey(p);
    let found = null;
    if (await listed(p.baseUrl, key, f, ms)) found = p.baseUrl;
    else if ((await listed(ALTERNATE_BASE_URL, key, f, ms))?.includes(p.model)) found = ALTERNATE_BASE_URL;
    last = found ? { baseUrl: found, at: now() } : null;
    return found ?? p.baseUrl;
  };
}

export const localBase = localPresetResolver();
