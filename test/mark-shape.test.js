// Boxes and rings round a thing that is not print (src/point/shape-box.js), and names nobody asked for (quoted.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { encodePng } from "../src/executor/native/png.js";
import { quotedItems } from "../src/point/quoted.js";
import { readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";
import { relocateTexts } from "../src/point/place.js";
import { aroundShapes } from "../src/point/shape-box.js";

const W = 800, H = 500, SAID = "在屏幕上把红色气球框出来";
// A checked page with a red balloon: x 300-380, y 150-250.
const page = (paint = (x, y) => (((x >> 4) + (y >> 4)) % 2 ? [60, 120, 220] : [240, 210, 120])) => {
  const data = Buffer.alloc(W * H * 4, 255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set(((x - 340) / 40) ** 2 + ((y - 200) / 50) ** 2 <= 1 ? [210, 45, 45] : paint(x, y), (y * W + x) * 4);
  return { png: encodePng({ width: W, height: H, data }), image: { width: W, height: H }, windowImg: { x: 0, y: 0, w: W, h: H } };
};
const look = page(), fit = (it, o = {}) => aroundShapes([it], { look, words: [], said: SAID, ...o })[0];
const holds = (b, m = 0) => b.x <= 300 - m && b.y <= 150 - m && b.x + b.w >= 380 + m && b.y + b.h >= 250 + m;

test("a box that cuts through the thing takes the whole of it in", () => {
  const b = fit({ type: "rect", x: 295, y: 180, w: 95, h: 60 });
  assert.ok(holds(b, 3) && b.w < 110 && b.h < 125, JSON.stringify(b));
  const roomy = { type: "rect", x: 280, y: 130, w: 130, h: 160 };
  assert.deepEqual(fit(roomy), roomy, "one that holds it stands");
  const tight = fit({ type: "rect", x: 298, y: 150, w: 100, h: 130 });
  assert.ok(holds(tight, 3) && tight.x + tight.w === 398 && tight.y + tight.h === 280, "a side on its very edge moves off it, the others stay: " + JSON.stringify(tight));
});

test("a box given as one spot on the thing is drawn at once; one on nothing goes back for a picture", async () => {
  const take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { id: 5, pid: 9, owner: "Pictures", title: "", x: 0, y: 0, width: W, height: H }, png: look.png }), ocr = async () => [];
  const call = async (item) => {
    const { look: seen } = await readLook({ take, ocr }), events = [];
    const r = await markScreen({ args: { items: [item], label: "红色气球" }, emit: (e) => events.push(e), take, picture: { kind: "look", look: seen }, state: { refused: 0, fixes: 0, said: SAID } });
    return { text: r.text ?? r, path: events[0]?.board?.paths[0]?.pts };
  };
  const { text, path } = await call({ type: "box", x: 338, y: 205 }), xs = path?.map((p) => p[0]), ys = path?.map((p) => p[1]);
  assert.match(text, /^ok/);
  assert.ok(holds({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, 3), JSON.stringify(path));
  assert.match((await call({ type: "box", x: 700, y: 60 })).text, /was not found as printed/);
});

test("a ring without a radius, or too small, goes round it: on a 0-1000 grid as well", () => {
  for (const it of [{ type: "circle", x: 338, y: 205 }, { type: "circle", x: 330, y: 190, r: 12 }]) {
    const c = fit(it);
    assert.ok(c.rx > 40 && c.rx < 56 && c.ry > 50 && c.ry < 68 && Math.abs(c.x - 340) < 2 && Math.abs(c.y - 200) < 2, JSON.stringify(c));
  }
  const kx = 1000 / W, ky = 1000 / H, c = fit({ type: "circle", x: 338 * kx, y: 205 * ky }, { toX: (v) => v * kx, toY: (v) => v * ky, fromX: (v) => v / kx, fromY: (v) => v / ky });
  assert.ok(Math.abs(c.y / ky - 200) < 2 && c.ry / kx > 50 && c.ry / kx < 68, "both radii are in x units");
});

test("a shape on OpenSkydive's own window is not the thing", () => {
  const own = [{ x: 280, y: 130, w: 300, h: 140 }], ring = { type: "circle", x: 338, y: 205 }, note = { type: "text", text: "这里要注意", x: 338, y: 190, note: true };
  assert.deepEqual(fit(ring, { own }), ring);
  assert.deepEqual(aroundShapes([note], { look, words: [], said: "在屏幕上给红色气球旁边标注几个字，这里要注意", own }), [note]);
  assert.ok(fit(ring, { own: [{ x: 500, y: 20, w: 200, h: 60 }] }).rx > 40, "a window elsewhere changes nothing");
});

test("no shape, print in it, or another kind of request: the mark stays", () => {
  const cut = { type: "rect", x: 295, y: 180, w: 95, h: 60 };
  assert.deepEqual(fit({ type: "rect", x: 500, y: 300, w: 90, h: 70 }), { type: "rect", x: 500, y: 300, w: 90, h: 70 }, "one square of the pattern is not it");
  assert.deepEqual(fit(cut, { words: [{ tokens: [["Buy", 320, 190, 40, 16]] }] }), cut, "print is snap-marks.js's");
  assert.deepEqual(fit(cut, { said: "解这道题" }), cut);
  const noise = page((x, y) => [(x * 37 + y * 91) % 256, (x * 53) % 256, (y * 71) % 256]), far = { type: "circle", x: 600, y: 400, r: 20 };
  assert.deepEqual(aroundShapes([far], { look: noise, words: [], said: SAID })[0], far, "a photo has no one-colour shape");
});

test("a name on the mark is not written unless words were asked for", () => {
  const box = { type: "rect", x: 1, y: 1, w: 9, h: 9 }, name = { type: "text", text: "红色气球", beside: 0 };
  assert.deepEqual(quotedItems([box, name], { said: SAID }), [box]);
  assert.equal(quotedItems([box, name], { said: "在屏幕上框出气球，旁边写上它的名字：红色气球" }).length, 2);
  const note = "在屏幕上给红色气球旁边标注几个字，这里要注意", two = quotedItems([box, { type: "text", text: "这里要注意", x: 5, y: 5 }, { ...name, text: "红色气球标记" }], { said: note });
  assert.deepEqual(two.map((it) => it.text), [undefined, "这里要注意"]);
});

test("a ring where a box was asked for is a box round the same place, and the reverse", () => {
  const [b] = quotedItems([{ type: "circle", x: 340, y: 200, r: 30, color: "blue" }], { said: SAID, lines: [] });
  assert.deepEqual(b, { type: "rect", x: 310, y: 170, w: 60, h: 60, color: "blue" });
  const [c] = quotedItems([{ type: "rect", x: 300, y: 150, w: 80, h: 100 }], { said: "在屏幕上把红色气球圈出来", lines: [] });
  assert.deepEqual([c.type, c.x, c.y, c.rx, c.ry], ["circle", 340, 200, 40, 50]);
  const either = { type: "circle", x: 340, y: 200, r: 30 };
  assert.deepEqual(quotedItems([either], { said: "在屏幕上标注红色气球", lines: [] }), [either], "no kind asked for");
});

test("a lone note keeps off the thing it is about, on it or beside it", () => {
  const note = { type: "text", text: "这里要注意", note: true }, said = "在屏幕上给红色气球旁边标注几个字，这里要注意";
  const on = fit({ ...note, x: 330, y: 195 }, { said }), beside = fit({ ...note, x: 410, y: 195 }, { said }), away = { ...note, x: 640, y: 420 };
  assert.ok(on.x > 381 && on.x < 420 && on.y === 195, JSON.stringify(on));
  assert.deepEqual([beside.x, beside.y], [410, 195], "beside it is where it belongs");
  for (const it of [on, beside]) assert.ok(Math.abs(it.off.x - 300) < 3 && Math.abs(it.off.w - 81) < 4, JSON.stringify(it.off));
  assert.deepEqual(fit(away, { said }), away);
  // One flat colour without print is no free paper when the note is about it.
  const grid = { cols: 80, rows: 50, cell: 10, ink: new Uint8Array(4000).fill(1), bg: null }, areas = [{ x: 300, y: 150, w: 80, h: 100 }, { x: 0, y: 470, w: 800, h: 30 }];
  const box = () => ({ item: 0, kind: "text", x: 390, y: 195, w: 60, h: 12 }), page0 = { grid, empty: areas, display: { x: 0, y: 0, width: W, height: H }, image: { width: W, height: H } };
  const run = (o) => { const t = { item: 0, x: 390, y: 195, size: 9, lines: ["这里要注意"], color: "#0A84FF", ...o }; relocateTexts(page0, [t], [box()]); return t.y; };
  assert.ok(run({}) < 260 && run({ off: beside.off }) > 460);
});

test("an arrow to a thing comes from beside it, not across it; one that does already stands", () => {
  const across = { type: "arrow", from: [304, 230], to: [376, 180] }, arrow = (it, o) => fit(it, { said: "在屏幕上画个箭头，指向红色气球", ...o });
  const a = arrow(across), on = (p) => ((p[0] - 340) / 40) ** 2 + ((p[1] - 200) / 50) ** 2 < 0.8;
  assert.ok(!on(a.from) && !on(a.to) && a.from[0] > 420 && Math.abs(a.to[0] - 380) < 8, JSON.stringify(a));
  const fine = { type: "arrow", from: [460, 260], to: [372, 215] };
  assert.deepEqual(arrow(fine), fine);
  // The tip in the middle of the balloon stops at its edge; one drawn from the balloon outwards is turned round.
  const deep = arrow({ type: "arrow", from: [200, 200], to: [335, 200] });
  assert.ok(deep.to[0] > 290 && deep.to[0] < 301 && deep.from[0] === 200, JSON.stringify(deep));
  const named = arrow({ type: "arrow", from: [200, 200], to: [335, 200], text: "红色气球" }, { words: [{ tokens: [["别的内容", 20, 20, 80, 16]] }] });
  assert.deepEqual(named.to, deep.to, "words that are not on the page do not keep the tip inside");
  const out = { type: "arrow", from: [340, 149], to: [290, 149] }, turned = arrow(out);
  assert.ok(Math.hypot(turned.to[0] - 340, turned.to[1] - 200) < Math.hypot(turned.from[0] - 340, turned.from[1] - 200) && !on(turned.from), JSON.stringify(turned));
  assert.deepEqual(arrow(out, { said: "在屏幕上画个箭头，从红色气球指向左边" }), out);
  const bar = arrow(across, { own: [{ x: 390, y: 120, w: 300, h: 160 }] });
  assert.ok(bar.from[0] < 300, "not from behind OpenSkydive's own window: " + JSON.stringify(bar));
});

test("a line under a thing is level and as wide as the thing; one that already is stands", () => {
  const line = (from, to) => { const it = fit({ type: "line", from, to }, { said: "在屏幕上给红色气球下面画一条线" }); return [...it.from, ...it.to]; };
  assert.deepEqual(line([341, 252], [343, 330]), [300, 257, 381, 257], "drawn down the string");
  assert.deepEqual(line([325, 330], [355, 330]), [300, 330, 381, 330], "a stub below it keeps its height");
  assert.deepEqual(line([300, 260], [480, 260]).map(Math.round), [300, 260, 405, 260], "one twice as long, its middle beside the balloon, ends by it");
  assert.deepEqual(line([290, 270], [400, 270]), [290, 270, 400, 270]);
  assert.deepEqual(line([600, 300], [640, 300]), [600, 300, 640, 300], "nothing above it");
});

test("a note alone beside a thing brings the ring it is about, once", () => {
  const said = "在屏幕上给图里的红色气球旁边标注几个字，这里要注意", note = { type: "text", text: "这里要注意", x: 390, y: 200 };
  const draw = (items, words = said) => aroundShapes(quotedItems(items, { said: words, lines: [] }), { look, words: [], said: words });
  const [text, ring, ...more] = draw([{ type: "text", text: "这里要注意" }, note]);
  assert.deepEqual([text.text, text.x > 390, ring.type, more.length], ["这里要注意", true, "circle", 0]);
  assert.ok(Math.abs(ring.x - 340) < 2 && ring.rx > 40 && ring.x + ring.rx < text.x, JSON.stringify([ring, text]));
  assert.equal(draw([note], "在屏幕上给红色气球旁边写上它的名字").length, 1, "only words were asked for");
  const coveredLook = { ...look, over: [[375, 140, 700, 320]] };
  const [leftText] = aroundShapes(quotedItems([note], { said, lines: [] }), { look: coveredLook, words: [], said });
  assert.ok(leftText.x < 300, `note must move to clear left side when right side is covered: ${JSON.stringify(leftText)}`);
});

test("the words the user gave are written, not a question of the planner's; what they only describe is the planner's", () => {
  const write = (text, said) => quotedItems([{ type: "text", text, x: 5, y: 5 }], { said, lines: [] })[0].text, given = "在屏幕上给红色气球旁边标注几个字，这里要注意";
  assert.equal(write("这个气球是什么颜色的？", given), "这里要注意");
  assert.equal(write("注意这里", given), "注意这里");
  assert.equal(write("12月26日", "在屏幕上给红色气球旁边标注几个字，今天的日期"), "12月26日");
  const box = { type: "rect", x: 1, y: 1, w: 9, h: 9 };
  assert.deepEqual(quotedItems([box, { type: "text", text: "pointing at the red balloon", beside: 0 }], { said: SAID }), [box], "a label in another language nobody asked for");
  const arrow = { type: "arrow", from: [9, 9], to: [1, 1] }, said = "在屏幕上画个箭头，指向写着记得带水壶的那条消息";
  assert.equal(quotedItems([arrow, { type: "text", text: "指向“记得带水壶”的消息", beside: 0 }], { said, lines: [] }).length, 1, "the request said back");
  assert.equal(quotedItems([arrow, { type: "text", text: "别忘了出发前装满水", beside: 0 }], { said, lines: [] }).length, 2);
});
