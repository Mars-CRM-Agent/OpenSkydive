// An early-opened lead and the rewrite model (src/agent/early.js shortcut, MBP 2026-12-25): the rest of a take
// goes to the model only when a rewrite could fix something in it (rewrite-need.js), so whole Chinese sentences
// start at once while #165's protections stay: Latin words (term, temu) and near misses of a vocabulary term are
// still rewritten (and asked about), a take that takes the app back matches nothing, and speech that does not
// start with an action already taken (a bystander) is still judged by the model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EarlyActions } from "../src/agent/early.js";

async function heardOnce(text) {
  const logs = [];
  const rt = { log: (s) => logs.push(s), run: (f) => f(), engine: { x: { client: { call: async () => ({ pid: 0 }) }, ax: async () => "" } } };
  const early = new EarlyActions(rt, { os: "darwin", installed: () => null, launch: async () => {}, stableMs: 0 });
  await early.heard("t", text);
  return { early, logs };
}

test("a whole Chinese take after an early lead starts with no model call, as heard", async () => {
  const { early, logs } = await heardOnce("打开计算器");
  const v = early.shortcut("打开计算器，算一下二十五乘以四。", { rewrite: true, vocabulary: ["拼多多", "剪映"] }).verdict;
  assert.deepEqual(v, { instruction: true, reason: "its first words were already acted on", by: "early", text: "打开计算器，算一下二十五乘以四。" });
  assert.match(logs.at(-1), /by early action 0ms \(nothing to correct\)/);
  assert.equal(early.shortcut("打开计算器", { rewrite: true }).verdict.text, undefined, "the lead alone: unchanged answer");
});

test("Latin words and near misses after the lead still go to the rewrite model", async () => {
  const { early } = await heardOnce("打开微信");
  assert.equal(early.shortcut("打开微信，给 term 发消息", { rewrite: true }).verdict, null);
  assert.equal(early.shortcut("打开微信，打开temu后台", { rewrite: true }).verdict, null);
  assert.equal(early.shortcut("打开微信，再打开拼多朵", { rewrite: true, vocabulary: ["拼多多"] }).verdict, null);
  assert.equal(early.shortcut("打开微信，再打开拼多多", { rewrite: true, vocabulary: ["拼多多"] }).verdict.by, "early", "the term itself is heard right");
});

test("speech that does not start with the action taken is still judged by the model", async () => {
  const { early } = await heardOnce("打开计算器");
  assert.equal(early.shortcut("今天中午吃什么", { rewrite: true }).verdict, null, "a bystander's sentence");
  assert.equal(early.shortcut("打开备忘录，记一下买牛奶", { rewrite: true }).verdict, null, "another app than the one opened");
  assert.equal(early.shortcut("打开计算器，不对，打开备忘录", { rewrite: true }).verdict, null, "the app taken back");
  for (const talk of ["打开计算器那个事儿先别管了，我们吃饭吧", "打开计算器了吗？", "打开计算器，你看他多厉害"]) {
    const { early: e } = await heardOnce(talk);
    assert.equal(e.shortcut(talk, { rewrite: true }).verdict, null, `talk, not a task: ${talk}`);
  }
  const none = await heardOnce("你好呀");
  assert.equal(none.early.shortcut("你好呀，今天天气不错", { rewrite: true }).verdict, null, "nothing was opened");
});
