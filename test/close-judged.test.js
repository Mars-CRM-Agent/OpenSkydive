import { test } from "node:test";
import assert from "node:assert/strict";
import { closeJudged, closeJudgedOn, tellable } from "../src/agent/close-judged.js";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Engine } from "../src/engine.js";

const APP = "com.apple.TextEdit";
test("on by default; the environment wins over the config", () => {
  assert.equal(closeJudgedOn({}, {}), true);
  assert.equal(closeJudgedOn(undefined, {}), true);
  assert.equal(closeJudgedOn({ closeJudged: false }, {}), false);
  assert.equal(closeJudgedOn({}, { OPENSKYDIVE_CLOSE_JUDGED: "0" }), false);
  assert.equal(closeJudgedOn({ closeJudged: false }, { OPENSKYDIVE_CLOSE_JUDGED: "1" }), true);
});

test("an answer written ahead stands only when nothing in it had to be read", () => {
  assert.equal(tellable("已写上“开会时间是下午三点”。", ["打开记事本，写上开会时间是下午三点"], []), true);
  assert.equal(tellable("128 × 46 = 5,888。", ["算一下128乘以46"], ["Display is 5,888"]), true);
  assert.equal(tellable("128 × 46 = 5,898。", ["算一下128乘以46"], ["Display is 5,888"]), false, "a number the app does not show");
  assert.equal(tellable("气温是 30 度。", ["搜索新加坡天气，把气温告诉我"], ["30"]), false, "asked to read and tell");
  assert.equal(tellable("NOT DONE: no such button", ["click Save"], []), false);
  assert.equal(tellable("", ["x"], []), false);
});

// A run that types with an answer attached, then (only if asked again) answers by itself; the judge says `verdict`.
async function run(verdict, { closeJudged = true, done = "已写上苹果。" } = {}) {
  const events = [];
  const brain = new ScriptBrain([
    { calls: [tc("c1", "type_text", { app: APP, text: "苹果", done_message: done })] },
    (req) => (/You check whether/.test(JSON.stringify(req.messages[0])) ? { text: verdict } : { text: "我看过了，写好了。" }),
  ]);
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const r = new AgentRun({ id: "r1", instruction: "打开文本编辑写苹果", brain, rt, emit: (e) => events.push(e), judge: true });
  Object.assign(r, { skipClosing: true, mergeSteps: true, closeJudged });
  const result = await r.start();
  const judge = brain.requests.filter((q) => /You check whether/.test(JSON.stringify(q.messages[0]))).length;
  return { result, judge, asks: brain.requests.length - judge, events };
}

test("DONE ends the run on the answer written with the step: one planner turn, one check", async () => {
  const r = await run("1. 苹果: shown\nDONE");
  assert.deepEqual([r.result.ok, r.result.text, r.asks, r.judge], [true, "已写上苹果。", 1, 1]);
});

test("NOT DONE never ends as done on that answer: the planner is sent back", async () => {
  const r = await run("NOT DONE: 没有苹果");
  assert.ok(r.asks > 1);
  assert.equal(r.result.ok, false);
  assert.match(r.result.text, /没有苹果/);
});

test("no verdict, or the switch off: the planner answers itself, as before", async () => {
  assert.equal((await run("hm")).result.text, "我看过了，写好了。");
  const off = await run("DONE", { closeJudged: false });
  assert.deepEqual([off.result.text, off.asks], ["我看过了，写好了。", 2]);
});

// A last call handed straight to closeJudged, over a verifier in the given state.
async function last(name, args, said, verifier) {
  const raised = [];
  const r = { closeJudged: true, said: [said], latest: new Map(), inbox: [], ctl: new AbortController(), stats: {}, tools: () => [], emit() {},
    thread: { push() {} }, rt: { run: (fn) => fn(), engine: { x: { raise: async (a) => { raised.push(a); return true; } } } },
    verifier: { rejected: null, acted: false, doneText: null, opened: new Map([["calculator", "Calculator"]]), launched: "Calculator", web: new Set(), review: async () => null, ...verifier },
    finish: (ok, text) => ({ ok, text }) };
  return { end: await closeJudged(r, [{ call: tc("c", name, args), text: "ok: opened" }]), raised };
}

test("only asked to open an app: the run ends at once and the app comes up, as an answer brings it up", async () => {
  const r = await last("open_app", { app: "Calculator", done_message: "Calculator is open." }, "open Calculator", {});
  assert.deepEqual([r.end, r.raised], [{ ok: true, text: "Calculator is open." }, ["Calculator"]]);
});

test("opening is not the whole request, or a page was opened: without a verdict the planner answers itself", async () => {
  assert.equal((await last("open_app", { app: "Calculator", done_message: "Done." }, "open Calculator and compute 3 plus 4", {})).end, null);
  assert.equal((await last("open_app", { app: "Edge", url: "https://example.com", done_message: "Opened." }, "open example.com", { acted: true, web: new Set(["edge"]) })).end, null);
});
