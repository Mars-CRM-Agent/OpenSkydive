// The words a message or post question quotes (src/consent/act.js quoted): the whole of what goes out, or "cannot be
// read" when the typed words and the text box on the screen disagree. Made-up pages only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Acts, quoted } from "../src/consent/act.js";

const page = (value, more = []) => ({ title: "Compose", url: "", lines: [], items: [{ role: "edit", label: "Body", value }, ...more] });

test("typed words that match the box are quoted whole", () => {
  assert.equal(quoted("See you Friday", page("See you Friday")), "See you Friday");
  assert.equal(quoted("See you  Friday", page("See you\nFriday")), "See you  Friday"); // spacing only
});

test("a box that holds only part of the typed words is not quoted, nor are the words", () => {
  assert.equal(quoted("See you Friday", page("ay")), null);
  assert.equal(quoted("See you Friday", page("See you Frid")), null);
  assert.equal(quoted("周五见", page("见")), null);
});

test("with nothing typed the one box is quoted; with no box the typed words are", () => {
  assert.equal(quoted("", page("周五见")), "周五见");
  assert.equal(quoted("See you Friday", page("")), "See you Friday"); // an empty box is not read
  assert.equal(quoted("See you Friday", { items: [] }), "See you Friday");
  // Two filled boxes: which one goes out is not known, so the typed words stand.
  assert.equal(quoted("See you Friday", page("x", [{ role: "edit", label: "To", value: "y" }])), "See you Friday");
});

test("words typed by the sending step itself are not in the box yet", () => {
  assert.equal(quoted("See you Friday", page("See you "), "Friday"), "See you Friday");
  assert.equal(quoted("See you Friday", page("See"), "Friday"), null);
  assert.equal(quoted("Friday", page(""), "Friday"), "Friday");
});

test("a message question built from a draft and a part-filled box says it cannot be read", () => {
  const acts = new Acts(), id = "OsdFakeShop", p = page("ay");
  acts.sent(id, "type", ["See you Friday"], { page: p });
  const d = acts.drafts.of(id, "Compose");
  const q = acts.message({ app: id, page: p, draft: d, said: [], shot: null, mail: false });
  assert.equal(q.kind, "message");
  assert.equal(q.text, null);
  const ok = acts.message({ app: id, page: page("See you Friday"), draft: d, said: [], shot: null, mail: false });
  assert.equal(ok.text, "See you Friday");
});
