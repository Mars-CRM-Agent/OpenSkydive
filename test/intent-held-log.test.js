// A take left out is shown with the next one ("said a moment before"); the join bench (bench/live-gate/stream.js,
// 2026-12-27) found that this context lowers wrong passes of talk and that a finished news line was never joined.
// These keep both: the log names the held take's age, and a take the model does not join carries none of its words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { ScriptBrain } from "./fake-brain.js";

function manager(replies) {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m" };
  const lines = [];
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, log: (s) => lines.push(s) };
  const brain = new ScriptBrain(replies.map((text) => ({ text })));
  return { runs: new RunManager(rt, { intent: () => brain }), brain, lines };
}

test("the intent log names the age of a held take shown with the next one", async () => {
  const { runs, lines } = manager([
    '{"instruction": false, "reason": "news"}',
    '{"instruction": false, "reason": "news", "joins": false}',
    '{"instruction": true, "reason": "task"}',
  ]);
  await runs.intent("本周股市小幅上涨，科技板块表现较好。");
  await runs.intent("专家提醒，冬季是流感高发期。");
  await runs.intent("我想把这个月的开销算一算"); // not a whole request worded for the quick path (intent-local.js)
  const intent = lines.filter((l) => /agent intent/.test(l));
  assert.doesNotMatch(intent[0], /held take/);
  assert.match(intent[1], /\(after a held take \d+ms old\)/);
  // The second news take was held in turn, so the instruction is judged with it too.
  assert.match(intent[2], /\(after a held take \d+ms old\)/);
  assert.doesNotMatch(intent[2], /joined/);
});

test("a news take shown before an instruction the model does not join leaves the instruction as said", async () => {
  const { runs, brain } = manager([
    '{"instruction": false, "reason": "news"}',
    '{"instruction": true, "reason": "new task", "joins": false, "text": "我想看看备忘录。"}',
  ]);
  await runs.intent("据气象台预报，明天全市有小到中雨。");
  const v = await runs.intent("我想看看备忘录", { rewrite: true }); // the model judges it, with the held take shown
  assert.equal(v.instruction, true);
  assert.equal(v.joined, undefined);
  assert.equal(v.text, "我想看看备忘录。");
  assert.match(brain.requests[1].messages[1].content, /moment before.*气象台/);
});

test("a whole request after a held take starts at once and lets the held take go (intent-local.js quickVerdict)", async () => {
  const { runs, brain, lines } = manager(['{"instruction": false, "reason": "news"}']);
  await runs.intent("据气象台预报，明天全市有小到中雨。");
  const v = await runs.intent("打开备忘录");
  assert.equal(v.instruction, true);
  assert.equal(v.by, "local");
  assert.equal(brain.requests.length, 1);
  assert.equal(runs.heldTake.pending(), false);
  assert.match(lines.at(-1), /by local/);
});
