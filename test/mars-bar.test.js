// Mars-owned bars, phase one (docs/clients/mars-billing.md), against a stand-in for the Mars server.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inspect } from "node:util";
import test from "node:test";
import { MAX_BAR_MS, usageView } from "../src/mars/bar-session.js";
import { resetOutcomes } from "../src/mars/outcome.js";
import { fakeAccount, fakeRuns, pair, sleep, startBridge } from "./pairing-helpers.js";

const ORIGIN = "https://marsdata.ai";
const BAR = "mars_bar_SECRET_aaaaaaaaaaaaaaaa";
const TASK = "mars_task_SECRET_bbbbbbbbbbbbbbbb";
const ENV = { OPENSKYDIVE_MARS_BILLING: "1" };
const b64url = (b) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sse = (text) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The Mars server: issues codes for challenges, redeems them once, grants tasks, answers the model. */
function fakeMars({ barHours = 2, model = () => sse("Done."), usage } = {}) {
  const calls = [];
  const codes = new Map();
  let segment = 1, refreshes = 0;
  const state = { calls, codes, revokeTasks: false, failDelete: false, taskLife: 20 * 60_000 };
  state.issue = (challenge) => { const code = `code-${codes.size + 1}`; codes.set(code, challenge); return code; };
  state.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method ?? "GET", path: u.pathname, auth: init.headers?.authorization ?? null, body, redirect: init.redirect });
    const p = u.pathname.replace("/api/openskydive/mars", "");
    if (p === "/bar-sessions/exchange") {
      const ch = codes.get(body.code);
      codes.delete(body.code);
      if (!ch || b64url(createHash("sha256").update(body.code_verifier).digest()) !== ch) return json(401, { error: "invalid_launch_code" });
      return json(200, { bar_session_id: "mbs_server_1", billing_owner: "mars", credential: BAR, expires_at: new Date(Date.now() + barHours * 3600_000).toISOString() });
    }
    if (p === "/bar-sessions/current" && init.method === "DELETE") return state.failDelete ? Promise.reject(new Error("offline")) : new Response(null, { status: 204 });
    if (p === "/bar-sessions/tasks") return state.revokeTasks ? json(401, { error: "invalid_bar_credential" }) : json(200, { task_id: "t1", segment, credential: TASK, expires_at: new Date(Date.now() + state.taskLife).toISOString() });
    if (p === "/tasks/t1/segments") { segment++; return json(200, { task_id: "t1", segment, credential: `${TASK}-s${segment}`, expires_at: new Date(Date.now() + 20 * 60_000).toISOString() }); }
    if (p === "/tasks/t1/credential") { refreshes++; state.refreshes = refreshes; return json(200, { task_id: "t1", segment, credential: `${TASK}-r${refreshes}`, expires_at: new Date(Date.now() + 20 * 60_000).toISOString() }); }
    if (p === "/tasks/t1/usage") return json(200, usage ?? { account_balance_millicredits: 1234500, daily_balance_millicredits: 50000, balance_state: "available", segment_reserved_millicredits: 2000, segment_remaining_millicredits: 95000, charged_millicredits: 3000 });
    if (p === "/v1/chat/completions") return model(init);
    if (p === "/tasks/t1/outcome") return json(200, { ok: true });
    return json(404, { error: "not_found" });
  };
  return state;
}

async function setup(opts = {}) {
  resetOutcomes();
  const mars = fakeMars(opts);
  const runs = fakeRuns();
  const logs = [];
  runs.rt.log = (m) => logs.push(String(m));
  let ownBrain = 0;
  runs.brain = () => { ownBrain++; return {}; };
  const account = fakeAccount();
  const t = await startBridge({ runs, account, marsFetch: mars.fetch, env: ENV, ...opts.bridge });
  let stopped = false;
  (async () => { while (!stopped) { for (const ev of t.appEvents.splice(0)) { t.seen = [...(t.seen ?? []), ev]; if (ev.type === "bar_open") await t.call("POST", "/ui/bar/state", { body: { bar_session: ev.bar_session, state: "shown", mic: ev.mode === "voice" ? "listening" : "off" }, headers: t.uiHeaders }); } await sleep(10); } })();
  const { token, id } = await pair(t);
  const close = async () => { stopped = true; await t.close(); };
  return { t, mars, runs, logs, account, token, pairId: id, close, own: () => ownBrain };
}

async function openMarsBar(m, { region = "intl", mode = "text", origin = ORIGIN } = {}) {
  const prep = await m.t.call("POST", "/ui/command-bar/prepare", { token: m.token, body: { region, mode, origin } });
  if (prep.status !== 200) return { prep };
  const code = m.mars.issue(prep.body.code_challenge);
  const open = await m.t.call("POST", "/ui/command-bar", { token: m.token, body: { bar_session: prep.body.bar_session, code, mode, region, prefill: "" } });
  return { prep, code, open };
}

const submit = (m, bar, text = "say done") => m.t.call("POST", "/ui/bar/submit", { body: { bar_session: bar, instruction: text }, headers: m.t.uiHeaders });
const runOf = async (m, r) => { if (!r.body?.run_id) throw new Error("submit: " + JSON.stringify(r)); const run = m.runs.runs.get(r.body.run_id); await run.closed; return run; };

test("prepare: off by default, region required, intl only, accepted origins only, S256 with the verifier kept inside", async () => {
  const off = await startBridge({ env: {} });
  try {
    const { token } = await pair(off);
    assert.equal((await off.call("POST", "/ui/command-bar/prepare", { token, body: { region: "intl", origin: ORIGIN } })).body.error, "mars_billing_disabled");
  } finally { await off.close(); }
  const m = await setup();
  try {
    const p = (body) => m.t.call("POST", "/ui/command-bar/prepare", { token: m.token, body });
    assert.equal((await p({ origin: ORIGIN })).body.error, "region_required");
    assert.equal((await p({ region: "CN", origin: ORIGIN })).status, 451);
    assert.equal((await p({ region: "intl", origin: "https://beta.brezza.fun:8023" })).body.error, "mars_origin_forbidden", "beta needs the development setting");
    assert.equal((await p({ region: "intl", origin: "http://marsdata.ai" })).status, 400);
    const ok = await p({ region: "intl", origin: ORIGIN, mode: "voice" });
    assert.deepEqual([ok.status, ok.body.code_challenge_method], [200, "S256"]);
    assert.match(ok.body.code_challenge, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(!("code_verifier" in ok.body) && !JSON.stringify(ok.body).includes("verifier"));
    assert.equal((await m.t.call("POST", "/ui/command-bar/prepare", { body: { region: "intl", origin: ORIGIN } })).body.error, "token_missing");
  } finally { await m.close(); }
});

test("open: the service redeems the code with its verifier, opens the bar, and shows Mars pays", async () => {
  const m = await setup();
  try {
    const { open } = await openMarsBar(m, { mode: "voice" });
    assert.equal(open.status, 200, JSON.stringify(open.body));
    assert.deepEqual([open.body.mic, open.body.billing_owner], ["listening", "mars"]);
    const ex = m.mars.calls.find((c) => c.path.endsWith("/bar-sessions/exchange"));
    assert.ok(ex.body.code_verifier && ex.auth === null && ex.redirect === "manual");
    await sleep(50);
    const billing = m.t.seen.find((e) => e.type === "bar_billing");
    assert.equal(billing.billing_owner, "mars", "the bar shows who pays from the moment it opens");
    assert.equal(m.t.bridge.bars.sessions.get(open.body.bar_session).marsBar.marsSessionId, "mbs_server_1", "Mars's own session number kept apart");
  } finally { await m.close(); }
});

test("a refused or replayed code opens nothing: no bar, no microphone, no standalone fallback", async () => {
  const m = await setup();
  try {
    const prep = await m.t.call("POST", "/ui/command-bar/prepare", { token: m.token, body: { region: "intl", mode: "voice", origin: ORIGIN } });
    const bad = await m.t.call("POST", "/ui/command-bar", { token: m.token, body: { bar_session: prep.body.bar_session, code: "wrong", mode: "voice", region: "intl" } });
    assert.deepEqual([bad.status, bad.body.error], [401, "invalid_launch_code"], "Mars gets the launch-code error");
    await sleep(30);
    assert.equal((m.t.seen ?? []).filter((e) => e.type === "bar_open").length, 0, "the bar never opened");
    const again = await m.t.call("POST", "/ui/command-bar", { token: m.token, body: { bar_session: prep.body.bar_session, code: m.mars.issue(prep.body.code_challenge), mode: "voice", region: "intl" } });
    assert.equal(again.status, 404, "a prepared bar session is used once");
    const other = await pair(m.t);
    const p2 = await m.t.call("POST", "/ui/command-bar/prepare", { token: m.token, body: { region: "intl", origin: ORIGIN } });
    const stolen = await m.t.call("POST", "/ui/command-bar", { token: other.token, body: { bar_session: p2.body.bar_session, code: m.mars.issue(p2.body.code_challenge), region: "intl" } });
    assert.equal(stolen.status, 404, "bound to the pairing that prepared it");
  } finally { await m.close(); }
});

test("the bar credential never outlives 12 hours, whatever Mars answers", async () => {
  const m = await setup({ barHours: 48 });
  try {
    const { open } = await openMarsBar(m);
    const bar = m.t.bridge.bars.sessions.get(open.body.bar_session).marsBar;
    assert.ok(bar.expiresAt <= Date.now() + MAX_BAR_MS + 1000);
  } finally { await m.close(); }
});

test("a run plans on Mars with a task credential the bar credential obtained; nothing of OpenSkydive is used", async () => {
  const m = await setup();
  try {
    const { open } = await openMarsBar(m);
    const run = await runOf(m, await submit(m, open.body.bar_session));
    assert.equal(run.result.ok, true, JSON.stringify(run.result));
    const grant = m.mars.calls.find((c) => c.path.endsWith("/bar-sessions/tasks"));
    assert.equal(grant.auth, `Bearer ${BAR}`);
    const model = m.mars.calls.find((c) => c.path.endsWith("/chat/completions"));
    assert.equal(model.auth, `Bearer ${TASK}`, "the model sees only the task credential");
    assert.ok(m.mars.calls.some((c) => c.path.endsWith("/tasks/t1/outcome")));
    assert.equal(m.own(), 0);
    assert.equal(m.account.apiLog.calls.length, 0, "no OpenSkydive account call, runBilling included");
    await sleep(30);
    const billing = m.t.seen.filter((e) => e.type === "bar_billing").at(-1);
    assert.deepEqual([billing.available_credits, billing.segment_remaining_credits, billing.charged_credits], [1234.5, 95, 3]);
    const all = [m.logs.join("\n"), JSON.stringify(m.runs.events), JSON.stringify(m.t.seen), JSON.stringify(run.result), inspect(m.t.bridge.bars.sessions, { depth: 5 })].join("\n");
    assert.ok(!all.includes(BAR) && !all.includes(TASK), "neither credential appears in logs, events, run records or session views");
  } finally { await m.close(); }
});

test("usage: a daily-only balance is shown but never counted as available", () => {
  const v = usageView({ account_balance_millicredits: 0, daily_balance_millicredits: 80000, balance_state: "daily_only", segment_remaining_millicredits: 100000 });
  assert.deepEqual([v.balance_state, v.available_credits, v.daily_credits], ["daily_only", 0, 80]);
  assert.equal(usageView({ balance_state: "empty", account_balance_millicredits: 0 }).available_credits, 0);
});

test("the Mars app quitting ends nothing: the open bar stays Mars-owned for new tasks", async () => {
  const m = await setup();
  try {
    const { open } = await openMarsBar(m);
    const ctl = new AbortController();
    await fetch(`${m.t.base}/events`, { headers: { authorization: `Bearer ${m.token}` }, signal: ctl.signal }).catch(() => {});
    ctl.abort(); // Mars quit
    await sleep(50);
    const run = await runOf(m, await submit(m, open.body.bar_session));
    assert.equal(run.result.ok, true);
    assert.equal(m.mars.calls.filter((c) => c.path.endsWith("/bar-sessions/tasks")).length, 1, "still charged to Mars");
  } finally { await m.close(); }
});

test("closing the bar stops its task, ends the session at Mars and forgets the credentials", async () => {
  let release;
  const m = await setup({ model: () => new Promise((r) => { release = () => r(sse("late")); }) });
  try {
    const { open } = await openMarsBar(m);
    const sub = await submit(m, open.body.bar_session);
    await sleep(50);
    await m.t.call("POST", "/ui/bar/state", { body: { bar_session: open.body.bar_session, state: "hidden" }, headers: m.t.uiHeaders });
    await sleep(50);
    release?.();
    const run = await runOf(m, sub);
    assert.equal(run.result.state, "stopped");
    const del = m.mars.calls.find((c) => c.method === "DELETE" && c.path.endsWith("/bar-sessions/current"));
    assert.equal(del.auth, `Bearer ${BAR}`);
    const s = m.t.bridge.bars.sessions.get(open.body.bar_session);
    assert.equal(s.marsBar.live, false);
    assert.equal((await submit(m, open.body.bar_session)).status, 410, "no new task in an ended session");
  } finally { await m.close(); }
});

test("Mars's account signs out: /ui/command-bar/end stops, ends at Mars and closes the bar", async () => {
  const m = await setup();
  try {
    const { open } = await openMarsBar(m);
    const r = await m.t.call("POST", "/ui/command-bar/end", { token: m.token, body: {} });
    assert.deepEqual(r.body.ended, [open.body.bar_session]);
    await sleep(30);
    assert.ok(m.t.seen.some((e) => e.type === "bar_close" && e.bar_session === open.body.bar_session), "the app is told to close the bar");
    assert.ok(m.mars.calls.some((c) => c.method === "DELETE" && c.path.endsWith("/current")));
  } finally { await m.close(); }
});

test("unpairing ends the pairing's Mars bars; an unreachable Mars still loses the credentials", async () => {
  const m = await setup();
  try {
    const { open } = await openMarsBar(m);
    m.mars.failDelete = true;
    await m.t.call("POST", "/ui/paired/revoke", { body: { id: m.pairId }, headers: m.t.uiHeaders });
    await sleep(30);
    const s = m.t.bridge.bars.sessions.get(open.body.bar_session);
    assert.equal(s?.marsBar.live ?? false, false, "credentials cleared even though DELETE failed");
    assert.ok(m.t.seen.some((e) => e.type === "bar_close"));
  } finally { await m.close(); }
});

test("a 401 from Mars is a revocation: the run stops, the session ends, nothing falls back to OpenSkydive", async () => {
  const m = await setup();
  try {
    const { open } = await openMarsBar(m);
    m.mars.revokeTasks = true;
    const run = await runOf(m, await submit(m, open.body.bar_session));
    assert.equal(run.result.ok, false);
    assert.equal(m.own(), 0);
    assert.equal(m.account.apiLog.calls.length, 0);
    await sleep(30);
    assert.equal(m.t.bridge.bars.sessions.get(open.body.bar_session).marsBar.live, false);
    assert.equal((await submit(m, open.body.bar_session)).status, 410);
  } finally { await m.close(); }
});

test("a task credential about to expire is renewed with the bar credential instead of stopping", async () => {
  const m = await setup();
  try {
    m.mars.taskLife = 30_000; // shorter than one model call's timeout
    const { open } = await openMarsBar(m);
    const run = await runOf(m, await submit(m, open.body.bar_session));
    assert.equal(run.result.ok, true, JSON.stringify(run.result));
    assert.equal(m.mars.refreshes, 1);
    const model = m.mars.calls.find((c) => c.path.endsWith("/chat/completions"));
    assert.equal(model.auth, `Bearer ${TASK}-r1`);
  } finally { await m.close(); }
});

test("a 100-credit pause: the next send continues the same task on a new segment", async () => {
  let first = true;
  const m = await setup({ model: () => (first ? ((first = false), json(409, { error: "segment_paused" })) : sse("Done.")) });
  try {
    const { open } = await openMarsBar(m);
    const r1 = await runOf(m, await submit(m, open.body.bar_session));
    assert.equal(r1.result.ok, false);
    const r2 = await runOf(m, await submit(m, open.body.bar_session, "continue"));
    assert.equal(r2.result.ok, true);
    assert.ok(m.mars.calls.some((c) => c.path.endsWith("/tasks/t1/segments")), "continue opens the next segment");
    assert.equal(m.mars.calls.filter((c) => c.path.endsWith("/bar-sessions/tasks")).length, 1, "not a new task");
  } finally { await m.close(); }
});

test("pictures: inline PNG/JPEG within Mars's limits are sent; external URLs, oversized, audio and a ninth picture are not", async () => {
  const { forMars, imageSize } = await import("../src/mars/media.js");
  const png = (w, h, extra = 0) => { const b = Buffer.alloc(33 + extra); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write("IHDR", 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return `data:image/png;base64,${b.toString("base64")}`; };
  assert.deepEqual(imageSize(Buffer.from(png(800, 600).split(",")[1], "base64")), { w: 800, h: 600 });
  const img = (url) => ({ type: "image_url", image_url: { url } });
  const msgs = [{ role: "user", content: [{ type: "text", text: "look" }, ...Array.from({ length: 9 }, () => img(png(1280, 800))), img(png(4000, 3000)), img("https://evil.test/a.png"), { type: "input_audio" }, img(png(100, 100, 1_100_000))] }];
  const { body, removed } = forMars({ messages: msgs });
  const sent = body.messages[0].content.filter((p) => p.type === "image_url");
  assert.equal(sent.length, 8, "at most eight pictures");
  assert.ok(sent.every((p) => p.image_url.url.startsWith("data:image/png")), "inline only");
  assert.equal(removed, 5, "the ninth, the 4000 px one, the external URL, the audio and the >1 MiB one");
  assert.ok(JSON.stringify(body).includes("not sent in a Mars task"));
});
