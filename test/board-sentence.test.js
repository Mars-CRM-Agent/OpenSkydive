// A sentence underlined whole (src/point/snap-sentence.js): the English page of Windows v18 (2026-12-25), where
// recognition read "growing" as two pieces and the planner underlined the main idea as one line, or as two items.
import { test } from "node:test";
import assert from "node:assert/strict";
import { snapItems } from "../src/point/snap.js";
import { findApprox } from "../src/point/snap-sentence.js";
import { buildBoard, spaceOf } from "../src/point/board.js";

// The passage's last rows as Windows recognition returns them: a blank splits the first row in two pieces.
const page = [
  { text: "big than we expected.", tokens: [["(big)", 100, 360, 40, 16], ["than", 146, 360, 32, 16], ["we", 182, 360, 18, 16], ["expected.", 204, 360, 64, 16]] },
  { text: "The garden taught us that patlence IS", tokens: [["The", 100, 400, 30, 16], ["garden", 134, 400, 50, 16], ["taught", 188, 400, 48, 16], ["us", 240, 400, 16, 16], ["that", 260, 400, 30, 16], ["patlence", 294, 400, 56, 16], ["IS", 354, 400, 14, 16]] },
  { text: "(important) thing in groy 、 l-ng", tokens: [["(important)", 480, 400, 80, 16], ["thing", 566, 400, 40, 16], ["in", 610, 400, 14, 16], ["groy", 628, 400, 30, 16], ["、", 660, 400, 8, 16], ["l-ng", 670, 400, 26, 16]] },
  { text: "food. Now the whole school", tokens: [["food.", 100, 436, 38, 16], ["Now", 142, 436, 30, 16], ["the", 176, 436, 24, 16], ["whole", 204, 436, 40, 16]] },
];
const strokes = (it) => it.segments.map(([a, b]) => [a[0], b[0], a[1]]);

test("words read in pieces or with wrong letters are still found, letter by letter", () => {
  const [hit] = findApprox(page, "thing in growing food.");
  assert.deepEqual(hit.lines.map((l) => l.map((t) => t[0])), [["thing", "in", "groy", "l-ng"], ["food."]]);
  assert.equal(findApprox(page, "nothing printed like it at all").length, 0);
});

test("a main-idea sentence underlined by its first line runs on to its end, under the blank too", () => {
  const [u] = snapItems([{ type: "underline", text: "The garden taught us that patience is", color: "green" }], page).items;
  assert.deepEqual(strokes(u), [[100, 696, 418], [100, 138, 454]], "the whole first row, then food. and not Now");
});

test("a sentence underlined as two items, one per line, is one underline in the first one's colour", () => {
  const { items } = snapItems([
    { type: "underline", text: "The garden taught us that patience is", color: "green" },
    { type: "underline", text: "thing in growing food.", color: "red" },
  ], page);
  assert.deepEqual(strokes(items[0]), [[100, 696, 418], [100, 138, 454]]);
  assert.equal(items[0].color, "green");
  assert.ok(items[1].merged);
  const { paths, warnings } = buildBoard(items, spaceOf());
  assert.equal(paths.filter((p) => p.underline).length, 2, "two strokes, both the first item's");
  assert.deepEqual(warnings, []);
});

test("an underline drawn under a sentence's first row, with no text, runs on to its end", () => {
  const [u] = snapItems([{ type: "underline", from: [96, 418], to: [700, 418] }], page).items;
  assert.deepEqual(strokes(u), [[100, 696, 418], [100, 138, 454]]);
});

test("a short phrase, or one that does not start a sentence, keeps to its own words", () => {
  const [a] = snapItems([{ type: "underline", text: "The garden taught" }], page).items;
  assert.deepEqual(strokes(a), [[100, 236, 418]]);
  const [b] = snapItems([{ type: "underline", text: "garden taught us that patience is" }], page).items;
  assert.deepEqual(strokes(b), [[134, 368, 418]]);
});

test("the last letter read wrong is still under the line, and a letter the page lacks takes nothing else in", () => {
  // Windows recognition returns one character a piece and read 淨 as 浮 (2026-12-26): the line stopped one letter short.
  const row = (s) => ({ text: s, tokens: [...s].map((c, i) => [c, 98 + 18 * i, 204, 16, 16]) });
  const line = [row("舊膠水要先刮乾浮，不然新膠水黏不牢。")], words = (l, t) => findApprox(l, t)[0].lines[0].map((k) => k[0]).join("");
  assert.equal(words(line, "舊膠水要先刮乾淨"), "舊膠水要先刮乾浮");
  assert.equal(words(line, "旧胶水要先刮干净"), "舊膠水要先刮乾浮", "said in simplified characters");
  assert.equal(words([row("舊膠水要先刮乾，不然新膠水黏不牢。")], "舊膠水要先刮乾淨"), "舊膠水要先刮乾", "the next part of the sentence stays out");
  const [u] = snapItems([{ type: "underline", text: "舊膠水要先刮乾淨" }], line).items;
  assert.deepEqual(strokes(u).map(([a, b]) => [a, b]), [[98, 240]]);
});
