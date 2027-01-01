import { test } from "node:test";
import assert from "node:assert/strict";
import { tc } from "./fake-brain.js";
import { Verifier } from "../src/agent/verify.js";

const APP = "com.apple.TextEdit";
test("a call cancelled before it ran is no change: its app is not looked at or judged", () => {
  const v = new Verifier({ said: () => ["打开终端，输入 dir"] });
  v.note([{ call: tc("a", "open_app", { app: "wt" }), text: "error: refused" }, { call: tc("b", "type_text", { app: "wt", text: "dir" }), text: "cancelled: an earlier step of this turn failed" }]);
  assert.equal(v.unchecked.size, 0);
  assert.equal(v.acted, false);
  v.note([{ call: tc("c", "type_text", { app: APP, text: "x" }), text: "failed: interrupted after typing 1 of 2" }]);
  assert.equal(v.unchecked.size, 1, "a step that failed may have landed in part");
});
