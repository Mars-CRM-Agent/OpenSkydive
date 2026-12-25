// Writing on the screen is the change asked for: a run that wrote with mark_screen is not sent to open an app
// (verify.js note; "在屏幕上写一元二次方程的求根公式", Mac Mars-Live, 2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Verifier } from "../src/agent/verify.js";
import { LOOK_FIRST_TASK } from "../src/agent/idle.js";

const tc = (id, name, args) => ({ id, function: { name, arguments: JSON.stringify(args) } });
const tools = [{ function: { name: "observe" } }, { function: { name: "mark_screen" } }];
const said = () => ["在屏幕上写一元二次方程的求根公式。"];

test("a formula written on the screen answers the request", async () => {
  const v = new Verifier({ said });
  v.note([{ call: tc("m", "mark_screen", { items: [{ text: "x = 1", x: 1, y: 2 }] }), text: "ok: 1 text block(s) and 0 stroke(s) are drawn on the screen" }]);
  assert.equal(await v.review(tools, null, "已经在屏幕上写好公式了。"), null);
});

test("a refused or look-only mark is not the change", async () => {
  const v = new Verifier({ said });
  v.note([{ call: tc("m", "mark_screen", { items: [{ text: "x" }] }), text: "error: nothing to draw" }]);
  assert.deepEqual(await v.review(tools, null, "已经写好了。"), { push: LOOK_FIRST_TASK });
  const w = new Verifier({ said });
  w.note([{ call: tc("l", "mark_screen", { look: true }), text: "ok: a look of the screen" }]);
  assert.equal(w.acted, false);
});
