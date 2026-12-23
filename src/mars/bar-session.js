// A Mars-owned command bar (docs/clients/mars-billing.md, phase one). Mars only opens the bar; everything else runs in
// OpenSkydive. The paired Mars app asks for a challenge (POST /ui/command-bar/prepare), its server issues a code for it,
// and this service redeems the code itself with the verifier it kept, so neither credential ever passes through the
// Mars app:
//   POST <origin>/api/openskydive/mars/bar-sessions/exchange {code, code_verifier} -> {bar_session_id, billing_owner,
//        credential, expires_at}: the bar credential (no model calls with it; 12 hours at most)
//   with the bar credential: POST …/mars/bar-sessions/tasks {client_task_id} -> a task grant; POST
//        …/mars/tasks/{id}/segments {request_id}; POST …/mars/tasks/{id}/credential (a fresh task credential); GET
//        …/mars/tasks/{id}/usage; DELETE …/mars/bar-sessions/current (ends the session, 204)
// Paths and codes: Mars_CRM/docs/mars-skydive-billing-contract.md (Mars_agent 9d28efd4).
// Both credentials live in private fields, in memory only. Mars's own session number (bar_session_id) is kept apart
// from this service's bar_<hex> session id. A 401 anywhere means revoked: the session ends, nothing falls back.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ApiError } from "../pair/guard.js";
import { noRedirect } from "./brain.js";
import { MarsTask, MARS_PATH } from "./task.js";

export const MAX_BAR_MS = 12 * 3600_000;
const MARS = "/api/openskydive/mars";
const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A verifier and its S256 challenge (RFC 7636). */
export function pkce() {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
}

export class MarsRevoked extends ApiError {
  constructor(message = "Mars ended this session") { super(401, "mars_session_revoked", message); }
}

export class MarsBarSession {
  #credential;
  constructor({ origin, fetchImpl = globalThis.fetch, now = Date.now, log = () => {} }) {
    Object.assign(this, { origin, now, log, marsSessionId: null, billingOwner: null, expiresAt: 0, ended: false });
    this.fetch = noRedirect(fetchImpl);
  }

  get live() { return !this.ended && !!this.#credential && this.now() < this.expiresAt; }

  async call(method, path, body, { bearer = this.#credential } = {}) {
    const headers = { accept: "application/json" };
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let res;
    try {
      res = await this.fetch(`${this.origin}${MARS}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    } catch (e) {
      if (e.code === "mars_redirect_refused") throw new ApiError(502, e.code, e.message);
      throw new ApiError(502, "mars_unreachable", "Mars could not be reached; try again");
    }
    const text = await res.text().catch(() => "");
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
    // A refused launch code (401 invalid_launch_code) is the caller's error, not a revocation of a session we hold.
    if (res.status === 401 && path === "/bar-sessions/exchange") throw new ApiError(401, data.error ?? "invalid_launch_code", data.message ?? "Mars refused the launch code; request a new one");
    // A closed or mismatched credential: 401, or 404 on a task route. Either way the session is over.
    if (res.status === 401 || (res.status === 404 && path.startsWith("/tasks/"))) { this.clear(); throw new MarsRevoked(); }
    if (!res.ok) throw new ApiError(res.status === 402 ? 402 : res.status === 409 ? 409 : 502, data.error ?? `mars_http_${res.status}`, data.message ?? `Mars answered HTTP ${res.status}`,
      res.status === 402 ? { available_millicredits: data.available_millicredits ?? null, required_millicredits: data.required_millicredits ?? null } : {});
    return data;
  }

  /** Redeems the code with the kept verifier; throws, and keeps nothing, when Mars refuses it. */
  async exchange(code, verifier) {
    if (typeof code !== "string" || !code || code.length > 512) throw new ApiError(400, "invalid_body", "code is required");
    const r = await this.call("POST", "/bar-sessions/exchange", { code, code_verifier: verifier }, { bearer: null });
    const exp = Date.parse(String(r.expires_at ?? ""));
    if (typeof r.credential !== "string" || !r.credential || !Number.isFinite(exp)) throw new ApiError(502, "mars_bad_answer", "Mars answered without a bar credential");
    if (r.billing_owner && r.billing_owner !== "mars") throw new ApiError(502, "mars_bad_answer", `unexpected billing owner ${r.billing_owner}`);
    this.#credential = r.credential;
    this.marsSessionId = r.bar_session_id ?? null;
    this.billingOwner = "mars";
    this.expiresAt = Math.min(exp, this.now() + MAX_BAR_MS); // never past 12 hours, whatever the answer says
    return this;
  }

  assertLive() {
    if (this.ended || !this.#credential) throw new MarsRevoked("This Mars session has ended; open the bar from Mars again");
    if (this.now() >= this.expiresAt) throw new ApiError(410, "mars_session_expired", "This Mars session expired; open the bar from Mars again");
  }

  taskOf(grant, fallbackId) {
    const exp = Date.parse(String(grant.expires_at ?? ""));
    if (typeof grant.credential !== "string" || !grant.credential || !Number.isFinite(exp)) throw new ApiError(502, "mars_bad_answer", "Mars answered without a task credential");
    return new MarsTask({ taskId: grant.task_id ?? fallbackId, segment: grant.segment ?? 1, baseUrl: `${this.origin}${MARS_PATH}`, credential: grant.credential, expiresAt: exp });
  }

  /** A new Mars task for one run, with its first segment. */
  async task(clientTaskId = randomUUID()) {
    this.assertLive();
    return this.taskOf(await this.call("POST", "/bar-sessions/tasks", { client_task_id: clientTaskId }), null);
  }

  /** The next segment of a paused task (the user pressed Continue). */
  async segment(taskId) {
    this.assertLive();
    return this.taskOf(await this.call("POST", `/tasks/${encodeURIComponent(taskId)}/segments`, { request_id: randomUUID() }), taskId);
  }

  /** A fresh task credential for the same segment (a run near its credential's end). */
  async refresh(taskId) {
    this.assertLive();
    return this.taskOf(await this.call("POST", `/tasks/${encodeURIComponent(taskId)}/credential`, {}), taskId);
  }

  async usage(taskId) {
    this.assertLive();
    return usageView(await this.call("GET", `/tasks/${encodeURIComponent(taskId)}/usage`));
  }

  /** Ends the session at Mars and forgets both credentials, even when Mars cannot be reached. */
  async end(reason = "ended") {
    if (this.ended) return { ended: true, already: true };
    const had = !!this.#credential;
    let sent = false;
    try { if (had) { await this.call("DELETE", "/bar-sessions/current"); sent = true; } } catch { /* cleared below either way */ }
    this.clear();
    this.log(`mars: bar session ended (${reason})${had && !sent ? ", Mars not told" : ""}`);
    return { ended: true, sent };
  }

  clear() { this.#credential = null; this.ended = true; }

  toJSON() { return { billing_owner: this.billingOwner, expires_at: this.expiresAt ? new Date(this.expiresAt).toISOString() : null, ended: this.ended }; }
  [Symbol.for("nodejs.util.inspect.custom")]() { return `MarsBarSession(${this.ended ? "ended" : "live"})`; }
}

/** What the bar shows: credits (1 credit = 1000 millicredits); a daily balance that cannot pay is never counted as available. */
export function usageView(u = {}) {
  const c = (m) => (Number.isFinite(Number(m)) ? Math.round(Number(m)) / 1000 : null);
  const state = ["available", "daily_only", "empty"].includes(u.balance_state) ? u.balance_state : null;
  return {
    billing_owner: "mars",
    balance_state: state,
    account_credits: c(u.account_balance_millicredits),
    daily_credits: c(u.daily_balance_millicredits),
    available_credits: state === "available" ? c(u.account_balance_millicredits) : 0,
    segment_reserved_credits: c(u.segment_reserved_millicredits),
    segment_remaining_credits: c(u.segment_remaining_millicredits),
    charged_credits: c(u.charged_millicredits ?? u.segment_charged_millicredits),
  };
}
