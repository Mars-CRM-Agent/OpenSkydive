// The live-video gate (src/agent/live-gate.js, founder 2026-12-25): a voice take that would open a Mars-Live session is
// judged by the account's Ember (then Flare) first; talk never opens one, and talk during a run never steers it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { gateModels, judgeLive } from "../src/agent/live-gate.js";
import { ScriptBrain } from "./fake-brain.js";
import { inventory } from "./fake-apps.js";

const live = { name: "openskydive-cloud-live", realtime: "mars-live", model: "Mars-Live 1.0", baseUrl: "wss://x/live", apiKey: "t" };
const flare = { name: "openskydive-cloud", baseUrl: "https://x/v1", model: "Mars-2.0 Flare", apiKey: "t" };
const ember = { name: "openskydive-cloud-ember", baseUrl: "https://x/v1", model: "Mars-1.8 Ember", apiKey: "t" };
const own = { name: "mine", baseUrl: "https://api.example/v1", model: "m", apiKey: "k" };
const gemini = { name: "gemini-live", realtime: "gemini-live", model: "g" };
const account = (token) => ({ store: { load: () => ({ token }) } });

function setup({ providers = [live, flare, ember], planner = live.name, token = "t", replies = {} } = {}) {
  const logs = [];
  const rt = { cfg: { provider: flare, providers, agent: { realtime: true, provider: planner }, logDir: mkdtempSync(join(tmpdir(), "osd-gate-")) }, account: account(token), log: (s) => logs.push(s) };
  const judges = {};
  const runs = new RunManager(rt, { gate: (p) => (judges[p.name] ??= new ScriptBrain(replies[p.name] ?? [{ text: '{"instruction": true}' }])) });
  return { runs, judges, logs };
}

test("Mars-Live: Ember judges first, Flare second; a chat planner gets no gate", () => {
  const rt = { cfg: { providers: [live, flare, ember] }, account: account("t") };
  assert.deepEqual(gateModels(rt, live).map((p) => p.name), [ember.name, flare.name]);
  assert.deepEqual(gateModels({ ...rt, cfg: { providers: [live, flare] } }, live).map((p) => p.name), [flare.name], "no Ember: Flare");
  assert.equal(gateModels(rt, flare), null, "a chat planner judges with itself");
});

test("a live service on the user's key: the account's models, else their own chat model, else none", () => {
  const providers = [gemini, flare, ember, own];
  assert.deepEqual(gateModels({ cfg: { providers }, account: account("t") }, gemini).map((p) => p.name), [ember.name, flare.name]);
  const out = { cfg: { providers, agent: { provider: "mine" } }, account: account(null) };
  assert.deepEqual(gateModels(out, gemini, { provider: "mine" }).map((p) => p.name), ["mine"], "signed out: their own model");
  assert.deepEqual(gateModels({ cfg: { providers: [gemini] }, account: account(null) }, gemini), [], "nothing to judge with");
});

test("talk is left out by Ember and no run starts; an instruction passes", async () => {
  const { runs, judges, logs } = setup({ replies: { [ember.name]: [{ text: '{"instruction": false, "reason": "talk"}' }, { text: '{"instruction": true, "reason": "task"}' }] } });
  const no = await runs.intent("你今天晚上回来吃饭吗");
  assert.equal(no.instruction, false);
  assert.equal(no.by, "model");
  assert.equal(no.gate, undefined, "the gate's details stay in the log");
  assert.equal(runs.active, null);
  assert.equal((await runs.intent("这块颜色再深一点")).instruction, true);
  assert.equal(judges[ember.name].requests.length, 2);
  assert.equal(judges[flare.name], undefined, "Flare not asked");
  assert.doesNotMatch(judges[ember.name].requests[0].messages[0].content, /rewrite/i, "a verdict only, no rewrite");
  assert.match(logs.join("\n"), /ignored by model \d+ms \(live gate Mars-1\.8 Ember, 1 try\)/);
  assert.doesNotMatch(logs.join("\n"), /回来吃饭|颜色再深/, "the words are never logged");
});

test("Ember failing (unreadable, error) is retried on Flare; two failures leave the take out", async () => {
  const { runs, judges, logs } = setup({ replies: { [ember.name]: [{ text: "hmm" }], [flare.name]: [{ text: '{"instruction": true}' }] } });
  assert.equal((await runs.intent("这块颜色再深一点")).instruction, true);
  assert.equal(judges[flare.name].requests.length, 1);
  const both = setup({ replies: { [ember.name]: [() => { throw new Error("model timeout after 4000 ms"); }], [flare.name]: [{ text: "?" }] } });
  const v = await both.runs.intent("悬浮条放左边那块");
  assert.deepEqual([v.instruction, v.by], [false, "gate"]);
  assert.match(both.logs.join("\n"), /Mars-1\.8 Ember \d+ms failed .*then Mars-2\.0 Flare \d+ms failed.*no live session opened/);
});

test("an account refusal passes the take, so the run shows the account's own message", async () => {
  const refuse = () => { throw Object.assign(new Error("HTTP 402 insufficient balance"), { status: 402 }); };
  const { runs, judges } = setup({ replies: { [ember.name]: [refuse] } });
  const v = await runs.intent("这块颜色再深一点");
  assert.deepEqual([v.instruction, v.by], [true, "fallback"]);
  assert.equal(judges[flare.name], undefined, "no second call for a refusal");
});

test("a run in progress: a whole request goes on with no judge call; talk to an audience is judged and left out", async () => {
  const { runs, judges } = setup({ replies: { [ember.name]: [{ text: '{"instruction": false, "reason": "talk"}' }, { text: '{"instruction": true}' }] } });
  runs.active = { instruction: "画一个函数", said: ["画一个函数"], result: null };
  for (const t of ["停", "清空屏幕，再画一个函数"]) assert.deepEqual([(await runs.intent(t)).by, Object.keys(judges).length], ["local", 0], t);
  assert.equal((await runs.intent("大家看，它画得很好")).instruction, false);
  assert.equal((await runs.intent("不对，红色那条粗一点")).instruction, true, "a correction the judge says yes to");
  assert.match(judges[ember.name].requests[0].messages.at(-1).content, /Task in progress: 画一个函数/);
});

test("push-to-talk is never judged", async () => {
  const { runs, judges } = setup();
  assert.equal((await runs.intent("打开 term 后台", { rewrite: true, ptt: true })).instruction, true);
  assert.deepEqual(judges, {});
});

test("fillers are dropped locally; signed out on Mars-Live there is nothing to judge with", async () => {
  const { runs, judges } = setup();
  assert.equal((await runs.intent("嗯嗯")).by, "filler");
  assert.equal(Object.values(judges).reduce((n, j) => n + j.requests.length, 0), 0, "no model call");
  const out = setup({ providers: [live], token: null });
  const v = await out.runs.intent("日历那边看一下");
  assert.deepEqual([v.instruction, v.by], [false, "fallback"], "no judge: a take that is not plainly a request is left out");
  assert.deepEqual([(await out.runs.intent("打开计算器")).by], ["local"], "a whole request still runs (and asks to sign in)");
});

test("judgeLive with one model asks it twice", async () => {
  let n = 0;
  const v = await judgeLive([own], "打开日历", {}, { build: () => new ScriptBrain([() => (++n === 1 ? { text: "" } : { text: '{"instruction": true}' })]) });
  assert.equal(v.instruction, true);
  assert.equal(v.gate.tries, 2);
});

test("warmGate opens the judge's connection at most every 3 s, a run in progress too, never for a chat planner", async () => {
  const { runs } = setup();
  const hits = [];
  const f = async (url, o) => { hits.push([url, o.method, o.headers.authorization]); return {}; };
  const { warmGate } = await import("../src/agent/live-gate.js");
  assert.equal(warmGate(runs, { fetch: f, now: 10_000 }), true);
  assert.deepEqual(hits, [["https://x/v1/models", "HEAD", "Bearer t"]]);
  assert.equal(warmGate(runs, { fetch: f, now: 11_000 }), false, "within 3 s");
  runs.active = { instruction: "x", result: null };
  assert.equal(warmGate(runs, { fetch: f, now: 20_000 }), true, "a run in progress: its takes are judged too");
  const chat = setup({ planner: "openskydive-cloud", providers: [live, flare, ember] });
  chat.runs.rt.cfg.agent = { realtime: false };
  assert.equal(warmGate(chat.runs, { fetch: f, now: 30_000 }), false);
  assert.equal(hits.length, 2);
});

test("an early-opened lead passes alone; with more words behind the gate, the judge's no stands", async () => {
  const { EarlyActions } = await import("../src/agent/early.js");
  const { runs, judges } = setup({ replies: { [ember.name]: [{ text: '{"instruction": false, "reason": "talk"}' }] } });
  const ert = { log() {}, run: (f) => f(), engine: { x: { client: { call: async () => ({ pid: 0 }) }, ax: async () => "" } } };
  runs.early = new EarlyActions(ert, { os: "darwin", installed: () => null, launch: async () => {}, stableMs: 0 });
  await runs.early.heard("t", "打开计算器");
  assert.equal((await runs.intent("打开计算器")).by, "early", "the lead alone: no judge");
  assert.equal(judges[ember.name], undefined);
  const v = await runs.intent("打开计算器，你看他多厉害");
  assert.deepEqual([v.instruction, v.by], [false, "model"]);
});

test("behind the gate, the rewrite skip (#257) never passes a take saying more than the early lead: the judge decides", async () => {
  const { EarlyActions } = await import("../src/agent/early.js");
  const { runs, judges } = setup({ replies: { [ember.name]: [{ text: '{"instruction": false, "reason": "talk"}' }, { text: '{"instruction": true}' }] } });
  const ert = { log() {}, run: (f) => f(), engine: { x: { client: { call: async () => ({ pid: 0 }) }, ax: async () => "" } } };
  runs.early = new EarlyActions(ert, { os: "darwin", installed: () => null, launch: async () => {}, stableMs: 0 });
  await runs.early.heard("t", "打开计算器");
  const said = "打开计算器，大家看这里，算一下十二乘以八"; // more than the lead, said to an audience: the skip applies, the gate still judges
  assert.equal(runs.early.shortcut(said, { rewrite: true }).verdict?.by, "early", "the chat-planner shortcut applies");
  const no = await runs.intent(said, { rewrite: true });
  assert.deepEqual([no.instruction, no.by], [false, "model"], "the judge's no stands");
  assert.equal((await runs.intent(said, { rewrite: true })).instruction, true);
  assert.equal(judges[ember.name].requests.length, 2, "judged each time");
  assert.equal(runs.active, null, "no run started by the check");
});

test("an app's name alone passes with no judge; a name no app has, and talk, are judged", async () => {
  const { runs, judges } = setup({ replies: { [ember.name]: [{ text: '{"instruction": false}' }] } });
  runs.rt.apps = inventory();
  for (const said of ["切到欧卡", "打开备忘录", "退下"]) assert.equal((await runs.intent(said)).by, "app", said);
  assert.equal(judges[ember.name], undefined);
  for (const said of ["打开飞猪旅行", "放大一点", "我昨天打开微信看了一下"]) assert.equal((await runs.intent(said)).by, "model", said);
});
