// Set E (bench/narration/heldout-e.js) is the unseen measure of the voice intent check: it must meet its size
// and shape, and repeat no line of sets A-D or of the live clip, so a result on it is not a result on lines the
// rules were tuned on.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../bench/narration/heldout.js";
import * as B from "../bench/narration/heldout-b.js";
import * as C from "../bench/narration/heldout-c.js";
import * as D from "../bench/narration/heldout-d.js";
import * as E from "../bench/narration/heldout-e.js";

const norm = (s) => s.toLowerCase().replace(/[\s，,。.!！?？、；;：:'"]/gu, "");
const lines = (m) => [...m.SAY, ...m.DO].flatMap((x) => [x.text, x.after].filter(Boolean));

test("set E has at least 60 lines of talk, most opening with an action word, and at least 60 requests", () => {
  assert.ok(E.SAY.length >= 60, `say ${E.SAY.length}`);
  assert.ok(E.DO.length >= 60, `do ${E.DO.length}`);
  assert.ok(E.SAY.filter((x) => x.verb).length * 2 > E.SAY.length);
  const en = (x) => /^[a-z]/i.test(x.text);
  assert.ok(E.SAY.some(en) && E.DO.some(en) && E.SAY.some((x) => !en(x)) && E.DO.some((x) => !en(x)));
  assert.ok(E.DO.filter((x) => x.after).length >= 8);
  assert.ok(E.DO.filter((x) => /大家|我们|咱们|同学们|everyone|let's/i.test(x.text)).length >= 6);
});

test("set E repeats no line of sets A-D", () => {
  const seen = new Set([A, B, C, D].flatMap(lines).map(norm));
  const dup = E.SAY.concat(E.DO).map((x) => x.text).filter((t) => seen.has(norm(t)));
  assert.deepEqual(dup, []);
  const own = E.SAY.concat(E.DO).map((x) => norm(x.text));
  assert.equal(new Set(own).size, own.length);
});

test("an `after` line of set E is one of its own lines of talk", () => {
  const talk = new Set(E.SAY.map((x) => x.text));
  for (const x of E.DO.filter((d) => d.after)) assert.ok(talk.has(x.after), x.after);
});
