// Pairing (contract §1, docs/clients/pairing.md): an app asks with POST /pair/start, OpenSkydive shows its own window
// with a 6-digit code (default button: Deny), the user allows or denies there, and the app collects the token once
// with GET /pair/{id}?nonce= (long poll). At most one request waits at a time and three may start per minute.
import { randomBytes, randomInt } from "node:crypto";
import { ApiError } from "./guard.js";
import { DEFAULT_SCOPES, SCOPES, proofOf } from "./store.js";

export const PAIR_TTL_MS = 120_000;
const POLL_MAX_MS = 30_000;
const PER_MINUTE = 3;
const HEX = (n) => new RegExp(`^[0-9a-f]{${n}}$`, "i");

const text = (v, max) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

export class Pairing {
  // store: PairStore; ui: UiChannel; now: clock (tests)
  constructor({ store, ui, now = () => Date.now() }) {
    Object.assign(this, { store, ui, now });
    this.pending = new Map(); // pair_id -> {nonce, ask, code, expires, state, token?, waiters:Set}
    this.starts = [];
  }

  start(body) {
    const client = text(body.client, 40), name = text(body.client_name, 60);
    if (!client || !name || !HEX(32).test(String(body.nonce ?? ""))) throw new ApiError(400, "invalid_body", "client, client_name and a 32-hex-digit nonce are required");
    if (body.platform !== undefined && body.platform !== "mac" && body.platform !== "windows") throw new ApiError(400, "invalid_body", 'platform must be "mac" or "windows"');
    const scopes = body.scopes === undefined ? DEFAULT_SCOPES : body.scopes;
    if (!Array.isArray(scopes) || !scopes.length || !scopes.every((s) => SCOPES.includes(s))) throw new ApiError(400, "invalid_body", `scopes: any of ${SCOPES.join(", ")}`);
    this.sweep();
    const t = this.now();
    this.starts = this.starts.filter((s) => t - s < 60_000);
    if ([...this.pending.values()].some((p) => p.state === "pending") || this.starts.length >= PER_MINUTE) {
      throw new ApiError(429, "pair_rate_limited", "Another pairing is waiting, or too many started this minute");
    }
    if (!this.ui.connected) throw new ApiError(503, "app_unavailable", "Open the OpenSkydive app to pair");
    this.starts.push(t);
    const id = `pr_${randomBytes(8).toString("hex")}`;
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const ask = { client, client_name: name, client_version: text(body.client_version, 40), platform: body.platform ?? null, scopes: [...scopes] };
    const p = { id, nonce: body.nonce.toLowerCase(), ask, code, expires: t + PAIR_TTL_MS, state: "pending", waiters: new Set() };
    this.pending.set(id, p);
    this.ui.cast({ type: "pair", pair_id: id, client_name: name, client_version: ask.client_version, platform: ask.platform, scopes: ask.scopes, code, expires_in: PAIR_TTL_MS / 1000 });
    return { pair_id: id, code, expires_in: PAIR_TTL_MS / 1000 };
  }

  // The app's answer (from the pairing window, with the UI key).
  decide(id, allow) {
    const p = this.pending.get(id);
    if (!p || p.state !== "pending") throw new ApiError(404, "not_found", "No such pairing request");
    if (this.now() > p.expires) { this.settle(p, "expired"); throw new ApiError(410, "pair_expired", "The pairing request expired"); }
    if (allow) {
      const { secret, record } = this.store.issue(p.ask);
      Object.assign(p, { token: secret, record });
    }
    this.settle(p, allow ? "approved" : "denied");
    return { pair_id: id, state: p.state, client: p.record ?? null };
  }

  settle(p, state) {
    p.state = state;
    for (const w of p.waiters) w();
    p.waiters.clear();
    this.ui.cast({ type: "pair_closed", pair_id: p.id, state });
  }

  /** GET /pair/{id}?nonce=: waits up to `waitMs` for an answer; the token is in the first approved answer only. */
  async poll(id, nonce, waitMs = POLL_MAX_MS) {
    const p = this.pending.get(id);
    if (!p || p.nonce !== String(nonce ?? "").toLowerCase()) throw new ApiError(404, "not_found", "No such pairing request");
    const wait = Math.max(0, Math.min(POLL_MAX_MS, Number.isFinite(waitMs) ? waitMs : POLL_MAX_MS, p.expires - this.now()));
    if (p.state === "pending" && wait > 0) {
      await new Promise((resolve) => {
        const done = () => { clearTimeout(timer); p.waiters.delete(done); resolve(); };
        const timer = setTimeout(done, wait);
        p.waiters.add(done);
      });
    }
    if (p.state === "pending" && this.now() >= p.expires) this.settle(p, "expired");
    if (p.state === "expired") throw new ApiError(410, "pair_expired", "The pairing request expired; start again");
    const out = { state: p.state };
    if (p.state === "approved" && p.token) {
      Object.assign(out, { token: p.token, token_id: p.record.id, scopes: p.record.scopes });
      p.token = null; // returned once
    }
    return out;
  }

  /** GET /pair/proof?challenge=&token_id=: shows this listener holds the paired token's hash, bound to its own port. */
  proof(tokenId, challenge, port) {
    if (!/^[0-9a-f]{32,128}$/i.test(String(challenge ?? ""))) throw new ApiError(400, "invalid_body", "challenge: 32 to 128 hex digits");
    const rec = this.store.byId(String(tokenId ?? ""));
    if (!rec || rec.revoked_at) throw new ApiError(404, "unknown_token", "No live pairing with this token_id");
    return { token_id: rec.id, port, alg: "HMAC-SHA256", proof: proofOf(Buffer.from(rec.hash, "hex"), port, challenge.toLowerCase()) };
  }

  pendingView() {
    this.sweep();
    return [...this.pending.values()].filter((p) => p.state === "pending")
      .map((p) => ({ pair_id: p.id, client_name: p.ask.client_name, platform: p.ask.platform, scopes: p.ask.scopes, code: p.code, expires_in: Math.ceil((p.expires - this.now()) / 1000) }));
  }

  sweep() {
    const t = this.now();
    for (const p of this.pending.values()) {
      if (p.state === "pending" && t >= p.expires) this.settle(p, "expired");
      if (t - p.expires > 10 * 60_000) this.pending.delete(p.id);
    }
  }
}
