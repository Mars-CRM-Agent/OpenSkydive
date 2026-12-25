// The live gate asked ahead (src/agent/gate-ahead.js): a steady partial of a voice take is judged before the take
// ends, and the final take reuses that verdict only for the same words and the same held take.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { GateAhead, sameWords } from "../src/agent/gate-ahead.js";
import { ScriptBrain } from "./fake-brain.js";

const live = { name: "openskydive-cloud-live", realtime: "mars-live", model: "Mars-Live 1.0", baseUrl: "wss://x/live", apiKey: "t" };
const ember = { name: "openskydive-cloud-ember", baseUrl: "https://x/v1", model: "Mars-1.8 Ember", apiKey: "t" };

function setup(replies) {
  const rt = { cfg: { provider: ember, providers: [live, ember], agent: { realtime: true, provider: live.name }, logDir: mkdtempSync(join(tmpdir(), "osd-ahead-")) }, account: { store: { load: () => ({ token: "t" }) } }, log() {} };
  const judge = new ScriptBrain(replies);
  const runs = new RunManager(rt, { gate: () => judge });
  runs.gateWarmed = Infinity; // no HEAD from a test
  const timers = { pending: [], setTimeout(f) { const t = { f }; this.pending.push(t); return t; }, clearTimeout(t) { this.pending = this.pending.filter((x) => x !== t); }, fire() { for (const t of this.pending.splice(0)) t.f(); } };
  runs.gateAhead = new GateAhead(runs, { timers });
  return { runs, judge, timers };
}

test("words compare without punctuation, spaces or case", () => {
  assert.ok(sameWords("你今天晚上回来吃饭吗？", "你今天晚上回来吃饭吗"));
  assert.ok(sameWords("Open  Calculator.", "open calculator"));
  assert.ok(!sameWords("打开计算", "打开计算器"));
});

test("a steady partial is judged once; the final take with the same words reuses it", async () => {
  const { runs, judge, timers } = setup([{ text: '{"instruction": false, "reason": "talk"}' }]);
  runs.gateAhead.heard("t1", "你今天晚上");
  runs.gateAhead.heard("t1", "你今天晚上回来吃饭吗");
  timers.fire(); // only the last partial held still
  assert.equal(judge.requests.length, 1);
  const v = await runs.intent("你今天晚上回来吃饭吗？");
  assert.deepEqual([v.instruction, v.by], [false, "model"]);
  assert.equal(judge.requests.length, 1, "no second call");
});

test("different final words are judged again", async () => {
  const { runs, judge, timers } = setup([{ text: '{"instruction": false}' }, { text: '{"instruction": true}' }]);
  runs.gateAhead.heard("t1", "打开");
  timers.fire();
  assert.equal((await runs.intent("打开计算器")).instruction, true);
  assert.equal(judge.requests.length, 2);
});

test("a failed judgement ahead is not reused; nothing is asked while a run is in progress", async () => {
  const { runs, judge, timers } = setup([{ text: "?" }, { text: "?" }, { text: '{"instruction": true}' }]);
  runs.gateAhead.heard("t1", "打开备忘录");
  timers.fire();
  assert.equal((await runs.intent("打开备忘录")).instruction, true);
  assert.equal(judge.requests.length, 3, "two failed ahead, one at the end");
  runs.active = { instruction: "x", said: ["x"], result: null };
  runs.gateAhead.heard("t2", "停");
  timers.fire();
  assert.equal(judge.requests.length, 3);
});
