// The steps of a Mars-owned bar around bar/session.js (docs/clients/mars-billing.md):
//   POST /ui/command-bar/prepare {region, mode, origin} (paired)  -> {bar_session, code_challenge, S256, expires_at}
//   POST /ui/command-bar {bar_session, code, mode, region, …}       -> the code is redeemed here before the bar opens;
//        a refused code opens nothing (no standalone bar, no microphone) and Mars gets the error
//   POST /ui/command-bar/end {bar_session?} (paired)                -> Mars's account signed out: stop, tell Mars, close
// A session also ends when the user closes the bar, when the pairing is revoked, at 12 hours, or on a 401 from Mars.
// Ending always stops the session's running task, sends DELETE …/current and forgets both credentials, even when Mars
// cannot be reached. The Mars app quitting ends nothing: the open bar stays Mars-owned, new tasks in it included.
import { randomBytes } from "node:crypto";
import { ApiError } from "../pair/guard.js";
import { MarsBarSession, pkce } from "./bar-session.js";
import { allowedOrigins, marsEnabled } from "./task.js";

const PREPARE_MS = 60_000;

export function checkOrigin(raw, origins) {
  let u;
  try { u = new URL(String(raw ?? "")); } catch { throw new ApiError(400, "invalid_body", "origin is not a URL"); }
  if (u.protocol !== "https:" || u.username || u.password || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) throw new ApiError(400, "invalid_body", "origin must be https://host[:port] only");
  if (!origins.includes(u.origin)) throw new ApiError(403, "mars_origin_forbidden", `origin ${u.origin} is not accepted`);
  return u.origin;
}

export class MarsBars {
  constructor({ runs, ui, events, cfg = () => runs.rt?.cfg, env = process.env, fetchImpl = globalThis.fetch, now = Date.now, log = () => {} }) {
    Object.assign(this, { runs, ui, events, cfg, env, fetchImpl, now, log });
    this.prepared = new Map(); // bar_<hex> -> {owner, verifier, origin, region, mode, expires}
  }

  prepare(rec, body) {
    if (!marsEnabled(this.cfg() ?? {}, this.env)) throw new ApiError(403, "mars_billing_disabled", "Mars-owned bars are turned off in this OpenSkydive");
    if (body.region === undefined || body.region === null || body.region === "") throw new ApiError(400, "region_required", 'region is required: "intl"');
    if (body.region !== "intl") throw new ApiError(451, "mars_region_blocked", "Mars-owned bars are not available in this region");
    const mode = body.mode ?? "text";
    if (mode !== "text" && mode !== "voice") throw new ApiError(400, "invalid_body", 'mode must be "text" or "voice"');
    const origin = checkOrigin(body.origin, allowedOrigins(this.cfg() ?? {}, this.env));
    for (const [id, p] of this.prepared) if (this.now() > p.expires) this.prepared.delete(id);
    const { verifier, challenge } = pkce();
    const id = `bar_${randomBytes(8).toString("hex")}`;
    const expires = this.now() + PREPARE_MS;
    this.prepared.set(id, { owner: rec.id, verifier, origin, region: body.region, mode, expires });
    return { bar_session: id, code_challenge: challenge, code_challenge_method: "S256", expires_at: new Date(expires).toISOString() };
  }

  /** Redeems the code for a prepared bar of this pairing; one use. Throws before anything opens when it fails. */
  async redeem(rec, body) {
    const p = this.prepared.get(body.bar_session);
    if (!p || p.owner !== rec.id) throw new ApiError(404, "not_found", "No prepared bar session for this pairing");
    this.prepared.delete(body.bar_session); // one use, right or wrong
    if (this.now() > p.expires) throw new ApiError(410, "bar_session_expired", "The prepared bar session expired; prepare again");
    if (body.region !== p.region || (body.mode ?? "text") !== p.mode) throw new ApiError(400, "invalid_body", "region and mode must match the prepared bar session");
    const bar = new MarsBarSession({ origin: p.origin, fetchImpl: this.fetchImpl, now: this.now, log: this.log });
    await bar.exchange(body.code, p.verifier);
    return bar;
  }

  /** Ends a Mars-owned bar session: stop its task, end it at Mars, forget the credentials, close the bar. */
  async end(s, reason, { close = true } = {}) {
    if (!s?.marsBar || s.marsEnded) return null;
    s.marsEnded = true;
    const run = this.runs.active;
    if (run && run.barSession === s.id && !run.result) run.stop();
    const out = await s.marsBar.end(reason);
    if (close) this.ui.cast({ type: "bar_close", bar_session: s.id, reason });
    this.events.cast(s.owner, { type: "bar", bar_session: s.id, state: "ended", reason });
    return out;
  }

  /** Shows who pays on the bar: at open, then after each run with the task's usage. */
  async billing(s, taskId) {
    let usage = { billing_owner: "mars" };
    if (taskId) {
      try { usage = await s.marsBar.usage(taskId); } catch (e) { if (e.code === "mars_session_revoked") await this.end(s, "revoked"); return null; }
    }
    const ev = { type: "bar_billing", bar_session: s.id, ...usage };
    this.ui.cast(ev);
    this.events.cast(s.owner, ev);
    return ev;
  }
}
