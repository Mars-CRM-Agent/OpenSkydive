import { test } from "node:test";
import assert from "node:assert/strict";
import { MarsRelay } from "../src/voice/mars-relay.js";
import { firstPass, forgetHearings, noteHearing, otherHearing } from "../src/voice/alt-hearing.js";
import { classifyIntent } from "../src/agent/intent.js";
import { forgetAsks } from "../src/agent/clarify.js";
import { withContext } from "../src/agent/thread.js";

const relayOf = (out) => new MarsRelay(() => ({ send() {}, stop() {}, close() {} }), (r) => out.push(r), () => {}, { words: (c) => c, pcm16: () => Buffer.alloc(0) });

// Two-pass recognition: interim text is the first pass; the settled utterance is the second pass over it.
test("a final segment carries the first-pass words when the second pass changed them", () => {
  const out = [];
  const relay = relayOf(out);
  relay.open("test");
  const b = relay.burst;
  relay.message(b, { type: "text", final: "", interim: "Add a reminder, call the dentist for tomorrow at 9:00am." });
  relay.message(b, { type: "done", text: "Add a reminder called the dentist for tomorrow at 9:00AM." });
  relay.close();
  const final = out.find((r) => r.is_final && r.text);
  assert.equal(final.text, "Add a reminder called the dentist for tomorrow at 9:00AM.");
  assert.equal(final.alt, "Add a reminder, call the dentist for tomorrow at 9:00am.");
});

test("no alt when both passes heard the same words, or nothing came before the settled text", () => {
  const out = [];
  const relay = relayOf(out);
  relay.open("test");
  const b = relay.burst;
  relay.message(b, { type: "text", final: "", interim: "打开计算器" });
  relay.message(b, { type: "text", final: "打开计算器。", interim: "" });
  relay.message(b, { type: "done", text: "打开计算器。算一下" });
  relay.close();
  assert.deepEqual(out.filter((r) => r.is_final && r.text).map((r) => [r.text, r.alt ?? null]), [["打开计算器。", null], ["算一下", null]]);
});

test("first-pass words of what settled leave out what is still interim", () => {
  assert.equal(firstPass("打开 Tim 后台 然后", "然后"), "打开 Tim 后台");
  assert.equal(firstPass("打开 Tim 后台", ""), "打开 Tim 后台");
  assert.equal(firstPass("", "x"), "");
});

test("the other hearing is found for the take and for a take that joins several segments", () => {
  forgetHearings();
  noteHearing("打开 Temu 后台。", "打开 Tim 后台");
  noteHearing("打开 Temu 后台。", "打开 Temu 后台"); // the same words: nothing to keep, the first note stays
  assert.equal(otherHearing("打开 Temu 后台。"), "打开 Tim 后台");
  noteHearing("Open calculator.", "Open, calculate the.");
  assert.equal(otherHearing("打开 Temu 后台。 Open calculator."), "打开 Tim 后台 Open, calculate the.");
  assert.equal(otherHearing("打开记事本"), null);
  assert.equal(otherHearing("打开 Temu 后台。", Date.now() + 200_000), null, "kept for a moment only");
});

test("the rewrite reads the other hearing, and the run sees it once when the rewrite did not follow it", async () => {
  forgetAsks();
  let prompt = "";
  const brain = { turn: async ({ messages }) => { prompt = messages[1].content; return { text: '{"instruction": true, "reason": "task", "text": "Add a reminder called the dentist for tomorrow at 9 AM."}' }; } };
  const alt = "Add a reminder, call the dentist for tomorrow at 9:00am.";
  const v = await classifyIntent(brain, "Add a reminder called the dentist for tomorrow at 9:00AM.", {}, { rewrite: true, alt });
  assert.match(prompt, /Also heard: Add a reminder, call the dentist/);
  assert.equal(v.text, "Add a reminder called the dentist for tomorrow at 9 AM.");
  assert.match(withContext(v.text, null), /also heard this request as: "Add a reminder, call the dentist/);
  assert.equal(withContext(v.text, null), v.text, "once");
  await classifyIntent({ turn: async () => ({ text: `{"instruction": true, "reason": "task", "text": ${JSON.stringify(alt)}}` }) }, "Add a reminder called the dentist.", {}, { rewrite: true, alt });
  assert.equal(withContext(alt, null), alt, "the rewrite took the other hearing: nothing to add");
  await classifyIntent({ turn: async ({ messages }) => { prompt = messages[1].content; return { text: '{"instruction": true, "reason": "x", "text": "打开计算器"}' }; } }, "打开计算器", {}, { rewrite: true });
  assert.doesNotMatch(prompt, /Also heard/, "no second hearing, no line");
});
