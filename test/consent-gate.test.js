// The question's life and the app's routes (src/consent/gate.js, routes.js, key.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConsentGate, withConsentScope } from "../src/consent/gate.js";
import { SpeechLog } from "../src/voice/speech-log.js";
import { consentRoute } from "../src/consent/routes.js";
import { consentKey, KEY_HEADER, keyFile } from "../src/consent/key.js";

const INFO = { text: "要付款 99 元给蓝山咖啡，同意吗？", lang: "zh-Hans", action: "pay", amount: { value: 99, currency: "¥" }, payee: "蓝山咖啡", app: "Shop", mark: "m1", why: "pay" };
const tick = () => new Promise((r) => setTimeout(r, 1));

function gateWithApp(opts) {
  const gate = new ConsentGate({ appWaitMs: 5, speech: new SpeechLog(), ...opts }), events = [];
  return { gate, events, off: gate.connect((e) => events.push(e)) };
}

test("no answer in time means no, and an answer is spent once", async () => {
  const { gate, events } = gateWithApp({ timeoutMs: 20 });
  assert.deepEqual(await gate.ask(INFO), { allowed: false, reason: "timeout" });
  const id = events[0].consent_id;
  assert.equal(gate.settle(id, true, "late"), false);
  const second = gate.ask({ ...INFO, mark: "m2" });
  await tick();
  assert.equal(gate.settle(id, true, "replayed"), false, "an old id answers nothing");
  assert.equal(gate.settle(events.at(-1).consent_id, true, "agreed by click"), true);
  assert.equal(gate.settle(events.at(-1).consent_id, true, "again"), false);
  assert.equal((await second).allowed, true);
});

test("closing the app's last stream means no; a reconnecting app sees the open question", async () => {
  const { gate, off, events } = gateWithApp();
  const p = gate.ask(INFO);
  await tick();
  const late = [], off2 = gate.connect((e) => late.push(e));
  assert.equal(late[0].consent_id, events[0].consent_id);
  off(); assert.equal(gate.pending, true);
  off2();
  assert.deepEqual(await p, { allowed: false, reason: "closed" });
});

test("questions wait for each other; a refused client that retries at once is not asked again", async () => {
  const { gate, events } = gateWithApp();
  const as = (client, info) => withConsentScope({ client }, () => gate.ask(info));
  const a = as("claude-code", INFO), b = as("codex", { ...INFO, mark: "m2" });
  await tick();
  assert.equal(events.length, 1);
  gate.settle(events[0].consent_id, false, "declined");
  assert.equal((await a).reason, "declined");
  await tick();
  assert.equal(events.filter((e) => e.type === "consent").length, 2);
  gate.settle(events.at(-1).consent_id, true, "agreed by click");
  assert.equal((await b).allowed, true);
  assert.equal((await as("claude-code", INFO)).reason, "declined");
  assert.equal(events.filter((e) => e.type === "consent").length, 2);
});

test("spoken words answer only after the question has ended", async () => {
  let now = 1000;
  const { gate, events } = gateWithApp({ now: () => now, change: async () => ({ change: false }) }) // other words judged no change (consent-change.test.js);
  const p = gate.ask(INFO);
  await tick();
  const id = events[0].consent_id;
  assert.equal(gate.heard(id, "同意", 100).answer, null, "the question has not been played");
  gate.asked(id);
  now = 2000;
  assert.equal(gate.heard(id, "同意", 900).answer, null, "speech that began during the question");
  assert.equal(gate.heard(id, "同意").answer, null, "no start time: 1.2 s must have passed");
  now = 5000;
  for (const s of ["同意吗", "嗯", "同意 不同意", "要付款 99 元给蓝山咖啡"]) assert.deepEqual(gate.heard(id, s, 500), { answer: null, open: true }, s);
  await tick(); now = 8000; // the judge has spoken; a yes begun after it counts
  assert.deepEqual(gate.heard("other", "同意", 500), { answer: null, open: false });
  assert.deepEqual(gate.heard(id, "同意。", 500), { answer: null, open: true }, "no record of the sound");
  assert.deepEqual(gate.heard(id, "同意。", 500, { sounds: [[500, 100]] }), { answer: null, open: true, step: "amount" }, "a yes opens the amount step");
  now = 10_000; // the amount, said after the step opened
  assert.deepEqual(gate.heard(id, "九十九", 500, { sounds: [[500, 100]] }), { answer: true, open: false });
  assert.deepEqual(await p, { allowed: true, reason: "agreed by voice and amount" });
});

test("the key file is private and stable", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-consent-")), k = consentKey(dir);
  assert.match(k, /^[0-9a-f]{64}$/); assert.equal(consentKey(dir), k);
  assert.equal(JSON.parse(readFileSync(keyFile(dir), "utf8")).key, k);
  if (process.platform !== "win32") assert.equal(statSync(keyFile(dir)).mode & 0o777, 0o600);
});

test("only the app's key opens the routes", async (t) => {
  const { gate } = { gate: new ConsentGate({ appWaitMs: 500 }) }, key = "a".repeat(64), spoke = [];
  const server = createServer((q, r) => consentRoute(q, r, new URL(q.url, "http://x"), { gate, key, synth: async (s) => { spoke.push(s); return { audio: "AAAA", rate: 24000 }; } }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, headers = { [KEY_HEADER]: key }) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const p = gate.ask(INFO); // before the app is there: it waits for it
  const stream = await fetch(`${base}/ui/consent/stream`, { headers: { [KEY_HEADER]: key } });
  const reader = stream.body.getReader();
  let text = "";
  while (!text.includes('"consent_id"')) text += new TextDecoder().decode((await reader.read()).value);
  const ev = JSON.parse(/data: (.*)/.exec(text)[1]), id = ev.consent_id;
  assert.equal(ev.text, INFO.text); assert.ok(ev.expires_in > 55);
  assert.equal((await post("/ui/consent", { consent_id: id, allow: true }, {})).status, 401);
  assert.equal((await post("/ui/consent", { consent_id: id, allow: true }, { [KEY_HEADER]: "b".repeat(64) })).status, 401);
  assert.equal((await post("/ui/consent", { consent_id: id, allow: true }, { [KEY_HEADER]: key, origin: "https://shop.example" })).status, 403);
  assert.equal((await post("/ui/consent", { consent_id: id, allow: "yes" })).status, 400);
  assert.equal(gate.pending, true);
  assert.deepEqual(await (await post("/ui/consent/speak", { consent_id: id })).json(), { audio: "AAAA", rate: 24000 });
  assert.deepEqual(spoke, [INFO.text]);
  assert.equal((await post("/ui/consent/asked", { consent_id: id })).status, 200);
  assert.deepEqual(await (await post("/ui/consent/heard", { consent_id: id, text: "嗯", started_ms_ago: 0 })).json(), { answer: null, open: true });
  assert.equal((await post("/ui/consent", { consent_id: id, allow: true })).status, 200);
  assert.equal((await p).allowed, true);
  assert.equal((await post("/ui/consent", { consent_id: id, allow: true })).status, 409);
  await reader.cancel();
});
