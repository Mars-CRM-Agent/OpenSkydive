// A take whose lead ("打开计算器") was opened from a partial is still judged when it says more, and the judge's "no"
// stands with or without the live gate ("打开计算器，是我小时候最喜欢做的事"): the app opened for it is closed again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { EarlyActions } from "../src/agent/early.js";
import { ScriptBrain } from "./fake-brain.js";

function setup(replies) {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m" };
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, log() {} };
  const brain = new ScriptBrain(replies);
  const runs = new RunManager(rt, { intent: () => brain });
  const calls = [];
  const ert = {
    log() {}, run: (f) => f(),
    engine: { x: { client: { call: async () => ({ pid: 0 }) }, ax: async () => "" }, plan: async (p) => { calls.push(["quit", p.app]); return { ok: true }; } },
  };
  runs.early = new EarlyActions(ert, { os: "darwin", installed: () => null, launch: async (app) => calls.push(["open", app]), stableMs: 0 });
  return { runs, brain, calls };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

test("a chat planner's judge says no to a take whose lead was opened early: left out, and the app is closed", async () => {
  const { runs, calls } = setup([{ text: '{"instruction": false, "reason": "a memory"}' }]);
  await runs.early.heard("t", "打开计算器");
  const v = await runs.intent("打开计算器，是我小时候最喜欢做的事", { rewrite: true });
  assert.deepEqual([v.instruction, v.by], [false, "model"]);
  await settle();
  assert.deepEqual(calls, [["open", "Calculator"], ["quit", "Calculator"]]);
  assert.equal(runs.early.matching("打开计算器"), null, "nothing left for a run to claim");
});

test("the judge's yes keeps the early-opened app for the run", async () => {
  const { runs, calls } = setup([{ text: '{"instruction": true, "reason": "task", "text": "打开计算器，算一下 3 加 4"}' }]);
  await runs.early.heard("t", "打开计算器");
  const v = await runs.intent("打开计算器，算一下3加4", { rewrite: true });
  assert.equal(v.instruction, true);
  await settle();
  assert.deepEqual(calls, [["open", "Calculator"]]);
  assert.ok(runs.early.matching("打开计算器，算一下 3 加 4"));
});

test("the lead alone still passes without a judge", async () => {
  const { runs, brain } = setup([]);
  await runs.early.heard("t", "打开计算器");
  assert.equal((await runs.intent("打开计算器", { rewrite: true })).by, "early");
  assert.equal(brain.requests.length, 0);
});

test("normal mode on the hosted planner: the account's Ember judges takes, unless the user picked a model", async () => {
  const { quickJudge } = await import("../src/agent/intent-check.js");
  const flare = { name: "openskydive-cloud", baseUrl: "https://x/v1", model: "Mars-2.0 Flare", apiKey: "t" };
  const ember = { name: "openskydive-cloud-ember", baseUrl: "https://x/v1", model: "Mars-1.8 Ember", apiKey: "t" };
  const own = { name: "mine", baseUrl: "https://api.example/v1", model: "m", apiKey: "k" };
  const rt = (token) => ({ cfg: { providers: [flare, ember, own] }, account: { store: { load: () => ({ token }) } } });
  assert.equal(quickJudge(rt("t"), flare, {})?.name, ember.name);
  assert.equal(quickJudge(rt(null), flare, {}), null, "signed out: no hosted judge");
  assert.equal(quickJudge(rt("t"), own, {}), null, "the user's own planner judges with itself");
});
