// Another document of an app on Windows (PR #325, choice A): a background run may read and pick it, but Word-like
// apps take input only in their working document, so the helper refuses input there (native-win active_doc.rs). A
// voice task works in front (src/agent/stage.js): it brings up the very window the run picked, not just the app,
// so the helper then finds that window the working one and lets the input through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Stage } from "../src/agent/stage.js";
import { WindowRows } from "../src/executor/native/winrows.js";

function desk(front) {
  const d = { now: front, raised: [], picked: null };
  d.deps = {
    front: async () => d.now, highRisk: async () => null, settle: async () => {}, bound: async () => d.picked,
    raise: async (app) => { d.raised.push(app); d.now = { name: "WINWORD", hwnd: d.picked ?? d.now?.hwnd, pid: 5 }; },
  };
  return d;
}

test("a voice task brings up the document the run picked when another one of the app is in front", async () => {
  const d = desk({ name: "WINWORD", hwnd: 22, pid: 5 }); // steer-sb in front
  const s = new Stage(d.deps);
  await s.before("type_text", { app: "WINWORD" });
  assert.deepEqual(d.raised, [], "the app is in front and no other document was picked");
  d.picked = 11; // the run clicked the steer-sa row
  await s.before("type_text", { app: "WINWORD" });
  assert.deepEqual(d.raised, ["WINWORD"], "Word was in front, but with the other document");
  assert.equal(d.now.hwnd, 11);
  await s.before("press_key", { app: "WINWORD" });
  assert.deepEqual(d.raised, ["WINWORD"], "now the picked document is in front: nothing more");
  assert.equal(s.yielded, false);
});

test("the picked window counts only while the run is still bound to it", () => {
  const rows = new WindowRows();
  rows.add("Word", { text: "0 window a\n\t1 text", bound: { window: 11, pid: 5 }, windows: [{ window: 11, pid: 5, title: "a" }, { window: 22, pid: 5, title: "b" }] });
  let bound = { window: 11, pid: 5 };
  const bindings = { learn: (app, r) => { bound = { window: r.bound.window, pid: r.bound.pid }; }, bound: () => bound };
  assert.equal(rows.chosen(bindings, "Word"), null, "nothing picked yet");
  rows.pick(bindings, "Word", 3); // row 2 is "a", the window input goes to now
  assert.equal(rows.chosen(bindings, "Word"), 22);
  bound = { window: 33, pid: 5 }; // the run followed a new window it opened (bind.js)
  assert.equal(rows.chosen(bindings, "Word"), null);
});
