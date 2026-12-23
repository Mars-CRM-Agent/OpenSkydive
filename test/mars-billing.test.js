import assert from "node:assert/strict";
import { inspect } from "node:util";
import test from "node:test";
import { MarsBrain, NO_PICTURE, textOnly } from "../src/mars/brain.js";
import { checkBaseUrl, MarsTask, RELEASE_ORIGINS, DEV_ORIGINS } from "../src/mars/task.js";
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
});

const task = (expiresIn = 20 * 60_000) => new MarsTask({ taskId: "task-0001-aaaa", segment: 1, baseUrl: BASE, credential: CRED, expiresAt: Date.now() + expiresIn });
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
  const t = task(60_000);
  const r = recorder([sse("ok")]);
  const b = new MarsBrain(t, { fetchImpl: r.fetchImpl });
  await assert.rejects(b.postTo(b.cfg, { messages: [] }), (e) => e.code === "mars_task_expiring");
  assert.equal(r.calls.length, 0);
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
