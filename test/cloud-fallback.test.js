// Issue #43: a failing own-key, relay or live planner hands the task to the hosted model, with the reason as a code;
// signed out it ends with code model_failed and the gap; the command bar's model and live video switches apply at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { RunManager } from "../src/agent/runs.js";
import { ChatBrain } from "../src/agent/chat.js";
import { CloudFallback, failureKind, quotaGone } from "../src/agent/fallback.js";
import { CLOUD_PROVIDER, LIVE_PROVIDER } from "../src/account/index.js";
import { Engine } from "../src/engine.js";

const CALC = "com.apple.calculator";
const OWN = { name: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-3-flash", convention: "norm1000" };
const CLOUD = { name: CLOUD_PROVIDER, baseUrl: "http://127.0.0.1:9/v1", model: "Mars-2.0 Flare", convention: "norm1000" };
const LIVE = { name: "gemini-live", baseUrl: "", realtime: "gemini-live", model: "gemini-3.1-flash-live-preview" };
const MARS_LIVE = { name: LIVE_PROVIDER, baseUrl: "ws://127.0.0.1:9/live", realtime: "mars-live", model: "Mars-Live 1.0" };

const failing = (err) => ({ async turn() { throw err; }, close() { this.closed = true; } });

function manager({ planner, cloud, providers = [OWN, CLOUD], account = { token: "t" }, agent = {} }) {
  const dir = mkdtempSync(join(tmpdir(), "osd-fb-"));
  const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ provider: OWN.name, providers: providers.filter((p) => p.name !== CLOUD_PROVIDER && p.name !== LIVE_PROVIDER), agent }));
  const rt = {
    cfg: { file, provider: { ...OWN }, providers: providers.map((p) => ({ ...p })), agent, logDir: dir }, account: { ...account, hostedProvider: () => null },
    run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {},
  };
  const runs = new RunManager(rt, {
    planner: () => planner,
    fallback: (p) => new CloudFallback({ provider: p, providers: rt.cfg.providers, account: rt.account, build: () => cloud }),
  });
  return { runs, file };
}

function collect(runs) {
  const events = [];
  runs.subscribe((e) => events.push(e));
  return events;
}

test("failure kinds: quota, key, busy, network, other", () => {
  assert.equal(failureKind(Object.assign(new Error("gemini: HTTP 429 RESOURCE_EXHAUSTED You exceeded your current quota"), { status: 429 })), "quota");
  assert.equal(failureKind(new Error("relay: HTTP 402 Insufficient balance")), "quota");
  assert.equal(failureKind(new Error("deepseek: HTTP 400 余额不足")), "quota");
  assert.equal(failureKind(Object.assign(new Error("gemini: HTTP 400 API key not valid. Please pass a valid API key."), { status: 400 })), "key");
  assert.equal(failureKind(new Error("openai: HTTP 401 Incorrect API key provided")), "key");
  assert.equal(failureKind(new Error("doubao-live: no API key; paste a Doubao speech API key in Settings")), "key");
  assert.equal(failureKind(Object.assign(new Error("relay: HTTP 429 slow down"), { status: 429 })), "busy");
  assert.equal(failureKind(new Error("relay (https://x) unreachable: fetch failed (ENOTFOUND)")), "network");
  assert.equal(failureKind(new Error("gemini-live: session closed (1011 internal error)")), "error");
  assert.equal(failureKind(new Error('doubao-live: websocket failed (HTTP 401 {"error":{"code":"45000010","message":"Invalid X-Api-Key"}})')), "key");
  assert.equal(failureKind(new Error("doubao-live: websocket failed")), "network");
  assert.equal(failureKind(new Error("relay-quota-test (http://192.168.50.8:18797/v1) unreachable: fetch failed (ECONNREFUSED)"), ["relay-quota-test"]), "network", "a provider name never decides the reason");
  assert.equal(failureKind(new Error("relay: HTTP 500 boom")), "error");
  assert.ok(quotaGone(429, '{"error":{"code":"insufficient_quota"}}'));
  assert.ok(!quotaGone(429, "Too many requests, slow down"));
});

test("an own-key planner out of quota hands the task to the cloud model, which finishes it", async () => {
  const cloud = new ScriptBrain([{ calls: [tc("o", "observe", { app: CALC, screenshot: true })] }, { text: "Done on the cloud." }]);
  const own = failing(Object.assign(new Error("gemini: HTTP 429 You exceeded your current quota"), { status: 429 }));
  const { runs } = manager({ planner: own, cloud });
  const events = collect(runs);
  const run = runs.start("open calculator");
  const r = await run.done;
  assert.equal(r.ok, true);
  assert.equal(r.text, "Done on the cloud.");
  assert.ok(own.closed, "the failed brain is closed");
  assert.equal(run.provider, CLOUD_PROVIDER);
  assert.match(run.agent, /Flare/, "steps after the fallback carry the cloud model's name");
  const fb = events.find((e) => e.type === "fallback");
  assert.deepEqual({ reason: fb.reason, from: fb.from, to: fb.to }, { reason: "quota", from: "gemini-3-flash", to: "Mars-2.0 Flare" });
  const fin = events.find((e) => e.type === "final");
  assert.deepEqual(fin.fallback, { reason: "quota", from: "gemini-3-flash", to: "Mars-2.0 Flare" });
  const said = cloud.requests[0].messages.filter((m) => m.role === "user").map((m) => typeof m.content === "string" ? m.content : "").join("\n");
  assert.match(said, /open calculator/, "the cloud model gets the task");
  assert.match(said, /do the task in the app with the tools/, "and is told the task is not done yet");
});

test("a failure after some steps keeps the steps: the cloud model continues the same thread", async () => {
  let n = 0;
  const own = { async turn({ onToolCall }) { if (n++ === 0) { onToolCall(tc("a", "type_text", { app: CALC, text: "42" })); return { text: "", toolCalls: [], ms: 1 }; } throw new Error("relay: HTTP 401 invalid api key"); } };
  const cloud = new ScriptBrain([{ calls: [tc("o", "observe", { app: CALC, screenshot: true })] }, { text: "It shows 42." }]);
  const { runs } = manager({ planner: own, cloud });
  const events = collect(runs);
  const r = await runs.start("type 42").done;
  assert.equal(r.ok, true);
  assert.equal(events.find((e) => e.type === "fallback").reason, "key");
  const seen = JSON.stringify(cloud.requests[0].messages);
  assert.match(seen, /type_text/, "the cloud model sees the step done before the failure");
});

test("signed out: no fallback, the run ends with code model_failed and the gap", async () => {
  const own = failing(Object.assign(new Error("gemini: HTTP 429 You exceeded your current quota"), { status: 429 }));
  const { runs } = manager({ planner: own, cloud: null, providers: [OWN], account: {} });
  const events = collect(runs);
  const r = await runs.start("open calculator").done;
  assert.equal(r.ok, false);
  const fin = events.find((e) => e.type === "final");
  assert.equal(fin.code, "model_failed");
  assert.deepEqual(fin.fallback, { reason: "quota", from: "gemini-3-flash", gap: "signed_out" });
  assert.match(fin.text, /quota/, "the error text stays for the details");
});

test("signed in without a plan: the gap is no_plan", async () => {
  const own = failing(new Error("relay: HTTP 401 invalid api key"));
  const { runs } = manager({ planner: own, cloud: null, providers: [OWN] });
  const events = collect(runs);
  await runs.start("open calculator").done;
  assert.equal(events.find((e) => e.type === "final").fallback.gap, "no_plan");
});

test("a hosted planner that fails does not fall back and gets no code", async () => {
  const own = failing(new Error("openskydive-cloud: HTTP 502 upstream_error"));
  const { runs } = manager({ planner: own, cloud: null, providers: [CLOUD], agent: { provider: CLOUD_PROVIDER } });
  runs.rt.cfg.provider = { ...CLOUD };
  const events = collect(runs);
  await runs.start("open calculator").done;
  const fin = events.find((e) => e.type === "final");
  assert.equal(fin.code, undefined);
  assert.equal(fin.fallback, undefined);
});

test("a failing live service is named by its service, not its session model", async () => {
  const DOUBAO = { name: "doubao-live", realtime: "doubao", model: "1.3.0.0", baseUrl: "" };
  const cloud = new ScriptBrain([{ text: "Done on the cloud." }]);
  const { runs } = manager({ planner: failing(new Error('doubao-live: websocket failed (HTTP 401 {"message":"Invalid X-Api-Key"})')), cloud, providers: [OWN, CLOUD, DOUBAO], agent: { decider: "local", provider: "doubao-live", realtime: true } });
  const events = collect(runs);
  await runs.start("open calculator", { provider: "doubao-live" }).done;
  assert.deepEqual(events.find((e) => e.type === "final").fallback, { reason: "key", from: "Doubao Seed-Realtime 1.0", to: "Mars-2.0 Flare" });
});

test("a stop is not a failure: no fallback", async () => {
  const own = { turn: ({ signal }) => new Promise((_, fail) => signal.addEventListener("abort", () => fail(signal.reason))) };
  const cloud = new ScriptBrain([{ text: "should not run" }]);
  const { runs } = manager({ planner: own, cloud });
  const events = collect(runs);
  const run = runs.start("open calculator");
  setTimeout(() => runs.stop(run.id), 20);
  const r = await run.done;
  assert.equal(r.state, "stopped");
  assert.equal(cloud.requests.length, 0);
  assert.equal(events.some((e) => e.type === "fallback"), false);
});

test("ChatBrain fails fast on a used-up quota when a fallback is ready, and retries a plain 429", async () => {
  let hits = 0;
  const server = createServer((req, res) => {
    hits++;
    const quota = req.url.includes("quota");
    res.writeHead(429, { "content-type": "application/json", "retry-after": "0.01" });
    res.end(JSON.stringify({ error: { message: quota ? "You exceeded your current quota" : "slow down" } }));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const fast = new ChatBrain({ name: "q", baseUrl: `${base}/quota`, model: "m" });
    fast.failFast = true;
    await assert.rejects(fast.turn({ messages: [], tools: [] }), /HTTP 429/);
    assert.equal(hits, 1, "no retry for a used-up quota");
    hits = 0;
    const busy = new ChatBrain({ name: "b", baseUrl: `${base}/busy`, model: "m" });
    busy.failFast = true;
    await assert.rejects(busy.turn({ messages: [], tools: [] }), /HTTP 429/);
    assert.equal(hits, 5, "a plain 429 keeps its retries");
  } finally { server.close(); }
});

// The switches of the command bar's Agent menu.
const info = (runs) => runs.deciderInfo();

test("a model picked in the command bar wins over the hosted default, and a hosted pick returns to it", () => {
  const { runs, file } = manager({ planner: null, cloud: null });
  runs.rt.account.hostedProvider = (pref) => (pref === CLOUD_PROVIDER ? pref : CLOUD_PROVIDER);
  assert.equal(info(runs).provider, CLOUD_PROVIDER, "signed in: hosted by default");
  runs.setDecider({ decider: "local", provider: OWN.name });
  assert.equal(info(runs).provider, OWN.name, "the own-key pick takes effect at once");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).agent.plannerPinned, true);
  runs.setDecider({ decider: "local", provider: CLOUD_PROVIDER });
  assert.equal(info(runs).provider, CLOUD_PROVIDER);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).agent.plannerPinned, undefined);
  assert.deepEqual(info(runs).providers.filter((p) => p.kind !== "streaming").map((p) => p.source), ["key", "cloud"]);
});

test("live video on and off from the command bar, back to the model it replaced", () => {
  const { runs, file } = manager({ planner: null, cloud: null, providers: [OWN, CLOUD, LIVE, MARS_LIVE] });
  runs.setDecider({ decider: "auto", provider: OWN.name });
  assert.equal(info(runs).realtime, false);
  assert.equal(info(runs).live_provider, LIVE_PROVIDER, "Mars-Live is the default service to turn on");
  let i = runs.setDecider({ realtime: true, provider: LIVE.name });
  assert.equal(i.realtime, true);
  assert.equal(i.provider, LIVE.name);
  assert.equal(i.decider, "local", "live video is the built-in planner");
  const agent = JSON.parse(readFileSync(file, "utf8")).agent;
  assert.deepEqual([agent.realtime, agent.provider, agent.beforeLive], [true, LIVE.name, OWN.name]);
  i = runs.setDecider({ realtime: false });
  assert.equal(i.realtime, false);
  assert.equal(i.provider, OWN.name, "off returns to the model live video replaced");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).agent.realtime, undefined);
});

test("picking a live service as the model turns live video on; picking another model turns it off", () => {
  const { runs } = manager({ planner: null, cloud: null, providers: [OWN, CLOUD, LIVE] });
  runs.setDecider({ decider: "local", provider: OWN.name });
  assert.equal(runs.setDecider({ decider: "local", provider: LIVE.name }).realtime, true);
  const i = runs.setDecider({ decider: "local", provider: OWN.name });
  assert.equal(i.realtime, false);
  assert.equal(i.provider, OWN.name);
});

test("live video on with no service set up is refused with the next step", () => {
  const { runs } = manager({ planner: null, cloud: null });
  assert.throws(() => runs.setDecider({ realtime: true }), /Live video/);
});

test("the menu offers Doubao and Gemini Live before they are set up; picking Doubao adds it and turns live video on", () => {
  const { runs, file } = manager({ planner: null, cloud: null });
  const lives = info(runs).providers.filter((p) => p.kind === "streaming");
  assert.deepEqual(lives.map((p) => [p.name, p.label, p.setup]), [["gemini-live", "Gemini Live", false], ["doubao-live", "Doubao Seed-Realtime 1.0", false]]);
  const i = runs.setDecider({ realtime: true, provider: "doubao-live" });
  assert.equal(i.realtime, true);
  assert.equal(i.provider, "doubao-live");
  const root = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(root.providers.find((p) => p.name === "doubao-live"), { name: "doubao-live", realtime: "doubao", model: "1.3.0.0", convention: "norm1000", stream: true });
  assert.equal(info(runs).providers.find((p) => p.name === "doubao-live").setup, undefined, "listed from the config now");
});
