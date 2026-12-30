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

test("asks when a real word was swapped for a name; corrects a misspelling without asking", async () => {
  const { swapAsk } = await import("../src/agent/clarify.js");
  const V = withBuiltinNames([]);
  assert.match(swapAsk("打开 term 后台", "打开 Temu 后台", V), /Temu or "term"/);
  assert.match(swapAsk("打开 Tim 后台。", "打开 Temu 后台。", V), /Temu or "tim"/);
  assert.match(swapAsk("打开 turn 后台", "打开 Temu 后台", V), /"turn"/);
  assert.equal(swapAsk("帮我在 h 里 search 一下 shoppie seller center", "帮我在 Edge 里 search 一下 Shopee seller center", V), null);
  assert.equal(swapAsk("打开 turn 后台", "打开 turn 后台", V), null, "nothing swapped");
  assert.equal(swapAsk("用 Edge 搜索今天的新闻", "用 Edge 搜索今天的新闻。", V), null, "an ordinary take");
  assert.equal(swapAsk("In quick time, go to the frame where the screen turns red.", "In QuickTime Player, go to the frame where the screen turns red.", [...V, "QuickTime Player"]), null, "compound app name containing heard word does not ask");
  // Negative cases: misheard real words that are substrings of an app name must STILL ask.
  assert.match(swapAsk("open team", "open Microsoft Teams", [...V, "Microsoft Teams"]), /Microsoft Teams or "team"/, "team -> Microsoft Teams still asks");
  assert.match(swapAsk("open code", "open Xcode", [...V, "Xcode"]), /Xcode or "code"/, "code -> Xcode still asks");
  assert.match(swapAsk("open note", "open Notes", [...V, "Notes"]), /Notes or "note"/, "note -> Notes still asks");
});

test("an ask-first run whose first reply is empty is nudged to ask, still without tools, and ends on the question", async () => {
  const { fakeLLM, text, finish, FakeExecutor } = await import("./fake-llm.js");
  const { ChatBrain } = await import("../src/agent/chat.js");
  const { AgentRun } = await import("../src/agent/loop.js");
  const { Engine } = await import("../src/engine.js");
  forgetAsks();
  noteAsk("打开 turn 后台", { instruction: true, text: "打开 Temu 后台", ask: 'whether they mean Temu or "turn"' });
  const llm = await fakeLLM([[finish("stop")], [text("你是要打开 Temu 后台，还是 turn？"), finish("stop")]]);
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const events = [];
  const run = new AgentRun({ id: "a3", instruction: "打开 Temu 后台", brain: new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }), rt, emit: (e) => events.push(e) });
  await run.start();
  llm.close();
  assert.equal(llm.requests.length, 2);
  assert.deepEqual(llm.requests.map((r) => r.tool_choice), ["none", "none"], "no tool on the nudged turn either");
  assert.match(JSON.stringify(llm.requests[1].messages.at(-1)), /Ask the user the question/);
  const final = events.find((e) => e.type === "final");
  assert.equal(final?.ok, true);
  assert.match(final.text, /Temu 后台，还是 turn？$/);
  assert.ok(!events.some((e) => e.type === "tool"), "no tool ran");
});

test("a run with a pending question gets no tool on its first turn, and tools after the answer", async () => {
  const { fakeLLM, text, finish, FakeExecutor } = await import("./fake-llm.js");
  const { ChatBrain } = await import("../src/agent/chat.js");
  const { AgentRun } = await import("../src/agent/loop.js");
  const { Engine } = await import("../src/engine.js");
  forgetAsks();
  noteAsk("打开 turn 后台", { instruction: true, text: "打开 Temu 后台", ask: 'whether they mean Temu or "turn"' });
  const llm = await fakeLLM([[text("你是要打开 Temu 后台，还是 turn？"), finish("stop")]]);
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const run = new AgentRun({ id: "a1", instruction: "打开 Temu 后台", brain: new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }), rt, emit() {} });
  await run.start();
  const plain = new AgentRun({ id: "a2", instruction: "打开 Temu 后台", brain: new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }), rt, emit() {} });
  await plain.start();
  llm.close();
  assert.equal(llm.requests[0].tool_choice, "none", "asked: no tool on the first turn");
  assert.equal(llm.requests[1].tool_choice, undefined, "the question is asked once; the next run has its tools");
});
