// Working given as steps without places, headings of a figure, and a graph that is one bent line (macOS, 2026-12-27).
import { test } from "node:test";
import assert from "node:assert/strict";
import { textCorners } from "../src/point/board.js";
import { drawnByHand } from "../src/point/hand-drawn.js";
import { readLook } from "../src/point/look.js";
import { markScreen } from "../src/point/mark.js";
import { encodePng } from "../src/executor/native/png.js";

const W = 1600, H = 1000, SAID = "讲一下这道题，写出解题思路，并画出示意图";
const draw = async (items, state = { refused: 0, fixes: 0, said: SAID }) => {
  const data = Buffer.alloc(W * H * 4, 255), lines = [];
  for (let n = 0; n < 8; n++) {
    const y = 140 + n * 50;
    for (let j = y; j < y + 26; j++) for (let x = 60; x < 620; x++) if ((x * 3 + j) % 11 < 5) data.fill(20, (j * W + x) * 4, (j * W + x) * 4 + 3);
    lines.push({ text: `a printed row number ${n}`, tokens: [[`a printed row number ${n}`, 60, y, 560, 26]] });
  }
  const png = encodePng({ width: W, height: H, data }), take = async () => ({ display: { x: 0, y: 0, width: W, height: H }, dpi: 1, window: { id: 5, pid: 9, owner: "Page", title: "", x: 0, y: 0, width: W, height: H }, windows: [], png });
  const events = [], { look } = await readLook({ take, ocr: async () => lines, norm: "live" }); look.words();
  const r = await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, norm: "live", state });
  return { said: r.text ?? r, state, texts: (events.findLast((e) => e.board)?.board.texts ?? []).map((t) => ({ t: t.lines.join(" "), x: Math.min(...textCorners(t).map((p) => p[0])) })) };
};
const FALL = { type: "track", dir: "down", unit: "m", stops: [{ at: 0, label: "0s" }, { at: 20, label: "2s" }, { at: 45, label: "3s" }] };

test("steps without places beside a ring and a figure are the working, in the free area", async () => {
  const { texts } = await draw([{ type: "circle", text: "B.", x: 100, y: 300, color: "green" }, FALL, { text: "1. 前 3s 内下落的距离：\n h_3 = 5 × 9 = 45 m" }, { text: "2. 前 2s 内下落的距离：\n h_2 = 5 × 4 = 20 m" }, { text: "故选 B。" }, { text: "下落示意图" }]);
  for (const say of ["1. 前", "2. 前", "故选 B"]) assert.ok(texts.find((t) => t.t.startsWith(say))?.x > 620, `${say}: ${JSON.stringify(texts)}`);
  assert.ok(!texts.some((t) => t.t.includes("示意图")), "the figure's own name is not written");
});

test("the last line of a working that only announces the figure is left out, an answer to (1) stays", async () => {
  const text = (last) => ({ type: "text", x: 450, y: 200, text: `解题思路：\n1. h_3 = 5 × 9 = 45 m\n2. h_2 = 5 × 4 = 20 m\n${last}` });
  for (const last of ["下落示意图如下：", "\n下落过程示意图：", "v-t 图像如图所示："]) assert.ok(!(await draw([text(last), FALL])).texts.some((t) => /图/.test(t.t)), last);
  assert.ok((await draw([text("(1) 示意图如下："), FALL])).texts.some((t) => /图/.test(t.t)));
});

test("a graph that is one bent line without axes goes back a second time, then is said to be unfinished", async () => {
  const items = [{ type: "polyline", points: [[420, 700], [450, 700], [700, 800]] }, { type: "text", x: 420, y: 200, text: "解题思路：\n1. x1 = 20 * 0.5 = 10 m\n2. x2 = 20 * 4 / 2 = 40 m\n3. x = 10 + 40 = 50 m" }];
  const one = await draw(items), two = await draw(items, one.state), three = await draw(items, two.state);
  assert.match(one.said, /^error: nothing was drawn/);
  assert.match(two.said, /^error: nothing was drawn: your 3-point line/);
  assert.match(three.said, /not finished/);
  assert.equal(drawnByHand(items, { back: true, said: "在这里画一条线" }), "", "no graph was asked for");
});

test("names left over from a fall drawn by hand beside the same fall as data are not written again", async () => {
  const { texts } = await draw([FALL, { type: "text", x: 700, y: 200, text: "解题思路：\n1. h_3 = 5 × 9 = 45 m\n2. h_2 = 5 × 4 = 20 m\n3. 45 - 20 = 25 m" }, { text: "t=2s, h=20m", x: 700, y: 525 }, { text: "t=3s, h=45m", x: 700, y: 756 }]);
  assert.ok(texts.some((t) => t.t.includes("解题思路")) && !texts.some((t) => /t\s*=\s*[23]s, h/.test(t.t)), JSON.stringify(texts));
});
