import assert from "node:assert/strict";
import test from "node:test";
import { seg } from "../src/point/hand-drawn.js";
import { drawStar, starOf, starSize } from "../src/point/star.js";

const working = { type: "text", text: "1. N = G\n2. F - f = ma\n3. a = 3 m/s²", x: 400, y: 400 };
const arrow = (to, more = {}) => ({ type: "arrow", from: [600, 600], to, ...more });
const four = [arrow([700, 600], { label: "F = 10 N" }), arrow([500, 600], { label: "f = 4 N" }), arrow([600, 500], { label: "N = 20 N" }), arrow([600, 700], { text: "G", label: "G = 20 N" })];

test("arrows from one spot, each with its name, are one figure, with the body and its name", () => {
  const out = starOf([working, ...four, { type: "rect", x: 580, y: 580, w: 40, h: 40 }, { text: "box", x: 595, y: 740 }]);
  assert.deepEqual(out.map((it) => it.type), ["text", "star"]);
  assert.deepEqual(out[1].arrows.map((a) => a.label), ["F = 10 N", "f = 4 N", "N = 20 N", "G = 20 N"]);
});

test("names written as texts of their own go to the nearest tip", () => {
  const bare = four.map(({ label, text, ...a }) => a), names = [["F", 705, 590], ["f", 470, 590], ["N", 610, 480], ["G", 610, 705]].map(([text, x, y]) => ({ type: "text", text, x, y }));
  assert.deepEqual(starOf([...bare, ...names, working]).find((it) => it.type === "star").arrows.map((a) => a.label), ["F", "f", "N", "G"]);
  assert.equal(starOf([...bare, ...names.slice(1), working]).some((it) => it.type === "star"), false, "an arrow without a name leaves the drawing as it is");
});

test("arrows on a picture of the page, or to three things, stay where they are", () => {
  assert.equal(starOf([working, ...four], { clear: () => false }).length, 5);
  assert.equal(starOf([working, arrow([700, 600], { label: "a" }), arrow([705, 610], { label: "b" }), arrow([500, 600], { label: "c" })]).length, 4);
  assert.equal(starOf(four).length, 4, "without working nothing is laid out");
});

test("the lengths follow the numbers, and every name stands in the room, off the arrows and the other names", () => {
  const s = starOf([working, ...four])[1], size = starSize(s, 16, 1), room = { x: 10, y: 20, w: size.w, h: size.h }, d = drawStar(s, room, { size: 16, k: 1 });
  const shaft = (i) => { const [a, b] = d.paths[1 + 2 * i].pts; return Math.hypot(b[0] - a[0], b[1] - a[1]); };
  assert.ok(Math.abs(shaft(0) / shaft(2) - 0.5) < 0.05, "10 N is half of 20 N");
  assert.equal(d.texts.length, 4);
  for (const p of d.paths) for (const [x, y] of p.pts) assert.ok(x >= room.x - 1 && x <= room.x + room.w + 1 && y >= room.y - 1 && y <= room.y + room.h + 1);
  for (const t of d.texts) assert.ok(t.x >= room.x - 1 && t.y >= room.y - 1);
});

test("two forces with numbers are to scale beside two without; one that holds another is as long", () => {
  const of = (labels) => { const s = starOf([working, ...four.map((a, i) => ({ ...a, text: undefined, label: labels[i] }))]).find((it) => it.type === "star"), z = starSize(s, 16, 1), d = drawStar(s, { x: 0, y: 0, w: z.w, h: z.h }, { size: 16, k: 1 }); return [0, 1, 2, 3].map((i) => { const [a, b] = d.paths[1 + 2 * i].pts; return Math.hypot(b[0] - a[0], b[1] - a[1]); }); };
  const [F, f, N, G] = of(["F=10N", "f=4N", "N", "G"]);
  assert.ok(Math.abs(f / F - 0.4) < 0.05 && Math.abs(N - G) < 1 && N < F);
  const [, , n, g] = of(["F=10N", "f=4N", "N", "G=20N"]);
  assert.ok(Math.abs(n - g) < 1, "N against G = 20 N");
});

test("a tip on the frame of the answer area leaves the figure the program's", () => {
  const clear = (x0, y0, x1, y1) => y1 < 695;
  assert.ok(starOf([working, ...four], { clear }).some((it) => it.type === "star"));
});

test("a polyline of two points is a line", () => assert.equal(seg({ type: "polyline", points: [[0, 0], [100, 0]] }, 3).dx, 100));

test("the body is a whole box: its last point is its first", () => {
  const s = starOf([working, ...four]).find((it) => it.type === "star"), z = starSize(s, 16, 1), box = drawStar(s, { x: 0, y: 0, w: z.maxW, h: z.maxH }, { size: 16, k: 1 }).paths[0].pts;
  assert.deepEqual([box.length, box[4]], [5, box[0]]);
});

const starIn = (items) => starOf(items).find((it) => it.type === "star"), ways = (s) => Object.fromEntries(s.arrows.map((a) => [a.label.slice(0, 1), a.v.map(Math.sign)]));
const at = (from, to, label) => ({ type: "arrow", from, to, label });

test("forces from the four sides of a wide box are all in the figure", () => {
  const s = starIn([working, { type: "rect", x: 600, y: 600, w: 100, h: 100 }, at([700, 650], [800, 650], "F=10N"), at([600, 650], [500, 650], "f=4N"), at([650, 600], [650, 500], "N"), at([650, 700], [650, 800], "G=20N")]);
  assert.deepEqual(ways(s), { F: [1, 0], f: [-1, 0], N: [0, -1], G: [0, 1] });
});

test("a short arrow is a force too, and lines of the picture are none", () => {
  const short = starIn([working, at([625, 577], [675, 577], "F=10N"), at([625, 577], [605, 577], "f=4N"), at([625, 577], [625, 527], "N"), at([625, 577], [625, 627], "G")]);
  assert.equal(short.arrows.length, 4);
  const box = [{ type: "rect", x: 696, y: 670, w: 60, h: 30 }, { type: "line", from: [726, 670], to: [726, 700] }, { type: "line", from: [620, 700], to: [830, 700] }];
  const out = starOf([working, ...box, at([756, 685], [806, 685], "F=10N"), at([696, 685], [646, 685], "f=4N"), at([726, 670], [726, 620], "N=20N"), at([726, 700], [726, 750], "G=20N")]);
  assert.deepEqual(out.map((it) => it.type), ["text", "star"], "the line down the box and the ground go with it");
});

test("weight points down: a figure drawn with heights counted upwards is turned over", () => {
  const up = [at([600, 600], [700, 600], "拉力 F=10N"), at([600, 600], [560, 600], "摩擦力 f=4N"), at([600, 600], [600, 500], "重力 G=20N"), at([600, 600], [600, 700], "支持力 N=20N")];
  assert.deepEqual(starIn([working, ...up]).arrows.map((a) => Math.sign(a.v[1]) + 0), [0, 0, 1, -1]);
  assert.deepEqual(ways(starIn([working, ...four])).G, [0, 1], "one drawn right stays");
});
