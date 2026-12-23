import { test } from "node:test";
import assert from "node:assert/strict";
import { noteAsk, takeAsk, forgetAsks } from "../src/agent/clarify.js";
import { classifyIntent, parseVerdict } from "../src/agent/intent.js";
import { withContext } from "../src/agent/thread.js";
import { withBuiltinNames, phrasesWithNames } from "../src/voice/names.js";
import { EarlyActions } from "../src/agent/early.js";

test("a rewrite's question is kept for its take and asked once by the run", async () => {
  forgetAsks();
  const brain = { turn: async () => ({ text: '{"instruction": true, "reason": "app", "text": "打开 term 后台", "ask": "你是要打开 Temu 商家后台，还是命令行终端？"}' }) };
  const v = await classifyIntent(brain, "打开term后台", {}, { rewrite: true });
  assert.equal(v.ask, "你是要打开 Temu 商家后台，还是命令行终端？");
  const line = withContext("打开 term 后台", null);
  assert.match(line, /^Ask first: .*Call no tool yet.*你是要打开 Temu 商家后台，还是命令行终端？/);
  assert.equal(withContext("打开 term 后台", null), "打开 term 后台", "asked once");
  assert.equal(parseVerdict('{"instruction": true, "reason": "x"}').ask, undefined);
  noteAsk("别管", { instruction: false, ask: "?" });
  assert.equal(takeAsk("别管"), null, "a take not for the agent asks nothing");
});

test("built-in names follow the user's words, without repeats, at most 100", () => {
  const all = withBuiltinNames(["temu", "Device Hub"]);
  assert.equal(all[0], "temu");
  assert.ok(!all.includes("Temu"), "case-insensitive repeat dropped");
  assert.ok(all.includes("拼多多"));
  assert.equal(withBuiltinNames(Array.from({ length: 150 }, (_, i) => `w${i}`)).length, 100);
  assert.match(phrasesWithNames("a，b"), /^a,b,Temu,/);
});

test("an early-opened lead skips the model only when the take says nothing more", async () => {
  const rt = { log: () => {}, run: (f) => f(), engine: { x: { client: { call: async () => ({ pid: 0 }) }, ax: async () => "" } } };
  const early = new EarlyActions(rt, { os: "darwin", installed: () => null, launch: async () => {}, stableMs: 0 });
  await early.heard("t", "打开微信");
  assert.equal(early.shortcut("打开微信", { rewrite: true }).verdict.by, "early");
  const more = early.shortcut("打开微信，给 term 发消息", { rewrite: true });
  assert.ok(more.early && more.verdict === null, "rewritten: the message may hold a misheard name");
  assert.equal(early.shortcut("打开微信，给 term 发消息", { rewrite: false }).verdict.by, "early");
});
