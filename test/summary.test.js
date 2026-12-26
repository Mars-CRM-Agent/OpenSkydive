// One spoken line per stretch of work (founder 2026-12-24 19:34, v0.1.50: every run said "好的…" as it started and
// again in its answer, so five instructions made ten lines, most starting with 好的).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Summary, plainResult, asksUser, joinParts, SETTLE_MS, HUSH_MS } from "../src/agent/summary.js";

function harness() {
  const said = [], timers = [];
  let now = 0, busy = false;
  const s = new Summary((run, text) => said.push({ run, text }), {
    busy: () => busy, now: () => now,
    setTimer: (f, ms) => { const t = { f, ms, at: now + ms }; timers.push(t); return t; }, clearTimer: (t) => { if (t) t.cleared = true; },
  });
  const tick = (ms) => { now += ms; for (const t of timers.filter((x) => !x.cleared && !x.fired && x.at <= now)) { t.fired = true; t.f(); } };
  return { s, said, tick, setBusy: (b) => { busy = b; } };
}

test("answers lose their leading acknowledgement", () => {
  assert.equal(plainResult("好的，所有标注都已关闭。"), "所有标注都已关闭。");
  assert.equal(plainResult("好的，有什么需要再告诉我。"), "有什么需要再告诉我。");
  assert.equal(plainResult("好的。"), "");
  assert.equal(plainResult("Sure, the result is 42."), "the result is 42.");
  assert.equal(plainResult("好消息：已发送。"), "好消息：已发送。", "a word that only starts with 好 stays");
});

test("five instructions in a row are answered once, when the last is done", () => {
  const { s, said, tick, setBusy } = harness();
  const answers = ["好的，屏幕上目前没有我添加的标注。", "好的，所有标注都已关闭。", "好的，有什么需要再告诉我。", "明白，已记下。", "已为您关闭点击标注。"];
  answers.forEach((a, i) => {
    setBusy(true); tick(3000); // the next instruction arrives and runs
    setBusy(false);
    s.result(`r${i}`, a, { words: "关闭标注" });
    tick(SETTLE_MS - 500); // the next one comes before the stretch settles
  });
  assert.equal(said.length, 0);
  tick(SETTLE_MS);
  assert.equal(said.length, 1);
  assert.equal(said[0].run, "r4");
  assert.ok(!said[0].text.startsWith("好的"), said[0].text);
  assert.ok(said[0].text.endsWith("已为您关闭点击标注。"), said[0].text);
  assert.equal((said[0].text.match(/好的/g) ?? []).length, 0);
});

test("a stretch of bare acknowledgements says one 好的 at the end", () => {
  const { s, said, tick } = harness();
  s.result("a", "好的。", { words: "关闭标注" });
  s.result("b", "好的！", { words: "关闭标注" });
  tick(SETTLE_MS);
  assert.deepEqual(said.map((x) => x.text), ["好的，都办好了。"]);
});

test("nothing is said while a run is still working or the user is speaking", () => {
  const { s, said, tick, setBusy } = harness();
  s.result("a", "已打开计算器。", { words: "打开计算器" });
  setBusy(true);
  tick(SETTLE_MS * 4);
  assert.equal(said.length, 0, "a run started after it: wait for it");
  setBusy(false);
  s.heard();
  tick(SETTLE_MS);
  assert.equal(said.length, 0, "the user is speaking");
  tick(HUSH_MS);
  assert.equal(said.length, 1);
});

test("a failure or a question is said at once, with what was waiting", () => {
  const { s, said } = harness();
  s.result("a", "已打开备忘录。", { words: "打开备忘录" });
  s.result("b", "要删除哪一条笔记？", { words: "删除笔记" });
  assert.deepEqual(said.map((x) => x.text), ["已打开备忘录。要删除哪一条笔记？"]);
  s.result("c", "Error: 没有找到这个文件", { ok: false, words: "打开文件" });
  assert.equal(said.at(-1).text, "没有找到这个文件。");
  assert.ok(asksUser("请您手动登录后再告诉我"));
  assert.ok(!asksUser("已关闭语音反馈。"));
});

test("stopping drops what was waiting; a long stretch keeps its newest answers", () => {
  const { s, said, tick } = harness();
  s.result("a", "已打开计算器。");
  s.drop();
  tick(SETTLE_MS * 2);
  assert.equal(said.length, 0);
  const long = joinParts(Array.from({ length: 12 }, (_, i) => `第${i}件事已经完成了`), "zh-Hans");
  assert.ok(long.length <= 100 && long.endsWith("第11件事已经完成了。"), long);
  assert.equal(joinParts(["Opened Notes.", "Opened Notes."], "en"), "Opened Notes.");
});

test("an earlier answer that the last answer repeats is said once (ROG and test Mac, 2026-12-25)", () => {
  const kept = "12 乘以 8 是 96，加上 100 是 196，现在是 19:03。";
  const last = "12 乘以 8 是 96，加上 100 是 196；现在是 19:03；计算器已清零。";
  assert.equal(joinParts(["计算器已打开", kept, last], "zh-Hans"), `计算器已打开。${last}`);
  assert.equal(joinParts(["12 乘以 8 是 96。", last], "zh-Hans"), last);
  assert.equal(joinParts(["已清零。", "已清零。"], "zh-Hans"), "已清零。");
  assert.equal(joinParts(["12×8 等于 96；加上 100 等于 196；现在是 19:46。", "12×8 是 96，加上 100 是 196；现在是 19:46；计算器已清零。"], "zh-Hans"), "12×8 是 96，加上 100 是 196；现在是 19:46；计算器已清零。");
  assert.equal(joinParts(["12×8 是 96。", "现在是 19:46。"], "zh-Hans"), "12×8 是 96。现在是 19:46。");
});
