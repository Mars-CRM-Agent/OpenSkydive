// A click on the window row of a document the user did not name, while they named another window of the app, is
// refused once (src/agent/aim-rules.js wrongDocument).
import { test } from "node:test";
import assert from "node:assert/strict";
import { refuse } from "../src/agent/aim-rules.js";

const dump = [
  'Window: "steer-sb - Word", App: Word.',
  "\t47 document steer-sb, Value: 第一行 ¶ 橙子",
  "60 standard window steer-sb - Word, Help: the window of Word shown above, where reads and input go now; a click chooses it for typing and keys",
  "61 standard window steer-sa - Word, Help: another window of Word, behind the one above; a click makes it the window reads and input go to, without bringing Word forward, Secondary Actions: Raise",
].join("\n");
const aimOf = (said) => ({
  said: said.at(-1), request: null, os: "win32", refused: new Set(),
  entry: (id) => ({ id, name: id }),
  run: { said, rt: { engine: { x: { dumps: new Map([["Word", dump]]) } } } },
});
const deps = { known: async () => true };

test("the row of a document the user did not name is refused once, naming the right row", async () => {
  const aim = aimOf(["在 Word 的 steer-sa 文档末尾另起一行写上：苹果"]);
  const no = await refuse(aim, "click", { app: "Word", element: 60 }, deps);
  assert.equal(no, 'element 60 is the window "steer-sb - Word", which the user did not name. Click the row of the document the user named: 61 "steer-sa - Word"');
  assert.equal(await refuse(aim, "click", { app: "Word", element: 60 }, deps), null, "asked again, the click goes through");
});

test("the named row, a run asked for both documents, other elements and words naming no window all pass", async () => {
  assert.equal(await refuse(aimOf(["在 Word 的 steer-sa 文档末尾另起一行写上：苹果"]), "click", { app: "Word", element: 61 }, deps), null);
  const both = aimOf(["在 Word 的 steer-sa 文档末尾另起一行写上：苹果", "另外，在 Word 的 steer-sb 文档末尾另起一行写上：香蕉"]);
  assert.equal(await refuse(both, "click", { app: "Word", element: 61 }, deps), null);
  assert.equal(await refuse(both, "click", { app: "Word", element: 60 }, deps), null);
  assert.equal(await refuse(aimOf(["在 Word 的 steer-sa 文档末尾另起一行写上：苹果"]), "click", { app: "Word", element: 47 }, deps), null);
  assert.equal(await refuse(aimOf(["在 Word 里写一行字"]), "click", { app: "Word", element: 60 }, deps), null);
});
