// What Windows takes of 2026-12-26 left wrong beside a question, in made-up words: brackets recognition never read, a unit
// with half the working in it, the planner's own line breaks (src/point/snap-bracket.js, data-items.js, set-line.js, track.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawChart } from "../src/point/chart.js";
import { choiceAnswers, choicesOf, unanswered } from "../src/point/choice-answer.js";
import { dataItem } from "../src/point/data-items.js";
import { mathText } from "../src/point/mathtext.js";
import { whole } from "../src/point/set-line.js";
import { inkPair, letterForCircles } from "../src/point/snap-bracket.js";
import { drawTrack } from "../src/point/track.js";

const row = (y, ...t) => ({ tokens: t.map(([s, x, w]) => [s, x, y, w, 26]) });
const PAGE = [row(330, ["7，", 72, 30], ["小球下落的距离是", 104, 220]), row(450, ["A.", 72, 28], ["12", 104, 26], ["m", 146, 26]), row(450, ["B.", 312, 24], ["巧", 344, 26], ["m", 386, 26]), row(512, ["C.", 72, 28], ["24", 104, 26], ["m", 146, 26])];
// Ink in cells of 10 px: marks are [column, first row, last row].
const inkOf = (...marks) => { const g = { cols: 128, rows: 72, cell: 10, ink: new Uint8Array(128 * 72) }; for (const [c, a, b] of marks) for (let r = a; r <= b; r++) g.ink[r * 128 + c] = 1; return g; };
const same = { fromX: (v) => v, fromY: (v) => v }, to = { toItem: (v) => v, toItemY: (v) => v, fromItem: (v) => v, fromItemY: (v) => v };
const WORK = (end) => ({ type: "text", text: `先求 3 秒\n再求 2 秒\n${end}` });

test("a pair of brackets nobody read is found by its ink, on its own row or at the line's end", () => {
  const lines = PAGE.slice(0, 1), at = inkPair(inkOf([9, 38, 40], [16, 38, 40]), lines, 312, 450);
  assert.deepEqual([at.x, at.y], [130, 395]);
  const end = inkPair(inkOf([34, 33, 35], [41, 33, 35]), lines, 312, 450);
  assert.ok(end && end.x > 350 && end.x < 410 && end.y === 343, JSON.stringify(end));
  assert.equal(inkPair(inkOf([9, 38, 40], [16, 38, 40], [22, 38, 40]), lines, 312, 450), null, "three marks are print");
  assert.equal(inkPair(inkOf([9, 38, 40]), lines, 312, 450), null);
});

test("the answer goes into those brackets, from the working's last value or a letter at a rough spot", () => {
  const grid = inkOf([9, 38, 40], [16, 38, 40]);
  for (const items of [[WORK("= 40 - 25 = 15 m")], [WORK("故选 B。")], [{ type: "text", text: "B", x: 380, y: 395 }, WORK("相减得到结果")]]) {
    const got = letterForCircles(choiceAnswers(items, PAGE, same), PAGE, grid, to).filter((it) => /^[A-H]$/.test(it.text ?? ""));
    assert.equal(got.length, 1, JSON.stringify(got));
    assert.ok(got[0].fixed && got[0].x > 100 && got[0].x < 160 && got[0].y > 370 && got[0].y < 400, JSON.stringify(got));
  }
  assert.equal(choicesOf(PAGE).find((c) => c.ch === "B").body, "15m");
  assert.match(unanswered([WORK("相减得到结果")], PAGE), /choice question/, "its number read with a comma");
});

test("a unit or a name that holds the rest of the working is cut", () => {
  const t = dataItem({ type: "track", dir: "down", name: "h (m)\\n\\Delta h", unit: "y = 20\\n\\Delta h = 25\\n", stops: [{ at: 0 }, { at: 20 }] }).item;
  assert.deepEqual([t.name, t.unit], ["h (m)", "m"]);
  assert.equal(dataItem({ type: "track", unit: "km/h", stops: [{ at: 0 }, { at: 20 }] }).item.unit, "km/h");
  assert.equal(dataItem({ type: "graph", xname: "t", xunit: "\\Omega", yname: "R", points: [[0, 1], [1, 2]] }).item.xAxis.text, "t (\\Omega)");
});

test("the planner's own line breaks inside a sentence or before a unit are undone, others stay", () => {
  assert.deepEqual(whole(["1. 自由落体是初速度为", "   0 的匀加速直线运动。", "h = 45", " m", "因此物体在这一秒内下落", "的距离是 25 m。", "故选 B。"]),
    ["1. 自由落体是初速度为 0 的匀加速直线运动。", "h = 45 m", "因此物体在这一秒内下落的距离是 25 m。", "故选 B。"]);
  const own = ["解题思路：", "做匀速直线运动，", "位移 x = vt", "先求出总的路程", "= 5 km", "答案 25", "B"];
  assert.deepEqual(whole(own), own);
});

test("escaped thin spaces and times signs between letters read as written by hand", () => {
  assert.equal(mathText("t = 4\\\\,\\\\mathrm{s}"), "t = 4 s");
  assert.equal(mathText("x = v0*t1 + 2*3"), "x = v0·t1 + 2×3");
  assert.equal(mathText("d = 20 m/s * 0.5 s, 400 / (2 * -5)"), "d = 20 m/s × 0.5 s, 400 / (2×-5)");
  assert.equal(mathText("**重点** a"), "**重点** a");
});

test("an upward path has its name over the arrow, clear of its highest place", () => {
  const t = dataItem({ type: "track", dir: "up", name: "h (m)", unit: "m", stops: [{ at: 0, label: "ground" }, { at: 25, label: "1 s" }, { at: 40, label: "2 s" }] }).item, room = { x: 0, y: 0, w: 400, h: 330 };
  const by = Object.fromEntries(drawTrack(t, room, { size: 20 }).texts.map((q) => [q.lines.join(" "), q]));
  assert.ok(by["h (m)"].y >= -1 && by["h (m)"].y + 26 <= by["2 s"].y + 1, JSON.stringify([by["h (m)"].y, by["2 s"].y]));
});

test("a line's name that no place is free for is left out, not written over the line", () => {
  const g = dataItem({ type: "graph", xname: "t/s", yname: "v", lines: [{ points: [[0, 20], [0.5, 20]], label: "a very long name of the first stretch" }, { points: [[0.5, 20], [4.5, 0]], label: "slowing" }] }).item;
  const said = drawChart(g, { x: 0, y: 0, w: 300, h: 260 }, { size: 18 }).texts.map((q) => q.lines.join(" "));
  assert.ok(said.includes("slowing") && !said.some((s) => s.startsWith("a very")), said.join("|"));
});
