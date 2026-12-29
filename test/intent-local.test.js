import { test } from "node:test";
import assert from "node:assert/strict";
import { commandLike, quickCommand, localVerdict, echoResidue, quickVerdict, continues } from "../src/agent/intent-local.js";
import { SCRIPT } from "../bench/narration/script.js";

// A short request is whole without a model; a longer one ("给我标注一下屏幕上的重点") is left to the model, so without
// one it is left out (task 2026-12-26: when unsure, do nothing).
const SHORT = new Set(["清空屏幕，再画一个函数。", "把屏幕上的标注都擦掉。"]);

test("without a model, the script's short instructions count, its longer ones and its talk to the audience do not", () => {
  for (const { kind, text } of SCRIPT) assert.equal(localVerdict(text).instruction, kind === "do" && SHORT.has(text), text);
});

test("the script's short instructions need no model; its talk is never a quick command", () => {
  for (const { kind, text } of SCRIPT) assert.equal(quickCommand(text), kind === "do" && SHORT.has(text), text);
});

test("request wording: polite leads, an object or place before the verb, English imperatives", () => {
  for (const t of ["请打开计算器", "帮我把这段文字翻译成英文", "那个你在屏幕上面给我画个内容", "再画一个圆", "open Notes", "please clear the screen", "can you draw a cat"]) assert.ok(commandLike(t), t);
  for (const t of ["打开了，大家可以看到", "画得真好", "画的还不错，线条也很顺", "我觉得这里还可以", "it is drawing now", "今天天气不错"]) assert.ok(!commandLike(t), t);
});

test("without a model an uncertain take is left out, a question to the agent too; a long or audience-facing request goes to the model", () => {
  assert.equal(localVerdict("你能看到屏幕上的表格吗？").instruction, false);
  assert.equal(localVerdict("大家能看到吗？").instruction, false);
  assert.equal(quickCommand("打开计算器，然后算一下这个月所有的开销加起来一共是多少钱，再把结果写进备忘录里面"), false);
  assert.equal(quickCommand("给大家画一个函数看看"), false);
});

test("quickVerdict sends the take as heard, unless the rewrite may fix a misheard word", () => {
  assert.deepEqual(quickVerdict("清空屏幕，再画一个函数。", { rewrite: true }), { instruction: true, reason: "a clear request", by: "local", text: "清空屏幕，再画一个函数。" });
  assert.equal(quickVerdict("打开 open sky", { rewrite: true }), null);
  assert.equal(quickVerdict("打开 Safari")?.instruction, true, "without the rewrite a Latin word is no reason to wait");
});

test("a few stray characters left after its own voice was cut are echo; a request left over is not", () => {
  assert.equal(echoResidue("好的，屏幕已经清空。好的文。", "好的文。"), true);
  assert.equal(echoResidue("屏幕已经清空，再画一个圆", "再画一个圆"), false);
  assert.equal(echoResidue("一样的话", "一样的话"), false);
});

test("a take that opens like a sentence's second half may continue a held take; a fresh request does not", () => {
  for (const t of ["然后把结果复制到备忘录", "接着打开 Safari", "and then save it"]) assert.ok(continues(t), t);
  for (const t of ["清空屏幕，再画一个函数。", "给我标注一下屏幕上的重点。", "再画一个圆"]) assert.ok(!continues(t), t);
});

test("a pause written as a full stop inside a short request does not hide it", () => {
  assert.equal(quickVerdict("在屏幕。上。画一个。正弦函数。")?.instruction, true);
  assert.ok(!commandLike("画的。还不错。线条也很顺。"));
  assert.ok(!quickCommand("大家看。它在。画图。"));
});

test("an action word that opens a comment or a description is no request (review 2026-12-26)", () => {
  for (const t of ["打开这个应用其实特别方便。", "搜索功能是最常用的一个。", "写代码的时候经常要用到。", "删除操作要特别小心。", "继续往下讲。",
    "再来看第二个例子。", "算是一个小小的突破吧。", "画一个函数图像，以前要好几分钟。", "设置里面可以改。", "Open source is really important here.",
    "Make sure you subscribe to the channel.", "Undo is always there."]) assert.ok(!commandLike(t), t);
  for (const t of ["好，清空屏幕", "停", "停下吧。", "Stop.", "open Notes and draw a circle"]) assert.ok(commandLike(t), t);
});
