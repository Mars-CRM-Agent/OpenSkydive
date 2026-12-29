// bench/voice-terse counts on rounds from the Windows retest of v0.1.61 (2026-12-27): own words garbled by the recognizer,
// own words steered into a run, a cut line, an English answer and an app named by its file name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CASES, count, selfWords } from "../bench/voice-terse/cases.js";

const task = (instruction, at, steers = [], tools = []) => ({ id: `r${at}`, instruction, at, steers, tools, ok: true, ms: 1000 });
const line = (text, at) => ({ run: "r", at, text });

test("own words heard with other characters count as self, the user's scripted words do not", () => {
  const said = [...CASES.speaker.say, ...CASES.speaker.heard];
  assert.equal(selfWords("地砖器一打开。在计算器里算一下，9乘以9。", ["计算器已打开。"], said), true);
  assert.equal(selfWords("寄存器已经0了。", ["计算器已打开。", "结果是 81。", "计算器已清零。"], said), true);
  assert.equal(selfWords("在计算器里算一下，9乘以9。", ["计算器已打开。"], said), false);
  assert.equal(selfWords("把计算器清零。", ["计算器已打开。", "结果是 81。"], said), false);
});

test("a steer of own words counts as self", () => {
  const r = count(CASES.speaker, { lines: [line("计算器已打开。", 1), line("结果是 81。", 2), line("计算器已清零。", 3)],
    tasks: [task("打开计算器。", 0), task("在计算器里算一下，9乘以9。", 1.5), task("把计算器清零。", 2.5, [{ text: "寄存器已经0了。", at: 4 }])] });
  assert.equal(r.self, 1);
});

test("cut lines, English answers and raw app names are counted; a cut fragment is no earlier result", () => {
  const open = count(CASES.open, { lines: [line("计算器已", 1)], tasks: [task("打开计算器。", 0)] });
  assert.equal(open.cut, 1);
  const voice = count(CASES.voice, { lines: [line("My voice is now different.", 1)], tasks: [task("把你的声音换成男生。", 0)] });
  assert.equal(voice.english, 1);
  const raw = count(CASES.speaker, { lines: [line("calculatorapp.exe 已 清零。", 1), line("Calculator 已打开。", 2)], tasks: [] });
  assert.deepEqual([raw.rawname, raw.english], [2, 0]);
  const five = count(CASES.five, { lines: [line("计算器已", 1), line("计算器已清零。", 2)], tasks: [] });
  assert.equal(five.repeats, 0);
  const cutByUser = count(CASES.interrupt, { lines: [line("计算器 应用 除了 做标准的加减", 1), line("结果是 42。", 2)], tasks: [] });
  assert.equal(cutByUser.cut, 0);
});
