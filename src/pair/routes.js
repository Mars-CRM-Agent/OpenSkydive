// The paired-app interfaces in front of the existing router (docs/clients/pairing.md). route() answers:
//   true            the request was handled here
//   { auth }        a paired token with scope "mcp" on /mcp: the existing handler serves it as an authorised call
//   false           not ours: the existing router handles it exactly as before (token-less local calls included)
// Only new paths and requests carrying a paired token (osd_pair_) are claimed.
import { join } from "node:path";
import { ApiError, checkSource, fail, pairSecret, readJson, send } from "./guard.js";
import { PairStore, requireScope } from "./store.js";
import { Pairing } from "./flow.js";
import { UiChannel, checkUiKey, uiKey } from "./ui.js";
import { PairEvents } from "./events.js";
import { BarRunner } from "../bar/runner.js";
import { BarSessions } from "../bar/session.js";
import { Handoff } from "../account/handoff.js";
import { assertCanRun } from "../agent/permgate.js";
import { MarsGuards } from "../mars/guards.js";
import { MarsBars } from "../mars/bar-flow.js";

const PAIRED_APPROVAL_S = 60;
const NEW = /^\/(pair(\/.*)?|ui\/.+|account\/handoff\/(start|complete))$/;

export function marsBridge({ rt, runs, port, stateDir, now, approvalMs, ackMs, store, marsFetch, env }) {
  const portOf = typeof port === "function" ? port : () => port;
  const pairs = store ?? new PairStore(stateDir, { now });
  const ui = new UiChannel();
  const events = new PairEvents(runs);
  const runner = new BarRunner({ runs, events, store: pairs, approvalMs, marsFetch, ...(now && { now }) });
  const mars = new MarsBars({ runs, ui, events, cfg: () => rt.cfg ?? runs.rt?.cfg, ...(env && { env }), ...(marsFetch && { fetchImpl: marsFetch }), ...(now && { now }), log: (m) => rt.log?.(m) ?? runs.rt?.log?.(m) });
  runner.mars = mars;
  const bars = new BarSessions({ ui, events, runner, runs, mars, now, ackMs });
  const pairing = new Pairing({ store: pairs, ui, now });
  const handoff = new Handoff(rt.account, { now });
  const key = uiKey(stateDir);
  const guards = new MarsGuards({ runs, bars, rt });
  // A steer on a bar run stays gated: it continues on the bar's session (runs.steer is the HUD's /agent/steer).
  const steer = runs.steer.bind(runs);
  runs.steer = (id, text, context) => bars.steer(id ?? runs.active?.id, text, context) ?? steer(id, text, context);

  async function route(req, res, url) {
    const path = url.pathname;
    const secret = pairSecret(req);
    if (guards.voiceBlocked(path, url.searchParams)) { fail(res, new ApiError(409, "mars_task_voice_off", "Voice is not available during a Mars task")); return true; }
    if (!NEW.test(path) && !(secret && secret !== "")) return false;
    try {
      checkSource(req, portOf());
      if (path.startsWith("/ui/") && !path.startsWith("/ui/command-bar")) return await uiRoute(req, res, url);
      if (path === "/pair/start" && req.method === "POST") return send(res, 200, pairing.start(await readJson(req))), true;
      if (path === "/pair/proof" && req.method === "GET") return send(res, 200, pairing.proof(url.searchParams.get("token_id"), url.searchParams.get("challenge"), portOf())), true;
      const m = /^\/pair\/(pr_[0-9a-f]+)$/.exec(path);
      if (m && req.method === "GET") {
        const wait = url.searchParams.has("wait") ? Number(url.searchParams.get("wait")) * 1000 : undefined;
        return send(res, 200, await pairing.poll(m[1], url.searchParams.get("nonce"), wait)), true;
      }
      if (path.startsWith("/pair")) throw new ApiError(404, "not_found", "Unknown pairing route");
      const rec = pairs.authenticate(secret);
      return await paired(req, res, url, rec);
    } catch (e) {
      fail(res, e);
      return true;
    }
  }

  async function paired(req, res, url, rec) {
    const path = url.pathname;
    if (path === "/mcp") { requireScope(rec, "mcp"); return { auth: { ok: true, kind: "pair", token: null, pair: rec } }; }
    if (path === "/events" && req.method === "GET") { requireScope(rec, "events"); events.open(req, res, url, rec.id); return true; }
    if (path === "/ui/command-bar/prepare" && req.method === "POST") { requireScope(rec, "ui.command_bar"); return send(res, 200, mars.prepare(rec, await readJson(req))), true; }
    // Mars's account signed out (or the user left Mars's integration): end that pairing's Mars-owned bars.
    if (path === "/ui/command-bar/end" && req.method === "POST") { requireScope(rec, "ui.command_bar"); const b = await readJson(req); return send(res, 200, await bars.endFor(rec.id, "mars_signed_out", typeof b.bar_session === "string" ? b.bar_session : null)), true; }
    if (path === "/ui/command-bar" && req.method === "POST") { requireScope(rec, "ui.command_bar"); return send(res, 200, await bars.open(rec, await readJson(req))), true; }
    if (path === "/account/handoff/start" && req.method === "POST") { requireScope(rec, "account.handoff"); await readJson(req); return send(res, 200, handoff.start(rec.id)), true; }
    if (path === "/account/handoff/complete" && req.method === "POST") { requireScope(rec, "account.handoff"); return send(res, 200, await handoff.complete(rec.id, await readJson(req))), true; }
    if (path.startsWith("/agent/task") || path === "/agent/stop") return agentTask(req, res, url, rec);
    throw new ApiError(403, "token_scope_denied", "A paired token cannot use this route");
  }

  async function agentTask(req, res, url, rec) {
    requireScope(rec, "agent.task");
    const path = url.pathname;
    if (path === "/agent/task" && req.method === "GET") {
      const id = url.searchParams.get("run_id");
      if (!events.owns(rec.id, id)) throw new ApiError(404, "not_found", "No such task");
      const task = runs.tasks.read(id) ?? { run_id: id, state: runs.runs.get(id)?.result?.state ?? "running", pending: runner.pending(id) };
      return send(res, 200, task), true;
    }
    if (req.method !== "POST") throw new ApiError(405, "method_not_allowed", "Use POST");
    const body = await readJson(req);
    if (path === "/agent/task") {
      try { await assertCanRun(runs); } catch (e) { throw new ApiError(423, "permission_needed", e.message, { missing: e.extra?.missing ?? [] }); }
      let run;
      // A paired app's task always holds each input step for its approval, and an unanswered step is denied after
      // 60 s, as on its command bar: approve "none" and longer waits are not offered to a pairing.
      const held = { ...body, approve: "acts", approval_seconds: Math.min(Number.isInteger(body.approval_seconds) ? body.approval_seconds : PAIRED_APPROVAL_S, PAIRED_APPROVAL_S) };
      try { run = runs.tasks.start(held, rec.client_name); } catch (e) { throw new ApiError(e.status ?? 400, e.status === 409 ? "run_in_progress" : "invalid_body", e.message, e.extra); }
      events.own(rec.id, run.id);
      return send(res, 200, { run_id: run.id }), true;
    }
    if (path === "/agent/task/approve") {
      if (runner.isBarRun(body.run_id)) return send(res, 200, runner.approve(rec, body)), true;
      if (!events.owns(rec.id, body.run_id)) throw new ApiError(403, "approver_mismatch", "This run was not started by this pairing");
      const done = runs.tasks.approve(body);
      if (!done) throw new ApiError(404, "not_found", "No such approval");
      return send(res, 200, done), true;
    }
    if (path === "/agent/stop") {
      if (!events.owns(rec.id, body.run_id)) throw new ApiError(403, "token_scope_denied", "A paired app may stop only the runs it started");
      const run = runs.stop(body.run_id);
      return send(res, run ? 200 : 404, run ? { run_id: run.id, stopped: true } : { error: "not_found", message: "No such run" }), true;
    }
    throw new ApiError(404, "not_found", "Unknown route");
  }

  async function uiRoute(req, res, url) {
    checkUiKey(req, key);
    const path = url.pathname;
    if (path === "/ui/stream" && req.method === "GET") { ui.open(req, res); return true; }
    if (path === "/ui/pair/pending" && req.method === "GET") return send(res, 200, { pending: pairing.pendingView() }), true;
    if (path === "/ui/paired" && req.method === "GET") return send(res, 200, { clients: pairs.list() }), true;
    if (req.method !== "POST") throw new ApiError(405, "method_not_allowed", "Use POST");
    const body = await readJson(req);
    if (path === "/ui/pair/decide") {
      if (typeof body.allow !== "boolean") throw new ApiError(400, "invalid_body", "allow must be true or false");
      return send(res, 200, pairing.decide(String(body.pair_id ?? ""), body.allow)), true;
    }
    if (path === "/ui/paired/revoke") {
      const done = pairs.revoke(String(body.id ?? ""));
      if (!done) throw new ApiError(404, "not_found", "No such pairing");
      await bars.endFor(done.id, "unpaired");
      events.drop(done.id);
      return send(res, 200, { revoked: done }), true;
    }
    if (path === "/ui/bar/state") return send(res, 200, bars.state(body)), true;
    if (path === "/ui/bar/submit") return send(res, 200, bars.submit(body)), true;
    throw new ApiError(404, "not_found", "Unknown route");
  }

  return { route, guards, mars, pairs, pairing, ui, events, runner, bars, handoff, key, uiKeyFile: join(stateDir, "ui-key.json") };
}
