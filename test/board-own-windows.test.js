// Text kept out from under OpenSkydive's own windows (own-windows.js; Windows v33, 2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { arrowTo } from "../src/point/arrow-tail.js";
import { dropOwnFrames, offOwnWindows, ownInPicture, ownRects, withoutOwnWords } from "../src/point/own-windows.js";
import { numberedLine } from "../src/point/numbered.js";
import { snapMarks } from "../src/point/snap-marks.js";
import { tidyItems } from "../src/point/tidy-items.js";

const windows = [
  { owner: "OpenSkydive", title: "OpenSkydive Command Bar", x: 340, y: 24, width: 600, height: 136, shows: true, cloak: 0 },
  { owner: "OpenSkydive", title: "O", x: 340, y: 24, width: 600, height: 136, shows: false, cloak: 0 },
  { owner: "msedge", title: "blank", x: 0, y: 0, width: 1269, height: 680, shows: true, cloak: 0 },
];

test("only OpenSkydive's visible windows count", () => {
  assert.deepEqual(ownRects(windows), [[340, 24, 940, 160]]);
  assert.deepEqual(ownRects(undefined), []);
});

test("a graph's formula label under the command bar moves to just below it", () => {
  const label = { item: 2, x: 744, y: 112, size: 18, lines: ["y = x²"] };
  const free = { item: 0, x: 808, y: 427, size: 18, lines: ["x"] };
  assert.deepEqual(offOwnWindows(ownRects(windows), [label, free]), [2]);
  assert.equal(label.y, 168);
  assert.equal(free.y, 427, "text clear of the bar stays");
});

test("a look without a window list moves nothing", () => {
  const t = { item: 0, x: 744, y: 112, size: 18, lines: ["y = x²"] };
  assert.deepEqual(offOwnWindows([], [t]), []);
  assert.equal(t.y, 112);
});

test("a rect round the command bar is dropped; a rect elsewhere stays (Windows v34 v3-2)", () => {
  const items = [{ type: "rect", x: 291, y: 52, w: 698, h: 116 }, { type: "rect", x: 100, y: 300, w: 200, h: 100 }];
  const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
  const paths = [{ item: 0, pts: box(291, 52, 698, 116) }, { item: 1, pts: box(100, 300, 200, 100) }];
  assert.deepEqual(dropOwnFrames(ownRects(windows), paths, items), [0]);
  assert.deepEqual(paths.map((p) => p.item), [1]);
});

// The bar shows what was just said, over the first lines of a page with line numbers (the ROG, 2026-12-26).
const look = { own: ownRects(windows), display: { x: 0, y: 0, width: 1280, height: 720 }, image: { width: 2560, height: 1440 } };
const line = (...t) => ({ text: t.map((w) => w[0]).join(" "), tokens: t.map(([w, x, y, n]) => [w, 2 * x, 2 * y, 2 * (n ?? w.length * 8), 28]) });
const page = [line(["1", 38, 48]), line(["const", 64, 46], ["total", 112, 46]), line(["2", 38, 70]), line(["if", 64, 68], ["(total>limit)", 90, 68], ["return", 202, 68], ["refuse(order)", 256, 68], ["已发送：给记得带水壶划线", 470, 62, 340]),
  line(["3", 38, 92]), line(["//", 64, 90], ["keep", 90, 90]), line(["4", 38, 114]), line(["for", 64, 112], ["Mars", 402, 114]), line(["5", 38, 136]), line(["await", 64, 134]), line(["记得带水壶", 270, 240])];

test("the words on the command bar are not the page's", () => {
  const seen = withoutOwnWords(page, look), all = seen.flatMap((l) => l.tokens.map((t) => t[0]));
  assert.ok(all.includes("refuse(order)") && all.includes("记得带水壶") && !all.includes("Mars") && !all.some((t) => t.startsWith("已发送")));
  assert.deepEqual(numberedLine("在屏幕上把第二行代码框出来", seen), { x: 128, y: 136, w: 592, h: 28 }, "line 2 ends where the bar begins");
  assert.equal(withoutOwnWords(page, { ...look, own: [] }), page);
});

test("an arrow to words that end at the bar comes from the other side", () => {
  const hit = { x: 128, y: 136, w: 592, h: 28 }, win = { x: 0, y: 0, w: 2538, h: 1330 }, print = withoutOwnWords(page, look).flatMap((l) => l.tokens.map(([, x, y, w, h]) => ({ x, y, w, h })));
  const a = arrowTo(hit, { tail: [900, 150], at: [720, 150], print, win, own: ownInPicture(look) });
  assert.ok(a.tail[0] < a.tip[0] && a.tail[0] >= 0 && Math.abs(a.tip[0] - 123) < 2, JSON.stringify(a));
});

test("a head drawn by hand goes with its line", () => {
  const { items } = tidyItems({ items: [{ type: "line", text: "记得带水壶", from: [249, 266], to: [289, 266], color: "red" }, { type: "polyline", points: [[289, 266], [279, 256], [289, 266], [279, 276]] }] }, { said: "在屏幕上画个箭头，指向写着记得带水壶的那条消息" });
  assert.deepEqual(items, [{ type: "arrow", text: "记得带水壶", from: [249, 266], to: [289, 266], color: "red" }]);
});

test("of the same sentence printed twice, the one on the row that was pointed at", () => {
  const ocr = [line(["旧胶水要先刮干净", 200, 217, 138], ["刮的时候顺着木纹走", 500, 217, 180]), line(["先把椅子倒过来", 200, 290, 200], ["旧胶水要先刮干净", 765, 290, 138])];
  const { items } = snapMarks([{ type: "arrow", text: "旧胶水要先刮干净", from: [1750, 450], to: [1630, 450] }], ocr);
  assert.ok(items[0].to[1] > 420 && items[0].to[1] < 480, JSON.stringify(items[0]));
});
