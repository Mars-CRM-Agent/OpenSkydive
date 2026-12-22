// Per-client bearer tokens with per-app allowlists (docs/client-tokens.md).
// Secrets are hashed with SHA-256 at rest (mode 0600, atomic rename) and compared in constant time.
// App grants are checked before lane acquisition, desk locks or executor calls.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { HIGH_RISK } from "./executor/approvals.js";
import { isBundleId, resolveBundleId } from "./executor/app-id.js";
import { platform } from "./platform/index.js";

const VERSION = 1;
const TOKEN_PREFIX = "osd_tok_";
const MAX_NAME = 60;

export const defaultTokensPath = (env = process.env, os = platform) => env.OPENSKYDIVE_TOKENS_FILE || os.tokensPath();

export const hashToken = (secret) => createHash("sha256").update(String(secret), "utf8").digest("hex");

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a), "utf8");
  const bb = Buffer.from(String(b), "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// Parse an HTTP Authorization header. Distinguishes "no header" from "malformed header".
export function extractBearer(header) {
  if (header === undefined || header === null || header === "") return { present: false, token: null };
  const m = /^Bearer\s+(\S+)$/i.exec(String(header).trim());
  return { present: true, token: m ? m[1] : null };
}

function publicView(t) {
  return { id: t.id, name: t.name, prefix: t.prefix, allowedApps: [...t.allowedApps], createdAt: t.createdAt };
}

function readStore(path) {
  let raw;
  try { raw = readFileSync(path, "utf8"); } catch (e) { if (e.code === "ENOENT") return { raw: null, tokens: [] }; throw e; }
  const doc = JSON.parse(raw);
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.tokens)) {
    throw new Error(`${path} is not a valid tokens file; leaving it untouched`);
  }
  return { raw, tokens: doc.tokens };
}

function writeStore(path, change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { raw, tokens } = readStore(path);
    const next = change(tokens.map((t) => ({ ...t, allowedApps: [...(t.allowedApps ?? [])] })));
    mkdirSync(dirname(path), { recursive: true });
    const tmp = join(dirname(path), `.tokens.${process.pid}.${Date.now()}.${attempt}`);
    const body = `${JSON.stringify({ version: VERSION, tokens: next }, null, 2)}\n`;
    writeFileSync(tmp, body, { mode: 0o600, flag: "wx" });
    if (readStore(path).raw !== raw) { rmSync(tmp, { force: true }); continue; }
    renameSync(tmp, path);
    return next;
  }
  throw new Error(`${path} kept changing; token update aborted`);
}

export function normalizeApps(apps, os = platform) {
  const out = [];
  const seen = new Set();
  for (const raw of apps ?? []) {
    const id = os.appId(String(raw));
    const key = id.toLowerCase();
    if (HIGH_RISK.has(key)) throw new Error(`${id} is high risk (a password manager, terminal or remote-control app); OpenSkydive does not grant it`);
    if (!seen.has(key)) { seen.add(key); out.push(id); }
  }
  return out;
}

function findIndex(tokens, idOrName) {
  const q = String(idOrName ?? "").trim();
  if (!q) throw new Error("token id or name is required");
  const byId = tokens.findIndex((t) => t.id === q);
  if (byId >= 0) return byId;
  const matches = tokens.map((t, i) => (t.name === q ? i : -1)).filter((i) => i >= 0);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new Error(`multiple tokens named "${q}"; specify the token id instead`);
  throw new Error(`token "${q}" not found`);
}

export function createToken({ name, apps = [], path = defaultTokensPath(), os = platform } = {}) {
  const clean = String(name ?? "").trim();
  if (!clean) throw new Error("token name is required");
  if (clean.length > MAX_NAME) throw new Error(`token name must be at most ${MAX_NAME} characters`);
  const allowedApps = normalizeApps(apps, os);
  const secret = `${TOKEN_PREFIX}${randomBytes(24).toString("hex")}`;
  const record = {
    id: `tok_${randomBytes(4).toString("hex")}`,
    name: clean,
    hash: hashToken(secret),
    prefix: secret.slice(0, 12),
    allowedApps,
    createdAt: new Date().toISOString(),
  };
  writeStore(path, (tokens) => [...tokens, record]);
  return { token: secret, record: publicView(record) };
}

export function listTokens(path = defaultTokensPath()) {
  return readStore(path).tokens.map(publicView);
}

export function grantApps(idOrName, apps, { path = defaultTokensPath(), os = platform } = {}) {
  const add = normalizeApps(apps, os);
  if (!add.length) throw new Error("at least one --app is required");
  let updated;
  writeStore(path, (tokens) => {
    const idx = findIndex(tokens, idOrName);
    const cur = tokens[idx];
    const seen = new Set(cur.allowedApps.map((a) => a.toLowerCase()));
    for (const id of add) {
      if (!seen.has(id.toLowerCase())) { seen.add(id.toLowerCase()); cur.allowedApps.push(id); }
    }
    updated = publicView(cur);
    return tokens;
  });
  return updated;
}

export function revokeApps(idOrName, apps, { path = defaultTokensPath(), os = platform } = {}) {
  const drop = new Set(normalizeApps(apps, os).map((a) => a.toLowerCase()));
  if (!drop.size) throw new Error("at least one --app is required");
  let updated;
  writeStore(path, (tokens) => {
    const idx = findIndex(tokens, idOrName);
    const cur = tokens[idx];
    cur.allowedApps = cur.allowedApps.filter((a) => !drop.has(a.toLowerCase()));
    updated = publicView(cur);
    return tokens;
  });
  return updated;
}

export function revokeToken(idOrName, { path = defaultTokensPath() } = {}) {
  let removed;
  writeStore(path, (tokens) => {
    const idx = findIndex(tokens, idOrName);
    removed = publicView(tokens[idx]);
    tokens.splice(idx, 1);
    return tokens;
  });
  return removed;
}

// Hot-reloading read-only view of tokens.json for the HTTP server (stat-cached by mtime + size).
export class TokenStore {
  constructor(path = defaultTokensPath(), log = () => {}) {
    this.path = path;
    this.log = log;
    this.sig = null;
    this.tokens = [];
  }

  load() {
    if (!this.path) return [];
    let st;
    try { st = statSync(this.path); } catch (e) {
      if (e.code === "ENOENT") { this.sig = null; this.tokens = []; return this.tokens; }
      this.log(`tokens: stat failed: ${e.message}`);
      return this.tokens;
    }
    const sig = `${st.mtimeMs}:${st.size}`;
    if (sig === this.sig) return this.tokens;
    try {
      this.tokens = readStore(this.path).tokens;
      this.sig = sig;
    } catch (e) {
      this.log(`tokens: could not read ${this.path}: ${e.message}`);
    }
    return this.tokens;
  }

  match(secret) {
    if (!secret) return null;
    const h = hashToken(secret);
    for (const t of this.load()) {
      if (typeof t?.hash === "string" && safeEqual(t.hash, h)) {
        return { id: t.id, name: t.name, allowedApps: Array.isArray(t.allowedApps) ? t.allowedApps : [] };
      }
    }
    return null;
  }
}

// Authenticate an HTTP request or WebSocket upgrade against OPENSKYDIVE_TOKEN and per-client tokens.
export function authenticateRequest(req, url, { masterToken = null, store = null, allowQueryToken = false } = {}) {
  const qtok = allowQueryToken ? url.searchParams.get("token") : null;
  const auth = req.headers.authorization ?? (qtok ? `Bearer ${qtok}` : undefined);
  const { present, token: secret } = extractBearer(auth);
  if (!present) {
    if (masterToken) return { ok: false, status: 401, code: "unauthorized", message: "Bearer token required" };
    return { ok: true, kind: "open", token: null };
  }
  if (secret && masterToken && safeEqual(secret, masterToken)) return { ok: true, kind: "master", token: null };
  const matched = secret && store ? store.match(secret) : null;
  if (matched) return { ok: true, kind: "client", token: matched };
  return { ok: false, status: 401, code: "invalid_token", message: "Invalid or revoked bearer token" };
}

export function httpErrorJson(code, message) {
  return JSON.stringify({ ok: false, error: { code, message } });
}

// Resolve `app` to a canonical app ID without launching it, and check against `grant.allowedApps`.
export async function checkAppGrant(grant, app, { os = platform, resolveMacApp = resolveBundleId } = {}) {
  const raw = typeof app === "string" ? app.trim() : "";
  if (!raw) {
    return { allowed: false, code: "app_not_allowed", app: app ?? null, resolvedApp: null, tokenId: grant.id, message: "App is required for this token" };
  }
  let resolved = null;
  if (os.name === "win32") {
    try { resolved = os.appId(raw); } catch { resolved = null; }
  } else if (isBundleId(raw)) {
    resolved = raw;
  } else if (raw.endsWith(".app") || raw.includes("/")) {
    try { resolved = os.appId(raw); } catch { resolved = await resolveMacApp(raw); }
  } else {
    resolved = await resolveMacApp(raw);
  }
  if (!resolved) {
    return { allowed: false, code: "app_not_allowed", app: raw, resolvedApp: null, tokenId: grant.id,
      message: `App "${raw}" could not be resolved to an allowed app for this token` };
  }
  const ok = (grant.allowedApps ?? []).some((a) => String(a).toLowerCase() === resolved.toLowerCase());
  if (ok) return { allowed: true, resolvedApp: resolved };
  return { allowed: false, code: "app_not_allowed", app: raw, resolvedApp: resolved, tokenId: grant.id,
    message: `App "${raw}" is not allowed for this token` };
}

// Stable MCP CallToolResult payload for a denied app grant.
export function appNotAllowedResult(denial) {
  const payload = {
    ok: false,
    error: denial.message,
    error_code: denial.code,
    ...(typeof denial.app === "string" && denial.app ? { app: denial.app } : {}),
    resolved_app: denial.resolvedApp,
    token_id: denial.tokenId,
  };
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload, isError: true };
}
