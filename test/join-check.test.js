// A take that is a request only once joined with the take held before it is judged again as one sentence
// (join-check.js; Windows test PC 2026-12-28: one line of talk cut by a stalled stream steered the drawing).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { confirmJoin } from "../src/agent/join-check.js";
import { RunManager } from "../src/agent/runs.js";
import { ScriptBrain } from "./fake-brain.js";

const joined = { instruction: true, reason: "continues", joins: true, joined: true, by: "model" };

test("a joined request whose whole sentence reads as talk is left out; the full stops of a cut stream are taken out", async () => {
  let asked = null;
  const v = await confirmJoin(joined, { before: "他。他现在。读。屏幕。上的。", text: "表头。", judge: async (t) => { asked = t; return { instruction: false, by: "model" }; } });
  assert.equal(asked, "他他现在读屏幕上的。表头。");
  assert.deepEqual([v.instruction, v.joined, v.rejoined], [false, false, true]);
});

test("a joined request kept: the whole is a quick request (no call), the judge agrees, or the judge fails", async () => {
  let calls = 0;
  const judge = async () => { calls++; return { instruction: true, by: "model" }; };
  assert.equal((await confirmJoin(joined, { before: "Open Notes.", text: "And draw a circle.", judge })).instruction, true);
  assert.equal(calls, 0, "the local rule takes the whole sentence");
  assert.equal((await confirmJoin(joined, { before: "我想想，先用计算器算一下 12 乘 8", text: "然后把结果复制到备忘录", judge })).instruction, true);
  assert.equal(calls, 1);
  assert.equal((await confirmJoin(joined, { before: "嗯，那个", text: "这块给我标红一下", judge: async () => { throw new Error("timeout"); } })).instruction, true);
  assert.equal((await confirmJoin(joined, { before: "嗯，那个", text: "这块给我标红一下", judge: async () => ({ instruction: false, by: "fallback" }) })).instruction, true, "only a model's answer leaves it out");
});

test("a verdict that was not joined, or not a request, is not judged again", async () => {
  const judge = async () => assert.fail("no second call");
  for (const v of [{ instruction: true, by: "model" }, { instruction: false, joined: false, by: "model" }]) assert.equal(await confirmJoin(v, { before: "x", text: "y", judge }), v);
  assert.equal(await confirmJoin(joined, { before: null, text: "y", judge }), joined);
});

test("RunManager: the cut line of talk is held, joined, judged whole as talk and starts nothing", async () => {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m" };
  const lines = [];
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, log: (s) => lines.push(s) };
  const brain = new ScriptBrain([
    { text: '{"instruction": false, "reason": "a fragment"}' },
    { text: '{"instruction": true, "reason": "continues", "joins": true}' },
    { text: '{"instruction": false, "reason": "describes what the agent does"}' },
  ]);
  const runs = new RunManager(rt, { intent: () => brain });
  assert.equal((await runs.intent("他。他现在。读。屏幕。上的。")).instruction, false);
  const v = await runs.intent("表头。");
  assert.equal(v.instruction, false);
  assert.equal(brain.requests.length, 3);
  assert.match(brain.requests[2].messages[1].content, /他他现在读屏幕上的。表头/);
  assert.doesNotMatch(brain.requests[2].messages[1].content, /moment before/);
  assert.ok(lines.some((l) => /judged whole reads as talk/.test(l)));
  assert.equal(runs.active, null);
});
