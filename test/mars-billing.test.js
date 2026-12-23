import assert from "node:assert/strict";
import { inspect } from "node:util";
import test from "node:test";
import { MarsBrain, NO_PICTURE, textOnly } from "../src/mars/brain.js";
import { checkBaseUrl, marsTask, RELEASE_ORIGINS, DEV_ORIGINS } from "../src/mars/task.js";
import { outcomeState, resetOutcomes } from "../src/mars/outcome.js";
import { fakeAccount, fakeRuns, pair, sleep, startBridge } from "./pairing-helpers.js";

const CRED = "mars_cred_SECRET_0123456789abcdef";
const BASE = "https://marsdata.ai/api/openskydive/mars/v1";
const ON = { OPENSKYDIVE_MARS_BILLING: "1" };
const envelope = (o = {}) => ({ task_id: "task-0001-aaaa", segment: 1, base_url: BASE, credential: CRED, expires_at: new Date(Date.now() + 20 * 60_000).toISOString(), ...o });
const sse = (text) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });

function recorder(answers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
    const a = answers.length > 1 ? answers.shift() : answers[0];
    return typeof a === "function" ? a(url, init) : a;
  };
  return { calls, fetchImpl };
}

test("envelope: off by default; CN and a missing region refused; text mode only", () => {
  assert.throws(() => marsTask({ mars_task: envelope(), region: "intl" }, { env: {} }), /turned off/);
  assert.equal(marsTask({ region: "intl" }, { env: ON }), null, "standalone work has no envelope");
  assert.throws(() => marsTask({ mars_task: envelope(), region: "CN" }, { env: ON }), (e) => e.status === 451);
  assert.throws(() => marsTask({ mars_task: envelope() }, { env: ON }), (e) => e.status === 451, "no region: refused");
  assert.throws(() => marsTask({ mars_task: envelope(), region: "intl", mode: "voice" }, { env: ON }), /mode "text"/);
  assert.throws(() => marsTask({ mars_task: envelope({ expires_at: "2020-01-01T00:00:00Z" }), region: "intl" }, { env: ON }), /expires_at/);
  const t = marsTask({ mars_task: envelope(), region: "intl" }, { env: ON });
  assert.ok(!JSON.stringify(t).includes(CRED) && !inspect(t).includes(CRED) && !String(t).includes(CRED), "the credential never serialises");
  assert.equal(t.credential(), CRED);
});

test("base_url: allowed https origins with their exact port and path only", () => {
  const ok = (u, o = RELEASE_ORIGINS) => checkBaseUrl(u, o);
  assert.equal(ok("https://marsdata.ai/api/openskydive/mars/v1/"), BASE);
  assert.equal(ok("https://canary.marsdata.ai:443/api/openskydive/mars/v1"), "https://canary.marsdata.ai/api/openskydive/mars/v1");
  for (const bad of ["http://marsdata.ai/api/openskydive/mars/v1", "https://evil.test/api/openskydive/mars/v1", "https://u:p@marsdata.ai/api/openskydive/mars/v1",
    "https://marsdata.ai:8443/api/openskydive/mars/v1", "https://marsdata.ai/api/openskydive/v1", "https://marsdata.ai/api/openskydive/mars/v1?x=1",
    "https://beta.brezza.fun:8023/api/openskydive/mars/v1", "https://marsdata.ai.evil.test/api/openskydive/mars/v1"]) {
    assert.throws(() => ok(bad), undefined, bad);
  }
  assert.ok(ok("https://beta.brezza.fun:8023/api/openskydive/mars/v1", [...RELEASE_ORIGINS, ...DEV_ORIGINS]), "beta only with the development setting");
  assert.throws(() => ok("https://beta.brezza.fun/api/openskydive/mars/v1", [...RELEASE_ORIGINS, ...DEV_ORIGINS]), undefined, "beta on another port");
  assert.throws(() => marsTask({ mars_task: envelope({ base_url: "https://beta.brezza.fun:8023/api/openskydive/mars/v1" }), region: "intl" }, { env: ON }), (e) => e.code === "mars_origin_forbidden");
  assert.ok(marsTask({ mars_task: envelope({ base_url: "https://beta.brezza.fun:8023/api/openskydive/mars/v1" }), region: "intl" }, { env: { ...ON, OPENSKYDIVE_MARS_ALLOW_BETA: "1" } }));
});

const task = () => marsTask({ mars_task: envelope(), region: "intl" }, { env: ON });
const msgs = [{ role: "user", content: [{ type: "text", text: "hi" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }];

test("brain: bearer credential, one call id kept across retries, a new id for a new call, no images sent", async () => {
  const r = recorder([new Response("busy", { status: 503 }), sse("ok"), sse("ok")]);
  const b = new MarsBrain(task(), { fetchImpl: r.fetchImpl, sleep: async () => {} });
  await b.postTo(b.cfg, { model: "m", messages: msgs, stream: true });
  await b.postTo(b.cfg, { model: "m", messages: [{ role: "user", content: "again" }], stream: true });
  assert.equal(r.calls.length, 3);
  const ids = r.calls.map((c) => c.init.headers["x-mars-skydive-call-id"]);
  assert.equal(ids[0], ids[1], "the retry keeps its call id");
  assert.notEqual(ids[1], ids[2], "another call gets another id");
  assert.deepEqual(b.marsCalls, [ids[0], ids[2]]);
  assert.equal(r.calls[0].init.headers.authorization, `Bearer ${CRED}`);
  assert.equal(r.calls[0].url, `${BASE}/chat/completions`);
  assert.equal(r.calls[0].init.redirect, "manual");
  for (const c of r.calls) assert.ok(!JSON.stringify(c.body).includes("image_url") && !JSON.stringify(c.body).includes("base64"), "no picture in any request");
  assert.ok(JSON.stringify(r.calls[0].body).includes(NO_PICTURE));
  assert.equal(b.calls.length, 0, "no OpenSkydive receipt ids, so runBilling has nothing to ask");
  assert.ok(!inspect(b).includes(CRED) && !JSON.stringify(b).includes(CRED));
  assert.equal(textOnly({ messages: [{ role: "user", content: [{ type: "input_audio" }] }] }).removed, 1);
});

test("brain: 401, 402, 403 and 409 stop at once with one request and no other route; a redirect is refused", async () => {
  for (const [status, code] of [[401, "invalid_task_credential"], [402, "credits_exhausted"], [403, "forbidden"], [409, "segment_paused"], [409, "call_already_settled"]]) {
    const r = recorder([new Response(JSON.stringify({ error: code }), { status })]);
    const b = new MarsBrain(task(), { fetchImpl: r.fetchImpl, sleep: async () => {} });
    await assert.rejects(b.post(() => ({ model: "m", messages: [] })), (e) => e.status === status && e.code === code && e.switches === false);
    assert.equal(r.calls.length, 1, `${status} ${code}: no retry`);
    assert.ok(r.calls.every((c) => c.url.startsWith(BASE)), "nothing reaches another host");
  }
  const r = recorder([new Response("", { status: 302, headers: { location: "https://evil.test/steal" } })]);
  const b = new MarsBrain(task(), { fetchImpl: r.fetchImpl, sleep: async () => {} });
  await assert.rejects(b.post(() => ({ model: "m", messages: [] })), (e) => e.code === "mars_redirect_refused");
  assert.deepEqual(r.calls.map((c) => c.url), [`${BASE}/chat/completions`], "the credential never follows the redirect");
});

test("brain: no new call when the credential is about to expire", async () => {
  const t = marsTask({ mars_task: envelope({ expires_at: new Date(Date.now() + 60_000).toISOString() }), region: "intl" }, { env: ON });
  const r = recorder([sse("ok")]);
  const b = new MarsBrain(t, { fetchImpl: r.fetchImpl });
  await assert.rejects(b.postTo(b.cfg, { messages: [] }), (e) => e.code === "mars_task_expiring");
  assert.equal(r.calls.length, 0);
});

async function marsRun({ answer = () => sse("Done."), account = fakeAccount() } = {}) {
  process.env.OPENSKYDIVE_MARS_BILLING = "1";
  resetOutcomes();
  const runs = fakeRuns();
  const logs = [];
  runs.rt.log = (m) => logs.push(String(m));
  let ownBrainUsed = 0, ownVision = 0, ownIntent = 0;
  runs.brain = () => { ownBrainUsed++; return {}; };
  runs.rt.engine = { vision: { fallback: () => { ownVision++; return { name: "openskydive-cloud" }; } } };
  runs.intent = async () => { ownIntent++; return { instruction: true }; };
  runs.early = { heard: async () => ({ app: "x" }) };
  const r = recorder([answer]);
  const t = await startBridge({ runs, account, marsFetch: r.fetchImpl });
  const stopApp = (async () => { for (let i = 0; i < 100; i++) { for (const ev of t.appEvents.splice(0)) if (ev.type === "bar_open") await t.call("POST", "/ui/bar/state", { body: { bar_session: ev.bar_session, state: "shown" }, headers: t.uiHeaders }); await sleep(10); } })();
  const { token } = await pair(t);
  const bar = await t.call("POST", "/ui/command-bar", { token, body: { mode: "text", region: "intl", mars_task: envelope() } });
  assert.equal(bar.status, 200, JSON.stringify(bar.body));
  const guards = t.bridge.guards;
  const during = { vision: runs.rt.engine.vision.fallback(), intent: await runs.intent("x"), early: await runs.early.heard("t", "打开备忘录"), voice: guards.voiceBlocked("/voice/ws") };
  const sub = await t.call("POST", "/ui/bar/submit", { body: { bar_session: bar.body.bar_session, instruction: "say done" }, headers: t.uiHeaders });
  assert.equal(sub.status, 200, JSON.stringify(sub.body));
  const run = runs.runs.get(sub.body.run_id);
  await run.closed;
  return { t, r, run, logs, during, own: { ownBrainUsed, ownVision, ownIntent }, account, stopApp };
}

test("a Mars bar run: plans only on the Mars endpoint, own-account paths off, outcome once, the credential nowhere", async () => {
  const account = fakeAccount();
  const m = await marsRun({ account });
  try {
    assert.equal(m.run.result.ok, true, JSON.stringify(m.run.result));
    assert.equal(m.own.ownBrainUsed, 0, "the OpenSkydive planner is never built");
    assert.deepEqual([m.during.vision, m.during.intent.by, m.during.early, m.during.voice], [null, "mars", null, true], "hosted vision, intent, early and voice are off");
    assert.deepEqual([m.own.ownVision, m.own.ownIntent], [0, 0]);
    const outcome = m.r.calls.find((c) => c.url.endsWith("/outcome"));
    assert.equal(outcome.url, "https://marsdata.ai/api/openskydive/mars/tasks/task-0001-aaaa/outcome");
    assert.deepEqual([outcome.body.state, outcome.body.segment, outcome.body.call_ids.length], ["done", 1, m.run.brain.marsCalls.length]);
    assert.ok(!("credits" in outcome.body) && !("amount" in outcome.body), "no amounts");
    assert.equal(account.apiLog.calls.length, 0, "runBilling and every other OpenSkydive account call stay off");
    const everything = [m.logs.join("\n"), JSON.stringify(m.t.runs.events), JSON.stringify(m.run.result), JSON.stringify(m.t.bridge.bars.sessions.get(m.run.barSession)), inspect(m.run, { depth: 4 }), JSON.stringify(m.t.appEvents)].join("\n");
    assert.ok(!everything.includes(CRED), "the credential is in no log, event, run record or session view");
    assert.equal(m.t.guards?.active?.() ?? m.t.bridge.guards.active(), true, "the bar is still open, so the Mars paths stay off");
  } finally { await m.t.close(); delete process.env.OPENSKYDIVE_MARS_BILLING; }
});

test("a Mars bar run stopped by 402: ends with the Mars code, reports error, uses nothing of OpenSkydive", async () => {
  const account = fakeAccount();
  const m = await marsRun({ answer: () => new Response(JSON.stringify({ error: "credits_exhausted" }), { status: 402 }), account });
  try {
    assert.equal(m.run.result.ok, false);
    assert.equal(m.own.ownBrainUsed, 0);
    assert.equal(m.r.calls.filter((c) => c.url.endsWith("/chat/completions")).length, 1);
    assert.equal(m.r.calls.find((c) => c.url.endsWith("/outcome")).body.state, "error");
    assert.equal(account.apiLog.calls.length, 0);
  } finally { await m.t.close(); delete process.env.OPENSKYDIVE_MARS_BILLING; }
});

test("standalone work is untouched: no envelope, own planner, the wrapped paths call through", async () => {
  const runs = fakeRuns();
  let vision = 0, intent = 0, early = 0;
  runs.rt.engine = { vision: { fallback: () => { vision++; return "own"; } } };
  runs.intent = async () => { intent++; return { instruction: true, by: "model" }; };
  runs.early = { heard: async () => { early++; return { app: "Notes" }; } };
  const t = await startBridge({ runs });
  try {
    assert.equal(runs.rt.engine.vision.fallback(), "own");
    assert.equal((await runs.intent("x")).by, "model");
    assert.deepEqual(await runs.early.heard("t", "x"), { app: "Notes" });
    assert.equal(t.bridge.guards.voiceBlocked("/voice/ws"), false);
    assert.deepEqual([vision, intent, early], [1, 1, 1]);
    assert.equal(outcomeState({ ok: false, state: "done" }), "not_done");
    assert.equal(outcomeState({ ok: false, state: "stopped" }), "stopped");
  } finally { await t.close(); }
});
