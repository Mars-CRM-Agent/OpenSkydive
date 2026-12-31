// Model providers as a user manages them: add a relay (中转站) or any OpenAI- or Anthropic-format endpoint,
// switch to it, test it, remove it, give it fallbacks. One write path for the app's Settings (POST /providers/*) and for agents over MCP
// (execute_action providers.*, src/discovery/providers.js), docs/relay-providers.md.
//
// config.json keeps the provider entries (unrelated keys survive every write); an API key set here goes to
// provider-keys.json in the state folder (mode 0600), never to config.json, and is read by resolveApiKey.
// No function here logs or returns a key: results say only where a key comes from.
import { existsSync, readFileSync } from "node:fs";
import { storedKeyVar, DEFAULT_PROVIDER, canGround } from "./config.js";
import { isCloud } from "./account/index.js";
import { modelBrand } from "./model-brand.js";

import { readKeys, writeKeys, writeAtomic, savedKey } from "./provider-keys.js";

export const USES = ["both", "vision", "planner"];
export const FORMATS = ["openai", "anthropic"];
const AUTHS = ["x-api-key", "bearer"];

/** A refused input: the English message for agents and logs, plus a stable code and the values it names, which the
 *  app words in its interface language (issue #442; macOS RelayInputError, Windows RelayParts.InputError). */
export class ProviderInputError extends Error {
  constructor(code, message, params = {}) { super(message); this.code = code; this.params = params; }
}
const refuse = (code, message, params) => { throw new ProviderInputError(code, message, params); };

// Every literal key and anything shaped like a bearer secret is masked before text leaves this module.
export function redact(text, ...keys) {
  let s = String(text ?? "");
  for (const k of keys) if (k && k.length >= 4) s = s.split(k).join("***");
  return s.replace(/\b(sk|ak|key|pk)-[A-Za-z0-9_-]{8,}/g, "$1-***").replace(/(Bearer\s+)\S+/gi, "$1***");
}

export function readRoot(file) {
  if (!existsSync(file)) return {};
  const v = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`${file} must be a JSON object`);
  return v;
}

const writeRoot = (file, root) => writeAtomic(file, `${JSON.stringify(root, null, 2)}\n`, 0o644);

/**
 * Base URL as the client wants it: no trailing slash or endpoint. OpenAI format: /v1 when no path was given.
 * Anthropic format: ending in /v1, where /messages lives (https://api.example.com/anthropic -> .../anthropic/v1).
 */
export function normalizeBaseUrl(raw, format = "openai") {
  let u;
  try { u = new URL(String(raw ?? "").trim()); } catch { refuse("base_url_invalid", "base_url must be a full URL such as https://relay.example.com/v1"); }
  if (!/^https?:$/.test(u.protocol)) refuse("base_url_scheme", "base_url must start with http:// or https://");
  let path = u.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|completions|responses|models|messages)$/, "");
  if (format === "anthropic" ? !/\/v1$/.test(path) : !path) path = `${path}/v1`;
  return `${u.origin}${path}`;
}

function checkFallbacks(list, name, raw) {
  if (!Array.isArray(raw)) refuse("fallbacks_not_list", "fallbacks must be a list of provider names");
  const out = [];
  for (const n of raw.map((x) => String(x).trim()).filter(Boolean)) {
    if (n === name) refuse("fallback_self", "a provider cannot fall back to itself");
    if (!list.some((p) => p.name === n) && !isCloud(n)) refuse("fallback_unknown", `unknown fallback provider "${n}"; providers.list names them`, { name: n });
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

export function checkName(name, providers = []) {
  const n = String(name ?? "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(n)) refuse("name_invalid", "name must be 1-48 letters, digits, '.', '_' or '-', starting with a letter or digit");
  if (isCloud(n)) refuse("name_reserved", `"${n}" is reserved for the hosted model`, { name: n });
  const twin = providers.find((p) => p.name !== n && storedKeyVar(p.name) === storedKeyVar(n));
  if (twin) refuse("name_too_close", `"${n}" is too close to the existing provider "${twin.name}"; pick another name`, { name: n, other: twin.name });
  return n;
}

/** The entries of a config root. With none that reads screenshots (an empty list, or live video services only), the
 *  built-in preset the service then runs on comes first, so a write keeps it (issue #158). */
export function providersOf(root) {
  const list = Array.isArray(root.providers) ? root.providers.filter((p) => p?.name) : [];
  return list.some(canGround) || list.some((p) => p.name === DEFAULT_PROVIDER.name) ? list : [{ ...DEFAULT_PROVIDER }, ...list];
}

// The provider that reads screenshots, as loadConfig picks it: the saved one when it can, else the first that can.
const visionOf = (root, list) => (list.find((p) => p.name === root.provider && canGround(p)) ?? list.find(canGround) ?? list[0]).name;

/** Where a provider's key comes from: config, env, saved (provider-keys.json), app (the app's Keychain), command or none. */
export function keySource(p, env = process.env) {
  if (p.apiKey) return "config";
  if (p.apiKeyEnv && env[p.apiKeyEnv]) return "env";
  if (savedKey(p.name, env)) return "saved";
  if (env[storedKeyVar(p.name)]) return "app";
  if (Array.isArray(p.apiKeyCommand)) return "command";
  return "none";
}

/** The providers in config.json with what serves now; never a key. hosted: the planner name the account forces, if any. */
export function listProviders(file, { env = process.env, hosted = null } = {}) {
  const root = readRoot(file);
  const list = providersOf(root);
  const vision = visionOf(root, list);
  const chosenPlanner = list.some((p) => p.name === root.agent?.provider) ? root.agent.provider : vision;
  return {
    vision, planner: hosted ?? chosenPlanner, ...(hosted && { planner_note: `the hosted model ${hosted} plans while you are signed in with "Use the hosted model" on; ${chosenPlanner} plans once it is off` }),
    providers: list.map((p) => ({
      name: p.name, base_url: p.baseUrl, model: p.model, format: p.format === "anthropic" ? "anthropic" : "openai", convention: p.convention ?? "norm1000", key: keySource(p, env),
      ...(Array.isArray(p.fallbacks) && p.fallbacks.length && { fallbacks: p.fallbacks }),
      ...(modelBrand(p) && { brand: modelBrand(p) }),
      in_use: [p.name === vision && "vision", p.name === (hosted ?? chosenPlanner) && "planner"].filter(Boolean),
    })),
  };
}

/** Add or update one provider (and its key); with use, switch to it. Returns what changed, never the key. */
export function setProvider(file, input, { env = process.env } = {}) {
  const root = readRoot(file);
  const list = providersOf(root);
  const name = checkName(input.name, list);
  const old = list.find((p) => p.name === name);
  if (!old && (!input.base_url || !input.model)) refuse("needs_url_model", "a new provider needs base_url and model");
  const entry = { ...(old ?? { convention: "pixels", stream: true }), name };
  if (input.format !== undefined) {
    if (!FORMATS.includes(input.format)) throw new Error(`format must be one of ${FORMATS.join(", ")}`);
    if (input.format === "anthropic") entry.format = "anthropic"; else delete entry.format;
  }
  if (input.auth !== undefined) {
    if (!AUTHS.includes(input.auth)) throw new Error(`auth must be one of ${AUTHS.join(", ")}`);
    if (input.auth === "bearer") entry.auth = "bearer"; else delete entry.auth;
  }
  if (input.fallbacks !== undefined) {
    const fb = checkFallbacks(list, name, input.fallbacks);
    if (fb.length) entry.fallbacks = fb; else delete entry.fallbacks;
  }
  if (input.base_url || (input.format !== undefined && entry.baseUrl)) entry.baseUrl = normalizeBaseUrl(input.base_url ?? entry.baseUrl, entry.format);
  if (input.model) entry.model = String(input.model).trim();
  if (input.convention) entry.convention = input.convention;
  if (typeof input.stream === "boolean") entry.stream = input.stream;
  const key = typeof input.api_key === "string" ? input.api_key.trim() : "";
  if (key) {
    // The saved key is the one used: drop sources that would win over it (resolveApiKey order).
    delete entry.apiKey; delete entry.apiKeyEnv; delete entry.apiKeyCommand;
    writeKeys({ ...readKeys(env), [name]: key }, env);
  }
  root.providers = old ? list.map((p) => (p.name === name ? entry : p)) : [...list, entry];
  if (!root.provider) root.provider = visionOf(root, list);
  writeRoot(file, root);
  const used = input.use ? useProvider(file, { name, for: input.for }) : null;
  return { name, added: !old, base_url: entry.baseUrl, model: entry.model, format: entry.format ?? "openai", convention: entry.convention, ...(entry.fallbacks && { fallbacks: entry.fallbacks }), key: keySource(entry, env), ...(used && { switched: used.switched }) };
}

/** Make a provider the vision (grounding) provider, the planner, or both. A live video service only plans. */
export function useProvider(file, { name, for: use = "both" } = {}) {
  if (!USES.includes(use)) throw new Error(`for must be one of ${USES.join(", ")}`);
  const root = readRoot(file);
  const list = providersOf(root);
  const picked = list.find((p) => p.name === name);
  if (!picked) throw new Error(`unknown provider "${name}"; providers.list names them`);
  if (use !== "planner" && !canGround(picked)) {
    if (!picked.realtime) throw new Error(`"${name}" has no base_url; set one first`);
    if (use === "vision") throw new Error(`"${name}" is a live video service: it plans tasks and cannot read screenshots`);
    use = "planner";
  }
  root.providers = list;
  if (use !== "planner") root.provider = name;
  if (use !== "vision") root.agent = { ...(root.agent ?? {}), provider: name };
  writeRoot(file, root);
  return { name, switched: use };
}

/** Remove a provider and its saved key. The last one stays; a removed active one hands over to the first left. */
export function removeProvider(file, { name } = {}, { env = process.env } = {}) {
  const root = readRoot(file);
  const list = providersOf(root);
  if (!list.some((p) => p.name === name)) throw new Error(`unknown provider "${name}"`);
  if (list.length < 2) throw new Error("the last provider cannot be removed");
  root.providers = list.filter((p) => p.name !== name);
  if (root.provider === name || !root.provider) root.provider = visionOf(root, root.providers);
  if (root.agent?.provider === name) delete root.agent.provider;
  for (const p of root.providers) {
    if (!Array.isArray(p.fallbacks)) continue;
    p.fallbacks = p.fallbacks.filter((n) => n !== name);
    if (!p.fallbacks.length) delete p.fallbacks;
  }
  writeRoot(file, root);
  const keys = readKeys(env);
  if (name in keys) { delete keys[name]; writeKeys(keys, env); }
  return { name, removed: true, vision: root.provider };
}

