// Set F (bench/narration/heldout-f.js) is the unseen measure of the address-lead change (founder 2026-12-28, item 841):
// written by a separate writer who saw neither the judge's code nor its prompt, and committed before either changed.
// It must meet its size and shape and repeat no line of sets A-E or of the live clip.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../bench/narration/heldout.js";
import * as B from "../bench/narration/heldout-b.js";
import * as C from "../bench/narration/heldout-c.js";
import * as D from "../bench/narration/heldout-d.js";
import * as E from "../bench/narration/heldout-e.js";
import * as F from "../bench/narration/heldout-f.js";

const norm = (s) => s.toLowerCase().replace(/[\s，,。.!！?？、；;：:'"]/gu, "");
const lines = (m) => [...m.SAY, ...m.DO].flatMap((x) => [x.text, x.after].filter(Boolean));

test("set F has at least 68 lines of talk and 61 requests, with look-alike talk and address-lead requests in both languages", () => {
  assert.ok(F.SAY.length >= 68, `say ${F.SAY.length}`);
  assert.ok(F.DO.length >= 61, `do ${F.DO.length}`);
  const tag = (list, t) => list.filter((x) => x.tag === t);
  assert.ok(tag(F.SAY, "look").length >= 22 && tag(F.SAY, "verb").length >= 16 && tag(F.DO, "address").length >= 26);
  const en = (x) => /^[a-z]/i.test(x.text);
  for (const list of [F.SAY, F.DO, tag(F.SAY, "look"), tag(F.DO, "address")]) assert.ok(list.some(en) && list.some((x) => !en(x)));
});

test("set F repeats no line of sets A-E, nor one of its own", () => {
  const seen = new Set([A, B, C, D, E].flatMap(lines).map(norm));
  const own = F.SAY.concat(F.DO).map((x) => x.text);
  assert.deepEqual(own.filter((t) => seen.has(norm(t))), []);
  assert.equal(new Set(own.map(norm)).size, own.length);
});
