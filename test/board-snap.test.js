// Circles and underlines onto the printed words (src/point/snap.js): the planner's coordinates are often a word
// off; the look's text recognition says where each word is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findText, snapItems } from "../src/point/snap.js";

// Two printed lines, boxes in picture pixels: [text, x, y, w, h].
const lines = [
  { text: "June, the work left them exhausted, but the tomatoes", tokens: [["June,", 100, 200, 40, 18], ["the", 146, 200, 24, 18], ["work", 176, 200, 36, 18], ["left", 218, 200, 28, 18], ["them", 252, 200, 38, 18], ["exhausted,", 296, 200, 80, 18], ["but", 382, 200, 26, 18], ["the", 414, 200, 24, 18], ["tomatoes", 444, 200, 66, 18]] },
  { text: "The garden taught us that patience is", tokens: [["The", 100, 240, 30, 18], ["garden", 136, 240, 52, 18], ["taught", 194, 240, 50, 18], ["us", 250, 240, 18, 18], ["that", 274, 240, 32, 18], ["patience", 312, 240, 64, 18], ["is", 382, 240, 14, 18]] },
  { text: "thing in growing food.", tokens: [["thing", 100, 270, 40, 18], ["in", 146, 270, 14, 18], ["growing", 166, 270, 56, 18], ["food.", 228, 270, 38, 18]] },
  { text: "7. 下列计算正确的是", tokens: [["7.", 100, 320, 14, 18], ["下", 120, 320, 18, 18], ["列", 140, 320, 18, 18]] },
  { text: "C. a6 ÷ a2 = a4", tokens: [["C.", 120, 360, 18, 18], ["a6", 146, 360, 20, 18], ["÷", 172, 360, 12, 18]] },
];

test("text is found across tokens, punctuation and wrapped lines", () => {
  assert.equal(findText(lines, "exhausted").length, 1);
  assert.deepEqual(findText(lines, "exhausted")[0].lines[0].map((t) => t[0]), ["exhausted,"]);
  const wrapped = findText(lines, "patience is thing in growing food");
  assert.equal(wrapped[0].lines.length, 2);
  assert.equal(findText(lines, "下列").length, 1);
  assert.equal(findText(lines, "nowhere").length, 0);
});

test("a circle with text goes round that word, even a word off", () => {
  const { items, snapped } = snapItems([{ type: "circle", x: 300, y: 209, r: 30, text: "exhausted" }], lines);
  assert.deepEqual(snapped, [1]);
  assert.equal(items[0].x, 336); assert.equal(items[0].y, 209);
  assert.ok(items[0].rx > 40 && items[0].rx < 52 && items[0].r === undefined);
});

test("a small circle without text goes round the word next to its centre; one far from words stays", () => {
  // Round "C." (120-138), its right side short of a6 at 146 by more than the ring's stroke.
  const c = snapItems([{ type: "circle", x: 116, y: 371, r: 14 }], lines).items[0];
  assert.ok(Math.abs(c.x - 128.3) < 1 && c.x + c.rx < 144, `${c.x} ± ${c.rx}`);
  const far = { type: "circle", x: 900, y: 900, r: 20 };
  assert.deepEqual(snapItems([far], lines).items[0], far);
  const onAxes = { type: "circle", on: "axes", x: 1, y: 2, r: 1 };
  assert.deepEqual(snapItems([onAxes], lines).items[0], onAxes);
});

test("an underline goes under its line of print, or under each line its text spans", () => {
  const drawn = snapItems([{ type: "underline", from: [98, 250], to: [400, 250] }], lines).items[0];
  const near = (p, q) => assert.ok(Math.abs(p[0] - q[0]) < 0.5 && Math.abs(p[1] - q[1]) < 0.5, `${p} vs ${q}`);
  near(drawn.from, [100, 260]); near(drawn.to, [396, 260]);
  const wrapped = snapItems([{ type: "underline", from: [100, 255], to: [400, 255], text: "The garden taught us that patience is thing in growing food." }], lines).items[0];
  assert.equal(wrapped.segments.length, 2);
  near(wrapped.segments[1][0], [100, 290]); near(wrapped.segments[1][1], [266, 290]);
});

test("the 0-1000 grid of the hosted models converts both ways", () => {
  const k = 1000 / 1600;
  const { items } = snapItems([{ type: "circle", x: 300 * k, y: 209 * (1000 / 1000), r: 30 * k, text: "exhausted" }], lines,
    { toItem: (v) => v * k, toItemY: (v) => v, fromItem: (v) => v / k, fromItemY: (v) => v });
  assert.equal(Math.round(items[0].x / k), 336);
});

test("with text and no coordinates, a circle or underline is drawn where the text is printed", () => {
  const { items, snapped } = snapItems([{ type: "circle", text: "exhausted" }, { type: "underline", text: "The garden taught" }, { type: "circle", text: "nowhere" }], lines);
  assert.deepEqual(snapped, [1, 2]);
  assert.equal(items[0].x, 336);
  assert.equal(items[1].from[0], 100); assert.equal(items[1].to[0], 244);
  assert.deepEqual(items[2], { type: "circle", text: "nowhere" }); // left for the board to name
});

test("a sentence the planner filled in is found by its first and last words", () => {
  const hit = findText(lines, "The garden taught us that patience is the most important thing in growing food.");
  assert.equal(hit.length, 1);
  assert.deepEqual(hit[0].lines.map((l) => [l[0][0], l.at(-1)[0]]), [["The", "is"], ["thing", "food."]]);
});

test("an option letter goes round the option, not the same letter inside a longer printed word", () => {
  const page = [
    { text: "与 y 轴交于点B，O 为坐标原点", tokens: [["点", 300, 100, 18, 18], ["B，O", 318, 100, 30, 18]] },
    { text: "B. 去掉点 (1, 2) 的直线", tokens: [["B.", 600, 200, 18, 18], ["去", 624, 200, 18, 18]] },
  ];
  const { items } = snapItems([{ type: "circle", text: "B" }], page);
  // Round "B." (600-618), its right side short of 去 at 624.
  assert.ok(items[0].x - items[0].rx <= 600 && items[0].x + items[0].rx >= 618 && items[0].x + items[0].rx < 624, `${items[0].x} ± ${items[0].rx}`);
});

test("a choice letter prefers the printed option label when a recognizer splits words into letters (Windows)", () => {
  const page = [
    { text: "交 于 点 B ， O", tokens: [["点", 300, 100, 18, 18], ["B", 318, 100, 12, 18], ["，", 330, 100, 8, 18]] },
    { text: "（ 1 ） 求 点 A 、 B 的 坐 标", tokens: [["、", 340, 140, 10, 18], ["B", 352, 140, 12, 18]] },
    { text: "B. 去 掉 点", tokens: [["B.", 600, 200, 18, 18], ["去", 624, 200, 18, 18]] },
  ];
  assert.ok(Math.abs(snapItems([{ type: "circle", text: "B" }], page).items[0].x - 609) <= 2);
  assert.equal(findText(page, "B").filter((h) => h.lines[0][0][0] === "、").length, 0);
});

test("an underline drawn across a line that a blank splits in two goes under both pieces, and not under the next word", () => {
  const page = [
    { text: "The garden taught us that patience is", tokens: [["The", 100, 240, 30, 18], ["garden", 136, 240, 52, 18], ["is", 382, 240, 14, 18]] },
    { text: "(important) thing in growing", tokens: [["(important)", 500, 240, 80, 18], ["thing", 586, 240, 40, 18], ["growing", 660, 240, 56, 18]] },
    { text: "food. Now the whole school", tokens: [["food.", 100, 270, 38, 18], ["Now", 144, 270, 32, 18]] },
  ];
  const [a, b] = snapItems([{ type: "underline", from: [98, 252], to: [720, 252] }, { type: "underline", from: [98, 282], to: [140, 282] }], page).items;
  assert.equal(a.from[0], 100); assert.equal(a.to[0], 716);
  assert.equal(b.to[0], 138, "stops after food.");
});

test("a choice letter never goes round the same letter inside a question; with no label found the circle stays put", () => {
  // Windows read the option "B." as "&": only the question's B (求点 A、B 的坐标) is left.
  const page = [
    { text: "（1）求点 A 、 B 的坐标", tokens: [["求", 300, 220, 18, 18], ["A", 340, 220, 12, 18], ["、", 352, 220, 10, 18], ["B", 364, 220, 12, 18]] },
    { text: "& 去掉点 (1, 2)", tokens: [["&", 600, 300, 14, 18], ["去", 620, 300, 18, 18]] },
  ];
  const at = { type: "circle", x: 606, y: 309, r: 12, text: "B." };
  assert.deepEqual(snapItems([at], page).items[0], at, "kept at the planner's spot");
  assert.deepEqual(snapItems([{ type: "circle", text: "B" }], page).items[0], { type: "circle", text: "B" }, "not found: left for the planner to place");
  assert.ok(Math.abs(snapItems([{ type: "circle", x: 368, y: 229, r: 12, text: "B" }], page).items[0].x - 370) <= 3, "a bare letter right at the spot is fine");
});

test("a circle beside a choice label read together with its choice goes round the label", () => {
  const page = [{ text: "B. 去掉点 (1, 2) 的直线 y = x + 1", tokens: [["B. 去掉点 (1, 2) 的直线 y = x + 1", 600, 300, 300, 20]] }];
  const it = snapItems([{ type: "circle", x: 575, y: 310, r: 16 }], page).items[0];
  assert.ok(it.x > 600 && it.x < 625 && Math.abs(it.y - 310) < 2, `round "B.": ${it.x},${it.y}`);
});

test("a choice letter written as the answer goes into its question's empty brackets", () => {
  const page = [
    { text: "2. 函数的图像是（ ）", tokens: [["2. 函数的图像是（", 300, 300, 160, 20], ["）", 500, 300, 20, 20]] },
    { text: "A. 直线 y = x + 1", tokens: [["A. 直线 y = x + 1", 320, 340, 140, 20]] },
  ];
  const it = snapItems([{ type: "text", x: 420, y: 330, text: "B", size: 16 }], page).items[0];
  // The pair's inside runs from 460 to 500: the letter (about 10 px wide) sits in the middle, level with the line.
  assert.ok(Math.abs(it.x + 16 * 0.3 - 480) < 1 && Math.abs(it.y + 16 * 0.6 - 310) < 1, `in the brackets: ${it.x},${it.y}`);
  assert.deepEqual(snapItems([{ type: "text", x: 900, y: 900, text: "B" }], page).items[0], { type: "text", x: 900, y: 900, text: "B" }, "far away: left");
});

test("an empty bracket pair read as one piece still takes the choice letter", () => {
  const page = [{ text: "图像是（）", tokens: [["是", 869, 384, 24, 26], ["（）", 894, 384, 57, 26]] }];
  const it = snapItems([{ type: "text", x: 1000, y: 430, text: "B", size: 16 }], page).items[0];
  assert.ok(Math.abs(it.x + it.size * 0.34 - 922.5) < 1 && Math.abs(it.y + it.size * 0.6 - 397) < 1, `in the pair: ${it.x},${it.y}`);
});

test("an opening bracket with its closing one unread still takes the choice letter", () => {
  const page = [{ text: "正确的是（", tokens: [["正", 300, 300, 20, 20], ["确", 320, 300, 20, 20], ["的", 340, 300, 20, 20], ["是", 360, 300, 20, 20], ["（", 380, 300, 20, 20]] }];
  const it = snapItems([{ type: "text", x: 380, y: 270, text: "C", size: 16 }], page).items[0];
  assert.ok(Math.abs(it.x + 16 * 0.3 - 420) < 1 && Math.abs(it.y + 16 * 0.6 - 310) < 1, `after the bracket: ${it.x},${it.y}`);
});

test("a choice label read together with its choice is still the option a letter circle goes round", () => {
  const page = [
    { text: "A.a2•a3=ao", tokens: [["A.a2•a3=ao", 705, 686, 121, 17]] },
    { text: "C.ao + a=as", tokens: [["C.ao", 705, 721, 51, 17], ["+", 754, 721, 25, 17], ["a=as", 777, 721, 60, 17]] },
  ];
  const it = snapItems([{ type: "circle", x: 690, y: 740, text: "C." }], page).items[0];
  // Round "C." (a letter and a stop, about 0.85 em: 705-719.5, not its share of the piece, which ran the ring over
  // a⁶ on the Mac, m25), lopsided: its choice "ao" starts right after it.
  assert.ok(it.x - it.rx <= 705 && it.x + it.rx >= 719 && it.x + it.rx <= 724 && Math.abs(it.y - 729.5) < 1, `round "C.": ${it.x} ± ${it.rx}, ${it.y}`);
});

test("words recognition misread are still found, in order, across lines", () => {
  const page = [
    { text: "The garden taught us that pahence IS", tokens: [["The", 100, 400, 30, 16], ["garden", 134, 400, 50, 16], ["taught", 188, 400, 48, 16], ["us", 240, 400, 16, 16], ["that", 260, 400, 30, 16], ["pahence", 294, 400, 56, 16], ["IS", 354, 400, 14, 16]] },
    { text: "thing in growing food. Now the", tokens: [["thing", 100, 436, 40, 16], ["in", 144, 436, 14, 16], ["growing", 162, 436, 56, 16], ["food.", 222, 436, 38, 16], ["Now", 264, 436, 30, 16], ["the", 298, 436, 24, 16]] },
  ];
  const [u] = snapItems([{ type: "underline", text: "The garden taught us that patience is" }], page).items;
  assert.deepEqual([u.from[0], u.to[0]], [100, 368], "the whole first line");
  const [v] = snapItems([{ type: "underline", text: "thing in growing food." }], page).items;
  assert.equal(v.to[0], 260, "stops after food., not at Now");
});

test("an underline goes under the printing of its words that it was drawn under", () => {
  const row = (x, y) => ({ tokens: [["旧胶水要先刮干净", x, y, 128, 18]] }), ocr = [row(400, 100), row(10, 122), row(300, 144)];
  const at = (from, to) => snapItems([{ type: "underline", text: "旧胶水要先刮干净", from, to }], ocr).items[0].from;
  assert.ok(at([12, 141], [130, 141])[1] < 146 && at([12, 141], [130, 141])[0] === 10, "its foot is nearer than the next row's top");
  assert.equal(at([398, 120], [520, 120])[0], 400);
  assert.equal(at([298, 160], [420, 160])[0], 300);
});
