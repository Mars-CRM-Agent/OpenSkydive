// Sign-in handoff from a paired app (contract §4, docs/clients/pairing.md). The app asks for a PKCE challenge, gets a
// one-time 60 s code for it from its own server (POST /api/me/openskydive/handoff-code, the Mars side), and hands the
// code back here with the account the user confirmed. Nothing is saved until the new token's account is the one the
// user confirmed: a mismatch changes nothing and revokes the new token. Its own pending map: the browser sign-in's
// GET /account/callback can never redeem a handoff.
import { createHash, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { ApiError } from "../pair/guard.js";

export const HANDOFF_TTL_MS = 60_000;
const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function maskEmail(email) {
  const m = /^([^@]+)@(.+)$/.exec(String(email ?? ""));
  if (!m) return null;
  return `${m[1].slice(0, 1)}***@${m[2]}`;
}

const accountView = (a) => (a?.user_id ? { user_id: a.user_id, email_masked: maskEmail(a.email) } : null);

export class Handoff {
  // account: Account (store, api, applyProvider, status, log); now: clock (tests)
  constructor(account, { now = () => Date.now() } = {}) {
    Object.assign(this, { account, now });
    this.current = null; // one handoff at a time
  }

  current_account() {
    const s = this.account.store.load();
    return s.token ? accountView(s.account) : null;
  }

  start(owner) {
    if (this.current && this.now() < this.current.expires) throw new ApiError(409, "handoff_in_progress", "Another sign-in handoff is in progress");
    const verifier = b64url(randomBytes(32));
    const h = {
      id: `ho_${randomBytes(8).toString("hex")}`, state: b64url(randomBytes(24)), verifier, owner,
      challenge: b64url(createHash("sha256").update(verifier).digest()), redirect: this.account.redirectUri(), expires: this.now() + HANDOFF_TTL_MS,
    };
    this.current = h;
    return {
      handoff_id: h.id, state: h.state, code_challenge: h.challenge, code_challenge_method: "S256", redirect_uri: h.redirect,
      device: hostname().slice(0, 60), server: this.account.cfg.account.api, current_account: this.current_account(), expires_in: HANDOFF_TTL_MS / 1000,
    };
  }

  async complete(owner, body) {
    const h = this.current;
    // One try: a call naming this pairing's handoff uses it up, right or wrong; another pairing cannot use it up.
    if (h && h.id === body.handoff_id && h.owner === owner) this.current = null;
    if (!h || h.id !== body.handoff_id || h.state !== body.state || h.owner !== owner || this.now() >= h.expires) {
      throw new ApiError(410, "handoff_expired", "This handoff expired or is unknown; start again");
    }
    if (typeof body.code !== "string" || !body.code || typeof body.confirmed_user_id !== "string" || !body.confirmed_user_id) {
      throw new ApiError(400, "invalid_body", "code and confirmed_user_id are required");
    }
    const { store, api } = this.account;
    const before = store.load();
    const now = before.token ? before.account?.user_id ?? null : null;
    if ((body.replace_user_id ?? null) !== now) throw new ApiError(409, "account_mismatch", "OpenSkydive is signed in to another account than the one named", { current_account: this.current_account() });
    let r;
    try {
      r = await api.call("POST", "/api/openskydive/device/token", { body: { code: body.code, code_verifier: h.verifier, redirect_uri: h.redirect } });
    } catch (e) {
      if (e.status === 0 || e.status >= 500) throw new ApiError(502, "upstream_failed", e.message);
      throw new ApiError(400, "invalid_grant", e.message, { upstream: e.code });
    }
    if (!r?.token) throw new ApiError(502, "upstream_failed", "The server answered without a token");
    if (r.account?.user_id !== body.confirmed_user_id) {
      await api.call("DELETE", "/api/openskydive/device/token", { token: r.token }).catch((e) => this.account.log(`account: handoff token not revoked: ${e.message}`));
      throw new ApiError(409, "account_mismatch", "The code belongs to another account than the one confirmed; nothing was changed", { current_account: this.current_account() });
    }
    store.save({ ...before, token: r.token, account: r.account ?? null, memory_sent: [], use_hosted: undefined });
    this.account.applyProvider();
    this.account.usage?.signedIn?.();
    if (before.token && before.token !== r.token) {
      await api.call("DELETE", "/api/openskydive/device/token", { token: before.token }).catch((e) => this.account.log(`account: old device token not revoked: ${e.message}`));
    }
    this.account.log(`account: signed in by handoff as ${maskEmail(r.account?.email) ?? "?"}`);
    const a = r.account ?? {};
    return { account: { user_id: a.user_id, email_masked: maskEmail(a.email), plan: a.plan ?? null, credits: a.credits ?? null } };
  }
}
