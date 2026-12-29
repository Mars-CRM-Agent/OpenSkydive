// Set G (bench/narration/heldout-g.js) is the unseen measure of the address-lead rule after set F was read (item 841):
// written by a separate writer who saw neither the judge's code nor its prompt, committed before the rule changed again.
// It must meet its size and shape and repeat no line of sets A-F.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../bench/narration/heldout.js";
import * as B from "../bench/narration/heldout-b.js";
import * as C from "../bench/narration/heldout-c.js";
import * as D from "../bench/narration/heldout-d.js";
import * as E from "../bench/narration/heldout-e.js";
import * as F from "../bench/narration/heldout-f.js";
import * as G from "../bench/narration/heldout-g.js";

const norm = (s) => s.toLowerCase().replace(/[\s，,。.!！?？、；;：:'"]/gu, "");
const lines = (m) => [...m.SAY, ...m.DO].flatMap((x) => [x.text, x.after].filter(Boolean));

test("set G has at least 68 lines of talk and 61 requests, with look-alike talk and address-lead requests in both languages", () => {
  assert.ok(G.SAY.length >= 68, `say ${G.SAY.length}`);
  assert.ok(G.DO.length >= 61, `do ${G.DO.length}`);
  const tag = (list, t) => list.filter((x) => x.tag === t);
  assert.ok(tag(G.SAY, "look").length >= 22 && tag(G.SAY, "verb").length >= 16 && tag(G.DO, "address").length >= 26);
  const en = (x) => /^[a-z]/i.test(x.text);
  for (const list of [G.SAY, G.DO, tag(G.SAY, "look"), tag(G.DO, "address")]) assert.ok(list.some(en) && list.some((x) => !en(x)));
});

test("set G repeats no line of sets A-F, nor one of its own", () => {
  const seen = new Set([A, B, C, D, E, F].flatMap(lines).map(norm));
  const own = G.SAY.concat(G.DO).map((x) => x.text);
  assert.deepEqual(own.filter((t) => seen.has(norm(t))), []);
  assert.equal(new Set(own.map(norm)).size, own.length);
});
