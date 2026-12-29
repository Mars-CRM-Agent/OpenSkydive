// Marks on a screen wider than the look's 1600 px (Windows, 2560x1440, 2026-12-28): the words are read on the monitor at its
// own size, a mark whose named words were not found is drawn but not done, and an arrow given a box's size is that box.
import test from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../src/executor/native/png.js";
import { readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";

const W = 800, H = 500;
const blank = (w, h, paint = () => [255, 255, 255]) => {
  const data = Buffer.alloc(w * h * 4, 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4);
  return encodePng({ width: w, height: h, data });
};
const win = { id: 5, pid: 9, owner: "Edge", title: "练习页", x: 0, y: 0, width: W, height: H };

test("the words are read on the monitor at its own size and come back in the picture's pixels", async () => {
  const seen = [], take = async (o) => ({ display: { x: 0, y: 0, width: 1600, height: 1000 }, dpi: 1, window: win, png: blank(W, H), ...(o.full && { full: blank(1600, 1000) }) });
  const ocr = async (_file, w, h) => { seen.push([w, h]); return [{ text: "旧胶水", tokens: [["旧胶水", 400, 200, 120, 40]] }]; };
  const { look } = await readLook({ take, ocr });
  const lines = await look.words();
  assert.deepEqual(seen, [[1600, 1000]]);
  assert.deepEqual(lines[0].tokens[0], ["旧胶水", 200, 100, 60, 20]);
  const plain = await readLook({ take: async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: win, png: blank(W, H) }), ocr });
  assert.deepEqual((await plain.look.words())[0].tokens[0], ["旧胶水", 400, 200, 120, 40], "without a full picture nothing is scaled");
});

const said = "在屏幕上给旧胶水要先刮干净那句话下面画一条线";
const printed = [{ text: "先把椅子倒过来放在毯子上，用手检查每一处接口。", tokens: [["先把椅子倒过来放在毯子上，用手检查每一处接口。", 40, 100, 520, 18]] }];
const page = async (state, items, lines = printed) => {
  const take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: win, png: blank(W, H, (x, y) => (y >= 100 && y < 118 && x >= 40 && x < 560 && x % 3 ? [30, 30, 30] : [255, 255, 255])) });
  const { look } = await readLook({ take, ocr: async () => lines }), events = [];
  const r = await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, state });
  return { text: String(r.text ?? r), board: events.findLast((e) => e.board)?.board };
};

test("a mark whose named words were not found is drawn at its spot and not done", async () => {
  const state = { refused: 0, fixes: 0, said };
  assert.match((await page(state, [{ type: "underline", text: "旧胶水要先刮干净" }])).text, /was not found as printed/);
  const { text, board } = await page(state, [{ type: "underline", from: [40, 140], to: [300, 140] }]);
  assert.equal(board?.paths?.length > 0, true, "it is drawn");
  assert.match(text, /printed words named were not found on the screen, so it may be in the wrong place/);
  assert.ok(state.last.left.some((n) => /not found/.test(n)), "the run is not done (mark-run.js SERIOUS)");
});

test("words read late: a mark at a spot goes onto the nearest copy of them and is done", async () => {
  const state = { refused: 0, fixes: 0, said };
  assert.match((await page(state, [{ type: "underline", text: "旧胶水要先刮干净" }], [])).text, /was not found as printed/);
  const copy = (y) => ({ text: "旧胶水要先刮干净，不然新胶水粘不牢。", tokens: [["旧胶水要先刮干净，不然新胶水粘不牢。", 40, y, 360, 18]] });
  const { text, board } = await page(state, [{ type: "underline", from: [60, 236], to: [300, 236] }], [copy(100), copy(220), copy(340)]);
  assert.doesNotMatch(text, /not found on the screen/);
  const ys = board.paths[0].pts.map((p) => p[1]);
  assert.ok(Math.min(...ys) > 220 && Math.max(...ys) < 260, `under the copy at y 220: ${JSON.stringify(board.paths[0].pts)}`);
});

test("a mark at a spot is done when no named words went missing", async () => {
  const state = { refused: 0, fixes: 0, said: "在屏幕上第一行下面画一条线" };
  const { text } = await page(state, [{ type: "underline", from: [40, 120], to: [560, 120] }]);
  assert.doesNotMatch(text, /not found on the screen/);
});

test("an arrow given a box's x, y, w and h is the box that was asked for", async () => {
  const balloon = (x, y) => (((x - 340) / 40) ** 2 + ((y - 200) / 50) ** 2 <= 1 ? [210, 45, 45] : (((x >> 4) + (y >> 4)) % 2 ? [60, 120, 220] : [240, 210, 120]));
  const take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { ...win, owner: "Pictures" }, png: blank(W, H, balloon) });
  const { look } = await readLook({ take, ocr: async () => [] }), events = [];
  const r = await markScreen({ args: { items: [{ shape: "arrow", x: 296, y: 146, w: 88, h: 108 }] }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, state: { refused: 0, fixes: 0, said: "在屏幕上把图里的红色气球框出来" } });
  assert.match(String(r.text ?? r), /^ok/);
  const pts = events.findLast((e) => e.board).board.paths[0].pts, xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  assert.ok(pts.length >= 4 && Math.min(...xs) <= 300 && Math.max(...xs) >= 380 && Math.min(...ys) <= 150 && Math.max(...ys) >= 250, JSON.stringify(pts));
});

test("a mark on named words waits for words read slowly instead of drawing at the spot", async () => {
  const state = { refused: 0, fixes: 0, said }, line = { text: "旧胶水要先刮干净，不然新胶水粘不牢。", tokens: [["旧胶水要先刮干净，不然新胶水粘不牢。", 40, 220, 360, 18]] };
  const take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: win, png: blank(W, H, (x, y) => (y >= 220 && y < 238 && x >= 40 && x < 400 && x % 3 ? [30, 30, 30] : [255, 255, 255])) });
  const { look } = await readLook({ take, ocr: () => new Promise((r) => setTimeout(r, 3600, [line])) }), events = [];
  await markScreen({ args: { items: [{ type: "underline", from: [40, 200], to: [300, 200] }] }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, state });
  const ys = events.findLast((e) => e.board).board.paths[0].pts.map((p) => p[1]);
  assert.ok(Math.min(...ys) > 230 && Math.max(...ys) < 260, `under the sentence at y 220-238, not at the spot y 200: ${ys}`);
});
