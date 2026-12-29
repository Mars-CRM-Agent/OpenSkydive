// Set H (bench/narration/heldout-h.js) is the unseen measure of the judge after set G was read (item 841):
// written by a separate writer who saw neither the judge's code nor its prompt, committed before the rule changed again.
// It must meet its size and shape and repeat no line of sets A-G.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../bench/narration/heldout.js";
import * as B from "../bench/narration/heldout-b.js";
import * as C from "../bench/narration/heldout-c.js";
import * as D from "../bench/narration/heldout-d.js";
import * as E from "../bench/narration/heldout-e.js";
import * as F from "../bench/narration/heldout-f.js";
import * as G from "../bench/narration/heldout-g.js";
import * as H from "../bench/narration/heldout-h.js";

const norm = (s) => s.toLowerCase().replace(/[\s，,。.!！?？、；;：:'"]/gu, "");
const lines = (m) => [...m.SAY, ...m.DO].flatMap((x) => [x.text, x.after].filter(Boolean));

test("set H has at least 68 lines of talk and 61 requests, with look-alike talk and address-lead requests in both languages", () => {
  assert.ok(H.SAY.length >= 68, `say ${H.SAY.length}`);
  assert.ok(H.DO.length >= 61, `do ${H.DO.length}`);
  const tag = (list, t) => list.filter((x) => x.tag === t);
  assert.ok(tag(H.SAY, "look").length >= 22 && tag(H.SAY, "verb").length >= 16 && tag(H.DO, "address").length >= 26);
  const en = (x) => /^[a-z]/i.test(x.text);
  for (const list of [H.SAY, H.DO, tag(H.SAY, "look"), tag(H.DO, "address")]) assert.ok(list.some(en) && list.some((x) => !en(x)));
});

test("set H repeats no line of sets A-G, nor one of its own", () => {
  const seen = new Set([A, B, C, D, E, F, G].flatMap(lines).map(norm));
  const own = H.SAY.concat(H.DO).map((x) => x.text);
  assert.deepEqual(own.filter((t) => seen.has(norm(t))), []);
  assert.equal(new Set(own.map(norm)).size, own.length);
});
