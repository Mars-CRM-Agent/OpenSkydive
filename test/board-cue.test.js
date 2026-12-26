// Answers go on the blank whose printed cue they are a form of (src/point/place-cue.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { blankCues, placeByCue } from "../src/point/place-cue.js";

// Picture = screen (scale 1). Three blanks, each followed by its cue word; Mac Vision reads words, Windows letters.
const look = { display: { x: 0, y: 0, width: 1000 }, image: { width: 1000 } };
const blanks = [{ x0: 200, x1: 280, y: 118 }, { x0: 150, x1: 230, y: 168 }, { x0: 300, x1: 380, y: 218 }];
const words = [
  { text: "two students (water) the plants", tokens: [["students", 100, 100, 80, 18], ["(water)", 290, 100, 56, 18], ["the", 352, 100, 24, 18]] },
  { text: "tomatoes were (big) than", tokens: [["were", 100, 150, 40, 18], ["(big)", 240, 150, 36, 18], ["than", 282, 150, 32, 18]] },
  { text: "patience is (important) thing", tokens: [["is", 280, 200, 14, 18], ["(important)", 390, 200, 80, 18], ["thing", 476, 200, 40, 18]] },
];
const id = { toItem: (v) => v, toItemY: (v) => v };

test("each blank's cue is the word in brackets right after it, read as words or as letters", () => {
  assert.deepEqual([...blankCues(words, blanks, look)], [[0, "water"], [1, "big"], [2, "important"]]);
  const letters = [{ text: "(big)", tokens: [..."(big)"].map((c, k) => [c, 240 + k * 7, 150, 7, 18]) }];
  assert.deepEqual([...blankCues(letters, blanks, look)], [[1, "big"]]);
});

test("answers sent a line off go back to their cue's blank; a word that fits no cue or two stays put", () => {
  const items = [
    { type: "text", text: "watered", x: 160, y: 146 }, // on (big)'s row
    { type: "text", text: "bigger", x: 310, y: 196 }, // on (important)'s row
    { type: "text", text: "the most important", x: 300, y: 260 },
    { type: "text", text: "went", x: 10, y: 10 },
    { type: "text", text: "B", q: "7", x: 5, y: 5 },
  ];
  const out = placeByCue(items, words, blanks, look, id);
  assert.deepEqual([out[0].x, out[0].y], [202, 96]);
  assert.deepEqual([out[1].x, out[1].y], [152, 146]);
  assert.deepEqual([out[2].x, out[2].y], [302, 196]);
  assert.deepEqual(out.slice(3), items.slice(3));
  const two = placeByCue([{ type: "text", text: "water", x: 1, y: 1 }, { type: "text", text: "watered", x: 2, y: 2 }], words, blanks, look, id);
  assert.deepEqual(two.map((t) => t.x), [1, 2], "two answers for one cue: neither moves");
});
