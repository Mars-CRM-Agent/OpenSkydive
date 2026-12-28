// An arrow's words stand past its tail, away from what it points at (src/point/board.js). At the head they covered
// the red balloon the arrow pointed to, and the run said it was marked (Windows 1280x720, 2026-12-28).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readLook } from "../src/point/look.js";
import { inkBox } from "../src/point/labels.js";
import { markScreen } from "../src/point/mark.js";
import { encodePng } from "../src/executor/native/png.js";

const W = 1600, H = 1000;
// A blank page; `rows` are printed lines in picture pixels [text, x, y, w, h], drawn as dark ink and read back by OCR.
async function draw(items, rows = []) {
  const data = Buffer.alloc(W * H * 4, 255);
  for (const [, x, y, w, h] of rows) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if ((i * 3 + j) % 11 < 5) data.fill(20, (j * W + i) * 4, (j * W + i) * 4 + 3);
  const png = encodePng({ width: W, height: H, data }), lines = rows.map(([t, x, y, w, h]) => ({ text: t, tokens: [[t, x, y, w, h]] }));
  const take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { id: 5, pid: 9, owner: "Page", title: "", x: 0, y: 0, width: W, height: H }, windows: [], png });
  const events = [], { look } = await readLook({ take, ocr: async () => lines, norm: "live" }); look.words();
  const state = { refused: 0, fixes: 0, said: "在屏幕上给图里的红色气球旁边标注几个字，这里要注意。" };
  const r = await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, norm: "live", state });
  const board = events.findLast((e) => e.board)?.board;
  assert.ok(board, String(r.text ?? r));
  const shaft = board.paths.find((p) => !p.closed && p.item === 0), words = board.texts.find((t) => t.lines.join("") === "这里要注意");
  assert.ok(shaft && words, "the arrow and its words were drawn");
  return { tail: shaft.pts[0], tip: shaft.pts.at(-1), box: inkBox(words) };
}
const dist = (p, b) => Math.hypot(Math.max(b.x0 - p[0], 0, p[0] - b.x1), Math.max(b.y0 - p[1], 0, p[1] - b.y1));
const inside = (b) => b.x0 >= 0 && b.y0 >= 0 && b.x1 <= W && b.y1 <= H;

for (const [name, from, to] of [["from the right", [560, 400], [490, 400]], ["from the left", [420, 400], [490, 400]], ["from above", [490, 300], [490, 380]], ["from below", [490, 500], [490, 420]]]) {
  test(`an arrow's words stand past its tail, ${name}`, async () => {
    const { tail, tip, box } = await draw([{ type: "arrow", from, to, label: "这里要注意", color: "red" }]);
    assert.ok(dist(tail, box) < dist(tip, box), "nearer the tail than the head");
    assert.ok(dist(tip, box) > 40, `clear of what it points at (${Math.round(dist(tip, box))} px)`);
    assert.ok(inside(box));
  });
}

test("an arrow at the edge of the screen keeps its words on the screen and off what it points at", async () => {
  const { tip, box } = await draw([{ type: "arrow", from: [998, 600], to: [930, 600], label: "这里要注意", color: "red" }]);
  assert.ok(inside(box), JSON.stringify(box));
  assert.ok(dist(tip, box) > 20, `clear of the head (${Math.round(dist(tip, box))} px)`);
});

test("past the tail on printed words, the arrow's words move off the print", async () => {
  const row = ["一行印好的说明文字，不能被盖住", 900, 380, 500, 30];
  const { tip, box } = await draw([{ type: "arrow", from: [560, 400], to: [490, 400], label: "这里要注意", color: "red" }], [row]);
  const print = { x0: row[1], y0: row[2], x1: row[1] + row[3], y1: row[2] + row[4] };
  assert.ok(box.x1 <= print.x0 || box.x0 >= print.x1 || box.y1 <= print.y0 || box.y0 >= print.y1, `off the print: ${JSON.stringify(box)}`);
  assert.ok(dist(tip, box) > 20);
});

test("with two arrows each keeps its own words past its tail", async () => {
  const data = Buffer.alloc(W * H * 4, 255), png = encodePng({ width: W, height: H, data });
  const take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { id: 5, pid: 9, owner: "Page", title: "", x: 0, y: 0, width: W, height: H }, windows: [], png });
  const events = [], { look } = await readLook({ take, ocr: async () => [], norm: "live" }); look.words();
  const items = [{ type: "arrow", from: [300, 300], to: [380, 300], label: "入口" }, { type: "arrow", from: [700, 600], to: [620, 600], label: "出口" }];
  await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, norm: "live", state: { refused: 0, fixes: 0, said: "画两个箭头" } });
  const b = events.findLast((e) => e.board)?.board;
  for (const [i, name] of [[0, "入口"], [1, "出口"]]) {
    const shaft = b.paths.find((p) => !p.closed && p.item === i).pts, box = inkBox(b.texts.find((t) => t.lines.join("") === name));
    assert.ok(dist(shaft[0], box) < dist(shaft.at(-1), box), `${name} by its tail`);
  }
});
