// POST /ui/command-bar (contract §3): a paired app opens OpenSkydive's command bar, in text or voice mode, with text
// filled in but never sent. The request reaches the app once, through /ui/stream (bar_open), and the app answers with
// the bar's state (POST /ui/bar/state), which also goes to the paired app as {type:"bar", bar_session, state, run_id?}.
// What the user then sends from that bar runs through bar/runner.js, gated.
import { randomBytes } from "node:crypto";
import { ApiError } from "../pair/guard.js";
import { checkRegion, googleRealtime } from "./region.js";
import { agentSettings } from "../agent/settings.js";

const ACK_MS = 4000;
const SESSION_TTL_MS = 30 * 60_000;
const MIC = new Set(["listening", "off", "permission_needed"]);
const STATES = new Set(["shown", "hidden", "submitted"]);

export class BarSessions {
  // ui: UiChannel; events: PairEvents; runner: BarRunner; runs: RunManager
  constructor({ ui, events, runner, runs, now = () => Date.now(), ackMs = ACK_MS }) {
    Object.assign(this, { ui, events, runner, runs, now, ackMs });
    this.sessions = new Map();
    this.newest = null; // the bar session opened last by any pairing: the bar on screen
  }

  async open(rec, body) {
    const mode = body.mode ?? "text";
    if (mode !== "text" && mode !== "voice") throw new ApiError(400, "invalid_body", 'mode must be "text" or "voice"');
    const bad = checkRegion(body.region);
    if (bad) throw new ApiError(400, bad.error, bad.message);
    if (body.prefill !== undefined && (typeof body.prefill !== "string" || body.prefill.length > 2000)) throw new ApiError(400, "invalid_body", "prefill: a string of at most 2000 characters");
    if (body.locale !== undefined && (typeof body.locale !== "string" || body.locale.length > 20)) throw new ApiError(400, "invalid_body", "locale: a language tag");
    const busy = this.runs.active && !this.runs.active.result ? this.runs.active : null;
    if (busy) throw new ApiError(409, "run_in_progress", "A task is running", { run_id: busy.id });
    if (mode === "voice" && body.region === "CN" && this.liveGoogle()) throw new ApiError(451, "voice_region_blocked", "Voice here would go through Google, which is not used in mainland China; use text, or pick another model in OpenSkydive");
    if (!this.ui.connected) throw new ApiError(503, "app_unavailable", "The OpenSkydive app is not running");
    this.sweep();
    const id = `bar_${randomBytes(8).toString("hex")}`;
    const s = { id, owner: rec.id, client_name: rec.client_name, mode, region: body.region, locale: body.locale ?? null, created: this.now(), state: "opening", thread: null, ack: null };
    this.sessions.set(id, s);
    this.newest = id;
    const answer = new Promise((resolve) => { s.ack = resolve; });
    this.ui.cast({ type: "bar_open", bar_session: id, mode, prefill: body.prefill ?? "", focus: body.focus !== false, region: s.region, locale: s.locale, client_name: rec.client_name });
    const timer = new Promise((resolve) => setTimeout(() => resolve(null), this.ackMs).unref?.());
    const ack = await Promise.race([answer, timer]);
    if (!ack) { this.sessions.delete(id); throw new ApiError(504, "app_timeout", "The OpenSkydive app did not open its command bar"); }
    if (ack.error) { this.sessions.delete(id); throw new ApiError(ack.status ?? 423, ack.error, ack.message ?? "", ack.missing ? { missing: ack.missing } : {}); }
    return { bar_session: id, mode, mic: ack.mic };
  }

  liveGoogle() {
    try { return googleRealtime(this.runs.provider(undefined, agentSettings(this.runs.rt))); } catch { return false; }
  }

  /** From the app: {bar_session, state, mic?, run_id?} or {bar_session, error:"permission_needed", missing}. */
  state(body) {
    const s = this.sessions.get(body.bar_session);
    if (!s) throw new ApiError(404, "not_found", "No such bar session");
    if (body.error === "permission_needed") {
      const missing = Array.isArray(body.missing) ? body.missing.filter((m) => typeof m === "string").slice(0, 5) : [];
      s.ack?.({ error: "permission_needed", status: 423, message: "OpenSkydive is missing a permission", missing });
      s.ack = null;
      return { bar_session: s.id, state: "closed" };
    }
    if (!STATES.has(body.state)) throw new ApiError(400, "invalid_body", "state: shown, hidden or submitted");
    if (s.ack) {
      s.ack({ mic: MIC.has(body.mic) ? body.mic : "off" });
      s.ack = null;
    }
    s.state = body.state;
    const ev = { type: "bar", bar_session: s.id, state: body.state, ...(typeof body.run_id === "string" && { run_id: body.run_id }) };
    this.events.cast(s.owner, ev);
    if (body.state === "hidden") s.closedAt = this.now();
    return { bar_session: s.id, state: s.state };
  }

  /** From the app: the user sent text from a bar a paired app opened. */
  submit(body) {
    const s = this.live(body.bar_session);
    const run = this.runner.start(s, body.instruction, { context: body.context ?? null });
    this.state({ bar_session: s.id, state: "submitted", run_id: run.id });
    return { run_id: run.id, thread_id: null, bar_session: s.id };
  }

  /** A steer on a bar run continues gated, on the bar session its pairing opened last: a follow-up sent from a bar the
   *  app opened again belongs to that bar (the paired app files each bar session as its own conversation), not to the
   *  session of the run it continues. */
  steer(runId, text, context) {
    const info = this.runner.byRun.get(runId);
    if (!info) return null;
    const s = this.current(info.session);
    const run = this.runner.start(s, text, { context: context ?? null });
    this.events.cast(s.owner, { type: "bar", bar_session: s.id, state: "submitted", run_id: run.id });
    return run;
  }

  /** The bar opened last while it is live (the one on screen, even when the app paired again and opened it with a
   *  new token), else `session` itself (which must still be live). */
  current(session) {
    if (this.newest && this.newest !== session.id) {
      try { return this.live(this.newest); } catch { /* expired or revoked: fall back to the run's own session */ }
    }
    return this.live(session.id);
  }

  live(id) {
    const s = this.sessions.get(id);
    if (!s || this.now() - s.created > SESSION_TTL_MS) throw new ApiError(410, "bar_session_expired", "This command bar session ended; open it again");
    if (this.runner.store.byId(s.owner)?.revoked_at) throw new ApiError(401, "token_revoked", "The pairing that opened this bar was revoked");
    return s;
  }

  sweep() {
    const t = this.now();
    for (const [id, s] of this.sessions) if (t - s.created > SESSION_TTL_MS) this.sessions.delete(id);
  }
}
