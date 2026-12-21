import { test } from "node:test";
import assert from "node:assert/strict";
import { Narrator, startLine, briefAnswer, speechLang, PROGRESS_GAP_MS, QUIET_MS } from "../src/agent/narrate.js";

test("start lines repeat a short instruction in the user's language", () => {
  assert.equal(startLine("打开相册"), "好的，正在打开相册");
  assert.equal(startLine("帮我打开相册吧。"), "好的，正在打开相册");
  assert.equal(startLine("請幫我打開相簿"), "好的，正在打開相簿");
  assert.equal(startLine("把这张照片发给张三"), "好的，马上处理");
  assert.equal(startLine("打开相册，然后把最新的三张照片发给张三并告诉他今晚八点见"), "好的，这就去办");
  assert.equal(startLine("Open Photos"), "On it: open Photos.");
  assert.equal(startLine("please search the web for flights from Singapore to Tokyo next Friday morning"), "On it.");
  assert.equal(startLine(""), "On it.");
});

test("the spoken language follows the words, not the UI", () => {
  assert.equal(speechLang("打开计算器"), "zh-Hans");
  assert.equal(speechLang("打開計算機"), "zh-Hant");
  assert.equal(speechLang("open Calculator"), "en");
  assert.equal(speechLang("123", "zh-Hans"), "zh-Hans");
});

test("answers are cut to their first sentences, without markdown or links", () => {
  assert.equal(briefAnswer("**完成**，结果是 `42`。"), "完成 ，结果是 42 。");
  const long = "已经打开相册。我找到了 12 张照片，其中 3 张是昨天拍的。" + "后面还有很长的说明。".repeat(12);
  const cut = briefAnswer(long);
  assert.ok(cut.startsWith("已经打开相册。我找到了 12 张照片，其中 3 张是昨天拍的。") && cut.length <= 90 && cut.endsWith("。"), cut);
  assert.ok(briefAnswer("See [the page](https://example.com/x). " + "Long text here. ".repeat(30)).startsWith("See the page."));
  assert.ok(briefAnswer("Long text. ".repeat(40)).length <= 180);
  assert.equal(briefAnswer("Error: the model refused"), "the model refused");
});

function harness(instructions = {}) {
  const said = [], timers = [];
  let now = 1000;
  const n = new Narrator((ev) => said.push(ev), {
    defer: (f) => f(), now: () => now, instructionOf: (id) => instructions[id],
    setTimer: (f, ms) => { const t = { f, ms }; timers.push(t); return t; }, clearTimer: (t) => { if (t) t.cleared = true; },
  });
  return { n, said, timers, tick: (ms) => { now += ms; } };
}

test("a run is acknowledged once, then named apps at most every few seconds", () => {
  const { n, said, tick } = harness({ r1: "打开相册" });
  n.observe({ type: "status", run_id: "r1", state: "planning" });
  n.observe({ type: "status", run_id: "r1", state: "acting" });
  assert.deepEqual(said.map((e) => [e.kind, e.text, e.lang]), [["start", "好的，正在打开相册", "zh-Hans"]]);
  tick(3000);
  n.observe({ type: "tool", run_id: "r1", name: "open_app", args: { app: "Photos" }, state: "started" });
  assert.equal(said.length, 1, "the acknowledgement already said it");
  tick(PROGRESS_GAP_MS);
  n.observe({ type: "tool", run_id: "r1", name: "click", args: { app: "Messages" }, state: "started" });
  assert.equal(said.at(-1).text, "正在用Messages");
  n.observe({ type: "tool", run_id: "r1", name: "click", args: { app: "Messages" }, state: "started" });
  assert.equal(said.length, 2, "the same app is not named again");
});

test("after a generic acknowledgement the first app is named soon", () => {
  const { n, said, tick } = harness({ r2: "把这张照片发给张三" });
  n.observe({ type: "status", run_id: "r2", state: "planning" });
  tick(3000);
  n.observe({ type: "tool", run_id: "r2", name: "open_app", args: { app: "微信" }, state: "started" });
  assert.deepEqual(said.map((e) => e.text), ["好的，马上处理", "正在打开微信"]);
});

test("a steer is acknowledged, a quiet run says it is still working twice at most, and the end stops it", () => {
  const { n, said, timers } = harness({ r3: "open Notes" });
  n.observe({ type: "status", run_id: "r3", state: "planning" });
  n.observe({ type: "status", run_id: "r3", state: "planning", message: "steered" });
  assert.equal(said.at(-1).text, "Got it, changing course.");
  const live = () => timers.filter((t) => !t.cleared && !t.fired);
  for (let i = 0; i < 3; i++) { const t = live().at(-1); if (!t) break; assert.equal(t.ms, QUIET_MS); t.fired = true; t.f(); }
  assert.equal(said.filter((e) => e.text === "Still working on it.").length, 2);
  n.observe({ type: "final", run_id: "r3", ok: true, text: "Done" });
  n.observe({ type: "tool", run_id: "r3", name: "click", args: { app: "Notes" }, state: "started" });
  assert.equal(said.filter((e) => e.kind === "start").length, 1, "a late event after the end starts nothing");
});

test("MCP steps and events of runs that already ended are not narrated", () => {
  const { n, said } = harness({});
  n.observe({ type: "step", source: "mcp", run_id: "x" });
  n.observe({ type: "final", run_id: "y", ok: true, text: "" });
  assert.equal(said.length, 0);
});
