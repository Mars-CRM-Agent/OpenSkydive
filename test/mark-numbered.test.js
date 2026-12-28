// A line named by its number on a page that prints line numbers (src/point/numbered.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { numberedLine, saidLine } from "../src/point/numbered.js";
import { quotedItems } from "../src/point/quoted.js";

const CODE = ["const total = sum(items);", "if (total > limit) stop();", "// newest only", "save(order);", "log(order);", "done();"];
// The numbers are lines of their own, and a line of code is read in two parts, as the recognizer gives them.
const page = (skip = []) => [
  ...CODE.flatMap((_, i) => (skip.includes(i + 1) ? [] : [{ tokens: [[String(i + 1), 33, 112 + 24 * i, 12, 14]] }])),
  ...CODE.flatMap((s, i) => { const w = s.split(" "), at = (k) => 60 + 10 * w.slice(0, k).join(" ").length + (k ? 10 : 0), t = w.map((x, k) => [x, at(k), 110 + 24 * i, 10 * x.length, 18]); return [{ tokens: t.slice(0, 2) }, { tokens: t.slice(2) }].filter((l) => l.tokens.length); }),
];
const SAID = (s) => `在屏幕上${s}`, SECOND = { x: 60, y: 134, w: 260, h: 18 };

test("the line number a request names", () => {
  for (const [s, n] of [["给第二行代码画一条线", 2], ["把第 12 行框出来", 12], ["第二十三行", 23], ["第十行", 10], ["第一百零五行", 105], ["box line 7", 7], ["underline the third line", 3]]) assert.equal(saidLine(s), n, s);
  for (const s of ["把第二行到第五行框出来", "把第二段框出来", "画一条线", ""]) assert.equal(saidLine(s), null, s);
});

test("the numbers down the page say which line it is", () => {
  assert.deepEqual(numberedLine("把第二行框出来", page()), SECOND);
  assert.deepEqual(numberedLine("把第二行框出来", page([2])), SECOND, "a number the recognizer missed");
  assert.equal(numberedLine("把第九行框出来", page()), null);
  assert.equal(numberedLine("把第二行框出来", page().filter((l) => !/^\d+$/.test(l.tokens[0][0]))), null, "no numbers printed");
  const far = [...page(), { tokens: [["Chat", 900, 134, 40, 18]] }];
  assert.deepEqual(numberedLine("把第二行框出来", far), SECOND, "another pane is not the line");
});

test("one mark for a numbered line goes to that line, wherever the call put it", () => {
  const on = (items, said) => quotedItems(items, { said: SAID(said), lines: page() });
  const box = on([{ type: "rect", x: 20, y: 120, w: 640, h: 24 }], "把第二行代码框出来")[0];
  assert.ok(box.x < 60 && box.x > 45 && box.x + box.w > 320 && box.x + box.w < 335 && box.y < 134 && box.y > 128 && box.y + box.h < 158, JSON.stringify(box));
  const line = on([{ type: "underline", from: [60, 128], to: [500, 128] }], "给第二行代码下面画一条线")[0];
  assert.deepEqual([line.from, line.to], [[60, 152], [320, 152]]);
  const arrow = on([{ type: "arrow", from: [500, 131], to: [38, 131] }], "画个箭头指向第二行代码")[0];
  assert.deepEqual([arrow.to, arrow.from[1]], [[320, 143], 143]);
  const two = [{ type: "rect", x: 1, y: 1, w: 9, h: 9 }, { type: "arrow", from: [1, 1], to: [9, 9] }];
  assert.deepEqual(on(two, "标注第二行代码"), two, "several marks stand as they are");
  const below = [{ type: "rect", x: 60, y: 158, w: 90, h: 18 }];
  assert.deepEqual(on(below, "把第二行下面那一行框出来"), below, "the line below it is another line");
});

test("a note for a numbered line is level with it, in the words the user gave", () => {
  const note = (text, said) => quotedItems([{ text, x: 400, y: 300 }], { said: SAID(said), lines: page() })[0];
  const t = note("여기 주의하세요", "给第二行代码旁边标注几个字，这里要注意");
  assert.deepEqual([t.text, t.y, t.x > 330], ["这里要注意", 134, true]);
  assert.equal(note("注意这里", "给第二行代码旁边标注几个字，这里要注意").text, "注意这里", "the same words another way round stand");
  const two = quotedItems([{ text: "这里要注意", x: 400, y: 300 }], { said: SAID("给第二行代码旁边标注几个字，这里要注意"), lines: page() });
  assert.deepEqual([two.length, two[1].type, two[1].from[1] > 134], [2, "underline", true], "with the line it is about");
  assert.equal(note("여기 주의하세요", "给第二行代码旁边用韩文写上：这里要注意").text, "여기 주의하세요");
});
