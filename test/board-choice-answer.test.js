// What a live planner really sent for exercise pages on 2026-12-26, in made-up words: figures without a type, places given
// as times, a choice's own words as its answer (src/point/data-items.js, choice-answer.js, set-line.js, snap-bracket.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawChart } from "../src/point/chart.js";
import { bareAnswers, choiceAnswers, choicesOf, unanswered } from "../src/point/choice-answer.js";
import { dataItem } from "../src/point/data-items.js";
import { makeLegible } from "../src/point/legible.js";
import { mathText } from "../src/point/mathtext.js";
import { setLine } from "../src/point/set-line.js";
import { emptyBrackets, letterForCircles } from "../src/point/snap-bracket.js";
import { tidyItems } from "../src/point/tidy-items.js";
import { drawTrack } from "../src/point/track.js";
import { encodePng } from "../src/executor/native/png.js";

const row = (y, ...t) => ({ tokens: t.map(([s, x, w]) => [s, x, y, w, 30]) });
const PAGE = [row(300, ["7.", 60, 40], ["一个小球落下的距离是", 110, 300], ["（", 410, 30], ["）", 500, 30]), row(380, ["A.", 60, 40], ["12", 104, 36], ["m", 146, 24]), row(380, ["B.18", 330, 80], ["m", 416, 24]), row(440, ["C.", 60, 40], ["24", 104, 36], ["m", 146, 24]), row(440, ["D.", 330, 40], ["36", 374, 36], ["m", 416, 24])];
const same = { fromX: (v) => v, fromY: (v) => v }, to = { toItem: (v) => v, toItemY: (v) => v, fromItem: (v) => v, fromItemY: (v) => v };
const WORK = { type: "text", text: "先求 3 秒\\n再求 2 秒\\n相减得到结果" };
const letters = (items, lines = PAGE) => letterForCircles(choiceAnswers(items, lines, same), lines, null, to).filter((it) => it.type === "text" && /^[A-H]$/.test(it.text));

test("points with named axes are a graph also without a type, stops are a track; a plain polyline is not", () => {
  const points = [[0, 20], [0.5, 20], [4.5, 0]];
  assert.equal(dataItem({ xname: "t", xunit: "s", yname: "v", points }).item.type, "graph");
  assert.equal(tidyItems({ items: [{ xname: "t", yname: "v", points }] }).items[0].type, "graph");
  assert.equal(dataItem({ stops: [{ at: 0 }, { at: 5 }] }).item.type, "track");
  assert.equal(dataItem({ type: "polyline", points }), null);
  assert.equal(tidyItems({ items: [{ type: "text", text: "a", x: 1, y: 1 }, null] }).problems.length, 0);
});

test("places on the way given as times go back once, then they are an axis of time", () => {
  const fall = { type: "track", dir: "down", name: "t (s)", unit: "m", stops: [0, 1, 2, 3].map((at) => ({ at, label: String(at) })) };
  assert.match(dataItem(fall).problem, /times/);
  const again = dataItem(fall, 0, { again: true }).item;
  assert.deepEqual([again.dir, again.unit], ["right", "s"]);
  for (const name of ["高度 (m)", "下落距离", "top of the hill"]) assert.ok(dataItem({ ...fall, name }).item, name);
});

test("a number is no unit; heights without any unit show only their names", () => {
  assert.equal(dataItem({ type: "track", unit: 40, stops: [{ at: -3 }, { at: 5 }] }).item.unit, "");
  const t = dataItem({ type: "track", dir: "up", stops: [{ at: 0, label: "thrown" }, { at: 10, label: "highest" }] }).item;
  assert.deepEqual(drawTrack(t, { x: 0, y: 0, w: 400, h: 400 }).texts.map((q) => q.lines.join(" ")).sort(), ["highest", "thrown"]);
});

test("a stop whose name says its value with a plain hyphen has it once", () => {
  const t = dataItem({ type: "track", stops: [{ at: -3, label: "A(-3)" }, { at: 5, label: "B(5)" }] }).item;
  assert.deepEqual(drawTrack(t, { x: 0, y: 0, w: 500, h: 200 }).texts.map((q) => q.lines.join(" ")).sort(), ["A(-3)", "B(5)"]);
});

test("a mark on an axis named by its value is not written beside the axis's own number", () => {
  const g = dataItem({ type: "graph", points: [[0, 20], [0.5, 20], [4.5, 0]], xname: "t", yname: "v", xunit: "s", yunit: "m/s", marks: [{ x: 0, y: 20, label: "20" }, { x: 4.5, y: 0, label: "4.5 s" }, { x: 0.5, y: 20, label: "P" }] }).item;
  const said = drawChart(g, { x: 0, y: 0, w: 600, h: 400 }).texts.map((t) => t.lines.join(" "));
  assert.equal(said.filter((t) => t === "20").length, 1);
  assert.ok(!said.includes("4.5 s") && said.includes("4.5") && said.includes("P"), said.join("|"));
});

test("a choice's own words become its letter in the brackets", () => {
  assert.deepEqual(choicesOf(PAGE).map((c) => c.ch + c.body), ["A12m", "B18m", "C24m", "D36m"]);
  for (const it of [{ type: "text", text: "18 m", x: 420, y: 310 }, { type: "text", text: "18 m", q: "7" }, { type: "text", text: "B. 18 m", x: 430, y: 310 }]) {
    const got = letters([it, WORK]);
    assert.deepEqual(got.map((t) => t.text), ["B"], JSON.stringify(it));
    assert.ok(got[0].x > 430 && got[0].x < 490, "between the brackets");
  }
  assert.equal(choiceAnswers([{ type: "text", text: "18 m", x: 900, y: 310 }], PAGE, same)[0].text, "18 m", "far from the question it is a text");
  assert.equal(choiceAnswers([{ type: "text", text: "18 m", x: 420, y: 310 }], PAGE, { ...same, said: "在括号里写 18 m" })[0].text, "18 m", "the user's own words stay");
});

test("without brackets on the page the answer stays as it was given", () => {
  const items = choiceAnswers([{ type: "text", text: "18 m", x: 420, y: 310 }], PAGE.slice(1), same);
  assert.deepEqual(letterForCircles(items, PAGE.slice(1), null, to).map((it) => it.text), ["18 m"]);
});

test("a ring named by the whole choice goes round its label, and its letter is written once", () => {
  const items = choiceAnswers([{ type: "circle", text: "B. 18 m", x: 380, y: 395 }, { type: "text", text: "18 m", x: 420, y: 310 }, WORK], PAGE, same);
  assert.equal(items[0].text, "B.");
  assert.equal(letterForCircles(items, PAGE, null, to).filter((it) => it.text === "B").length, 1);
  assert.equal(tidyItems({ items: [{ circle: { label: "B.", x: 1, y: 2 } }] }).items.length, 1, "a ring's label B. is no note");
});

test("the answer the working ends with is written in the brackets when nothing else gives it", () => {
  for (const [end, want] of [["所以答案是 18 m。", "B"], ["故选 D", "D"], ["答：下落 24 m", "C"], ["用时 18 min", ""], ["所以高度是 118 m", ""]]) assert.equal(letters([{ type: "text", text: `先求 3 秒\n再求 2 秒\n${end}` }]).map((t) => t.text).join(""), want, end);
});

test("working for the page's one choice question without an answer goes back", () => {
  assert.match(unanswered([WORK], PAGE), /choice question/);
  assert.equal(unanswered([WORK], PAGE, { said: "讲思路，不要写答案" }), "");
  assert.equal(unanswered([WORK, { type: "text", text: "B", q: "7" }], PAGE), "");
  assert.equal(unanswered([WORK], [...PAGE, row(520, ["8.", 60, 40], ["另一道题", 110, 120])]), "", "with two questions the working may be for the other");
});

test("a closing bracket nobody read is found in the ink", () => {
  const cell = 10, cols = 80, rows = 60, ink = new Uint8Array(cols * rows);
  for (let r = 30; r < 33; r++) for (const c of [41, 42, 49, 50]) ink[r * cols + c] = 1;
  const line = row(300, ["是", 370, 30], ["（", 402, 30]);
  assert.equal(emptyBrackets([line], 430, 315, 200, { ink, cols, rows, cell }).x, 460);
  assert.equal(emptyBrackets([line, row(302, ["）", 478, 40])], 430, 315, 200).room, 91);
});

test("a line with a formula breaks after a comma, before the formula or before an equals sign", () => {
  assert.deepEqual(setLine("1. 匀速，t=10min, s=2km", 1, 9).lines, ["1. 匀速，", "t=10min, s=2km"]);
  assert.deepEqual(setLine("4. 利用公式 v = v0 − gt 计算任意时刻的速度。", 1, 12).lines, ["4. 利用公式", "v = v0 − gt", "计算任意时刻的速度。"]);
  assert.deepEqual(setLine("4. 距离: h = 1/2 × 10 × 3² = 45m", 1, 14).lines[0], "4. 距离:");
  assert.deepEqual(setLine("4. AC的长 = |1 − (−3)| = 4", 1, 9).lines[0], "4. AC的长");
  assert.deepEqual(setLine("根据牛顿第二定律 F合 = ma，", 1, 11).lines, ["根据牛顿第二定律", "F合 = ma，"]);
  assert.deepEqual(setLine("根据牛顿第二定律求出木箱的加速度为 a = 3", 1, 7.4).lines.slice(0, 2), ["根据牛顿第二", "定律求出木箱的"], "full rows, no word broken");
});

test("white asked for on a white page is the usual blue, on a dark page it stays white", () => {
  for (const [paper, want] of [[255, /^#0[0-9A-F]{5}$/], [20, /^#FFFFFF$/]]) {
    const png = encodePng({ width: 40, height: 40, data: Buffer.alloc(40 * 40 * 4, paper) }), text = { x: 5, y: 5, lines: ["ab"], size: 10, color: "#FFFFFF", item: 0 };
    makeLegible({ png, dpi: 1, display: { x: 0, y: 0, width: 40, height: 40 } }, [], [text]);
    assert.match(text.color, want);
  }
});

test("a ring for a choice printed once goes where that choice is printed, wherever the planner put it", () => {
  const inPicture = { ...same, toX: (v) => v, toY: (v) => v }, b = choicesOf(PAGE).find((c) => c.ch === "B");
  const ring = choiceAnswers([WORK, { type: "circle", text: "B.", x: 60, y: 700 }], PAGE, inPicture).find((it) => it.type === "circle");
  assert.deepEqual([ring.x, ring.y], [b.x, b.y]);
});

test("a choice's letter in LaTeX or Markdown is the letter; other marked-up text stays", () => {
  const bare = (text) => bareAnswers([{ type: "text", text }])[0].text;
  for (const s of ["\\textbf{B}", "\\\\textbf{B}", "$B$", "**B**", "$\\mathbf{B}$", "\\(\\text{B}\\)"]) assert.equal(bare(s), "B", s);
  for (const s of ["B", "B. 15 m", "\\textbf{15 m}", "\\Delta h", "$x$", "\\frac{1}{2}"]) assert.equal(bare(s), s);
  assert.equal(mathText("= \\textbf{15 m}"), "= 15 m");
});

test("a right choice named without its value is the one with the last worked-out value", () => {
  const work = (end) => ({ type: "text", text: `h = 40 m\n上升距离 Δh = 30 − 12 m\n= 18 m\n${end}` });
  const got = (w, ring) => { const [t, c] = choiceAnswers([w, ring], PAGE, same); return [t.text.split("\n").at(-1), c.text]; };
  assert.deepEqual(got(work("因此，正确选项为A。"), { type: "circle", text: "A.", x: 60, y: 380 }), ["因此，正确选项为B。", "B."]);
  assert.deepEqual(got(work("故选 B。"), { type: "circle", text: "B.", x: 330, y: 380 }), ["故选 B。", "B."]);
  assert.deepEqual(bareAnswers([{ type: "text", text: "7. B. 18 m" }])[0], { type: "text", text: "B. 18 m", q: "7" });
});

test("a line of no words under the empty brackets is not drawn; one under a choice, with a note or asked for stays", () => {
  const line = (x, y, more) => ({ type: "underline", from: [x - 40, y], to: [x + 40, y], ...more });
  const kinds = (list, said = "") => choiceAnswers(list, PAGE, { ...same, said }).map((it) => it.type);
  assert.ok(!kinds([line(470, 335), WORK]).includes("underline"));
  assert.ok(!kinds([{ type: "underline", x: 470, y: 335 }, WORK]).includes("underline"));
  assert.ok(kinds([line(470, 335), WORK], "在括号下面画下划线").includes("underline"));
  assert.ok(kinds([line(470, 335)]).includes("underline"), "no working: it may be all that was asked for");
  assert.ok(kinds([line(470, 335), { type: "text", text: "填这里", beside: 0 }, WORK]).includes("underline"));
  const alone = choiceAnswers([line(470, 335), { ...WORK, beside: 0 }, { type: "track", stops: [], beside: 0 }], PAGE, same);
  assert.deepEqual(alone.slice(0, 2).map((it) => [it.type, it.beside]), [["text", undefined], ["track", undefined]], "working without a place is no note of the line");
  assert.ok(kinds([line(200, 335), WORK]).includes("underline"), "under the question's words");
});

test("a letter that goes to the brackets leaves the notes beside their own marks", () => {
  const items = [{ type: "text", text: "B", choice: { x: 377, y: 426 }, was: { type: "text", text: "B", x: 83, y: 397 } }, { type: "track", stops: [] }, { type: "arrow", from: [700, 105], to: [700, 32] }, { type: "text", text: "25 m", beside: 2 }];
  const lines = [{ tokens: [["B", 0, 0, 1, 1]] }], out = letterForCircles([...items, { type: "text", text: "B", x: 1, y: 1 }], lines, null, to);
  assert.equal(out[out.find((it) => it.beside != null).beside].type, "arrow");
});

test("one choice written and another ringed: both become the one the working ends with", () => {
  const work = (end) => ({ type: "text", text: `h = 40 m\nΔh = 30 − 12 = 18 m\n${end}` }), both = [{ type: "text", text: "B", x: 420, y: 310 }, { type: "circle", text: "C.", x: 60, y: 440 }];
  const got = (end, said = "") => choiceAnswers([...both, work(end)], PAGE, { ...same, said }).filter((it) => /^[A-H]\.?$/.test(it.text)).map((it) => it.text[0]);
  assert.deepEqual([...new Set(got("答案是 18 m，选 B。"))], ["B"]);
  assert.ok(got("选 B、C。").includes("C"), "two answers stay two");
  assert.ok(got("答案是 18 m，选 B。", "圈出错误的选项").includes("C"), "a wrong choice asked for stays ringed");
});

test("pairs named v-t are that graph, and a name of one letter is a track", () => {
  const points = [[0, 20], [0.5, 20], [4.5, 0]], g = dataItem({ type: "track", unit: "s", name: "v-t 图像", points }).item;
  assert.deepEqual([g.type, g.xAxis.text, g.yAxis.name], ["graph", "t (s)", "v"]);
  assert.notEqual(dataItem({ type: "track", name: "s", points }, 0, { again: true }).item?.type, "graph");
});
