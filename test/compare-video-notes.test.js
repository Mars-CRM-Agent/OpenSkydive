import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNotes, noteFrames, NOTE_H } from "../bench/compare-video/lib/notes.js";

test("--note parses tool=text and keeps '=' inside the text", () => {
  assert.deepEqual(parseNotes(["x", "--note", "skydive=a=b|c", "--note", "bad"]), { skydive: "a=b|c" });
});

test("a note card is drawn only for a pane that has a take and a note", () => {
  const cards = noteFrames([{ id: "osd", row: {} }, { id: "skydive", row: {} }, { id: "freefall", row: null }],
    { skydive: "one|two", freefall: "x" }, "/tmp/t", 1074);
  assert.equal(cards[0], null);
  assert.equal(cards[2], null);
  assert.equal(cards[1].h, NOTE_H);
  assert.deepEqual(cards[1].items.map((i) => i.text), ["one", "two"]);
});
