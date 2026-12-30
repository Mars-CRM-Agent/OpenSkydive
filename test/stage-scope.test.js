import { test } from "node:test";
import assert from "node:assert/strict";
import { stageDeps } from "../src/agent/stage-deps.js";
import { Bindings, bindScope } from "../src/executor/native/bind.js";
import { WindowRows } from "../src/executor/native/winrows.js";

// A run that picked the Word document behind (a click on its row, winrows.js) has that pick in its own binding scope.
function runtime() {
  const x = { bindings: new Bindings(), winRows: new WindowRows(), raisedTo: [] };
  x.raise = async (app) => { x.raisedTo.push(x.bindings.bound(app)?.window ?? null); return true; };
  const rt = { engine: { x }, run: (fn, { scope = null } = {}) => bindScope.run(scope, fn), log() {} };
  bindScope.run("agent:r1", () => {
    x.winRows.add("WINWORD.EXE", { text: "Window: \"steer-sb - Word\", App: winword.exe.\n0 standard window steer-sb - Word", bound: { window: 11, pid: 7 },
      windows: [{ window: 11, pid: 7, title: "steer-sb - Word" }, { window: 22, pid: 7, title: "steer-sa - Word" }] });
    x.winRows.pick(x.bindings, "WINWORD.EXE", 2); // row 1 is steer-sb, the window input goes to now
  });
  return { rt, x };
}

test("a voice run's stage sees the document the run picked and raises that one", async () => {
  const { rt, x } = runtime();
  const deps = stageDeps(rt, { os: "win32", scope: "agent:r1" });
  assert.equal(await deps.bound("WINWORD.EXE"), 22);
  await deps.raise("WINWORD.EXE");
  assert.deepEqual(x.raisedTo, [22]);
});

test("outside the run's scope there is no pick (what the stage saw before)", async () => {
  const { rt } = runtime();
  assert.equal(await stageDeps(rt, { os: "win32" }).bound("WINWORD.EXE"), null);
});

test("another document of the step's own app in front is not the user switching away: the picked one comes up", async () => {
  const { Stage } = await import("../src/agent/stage.js");
  let now = { name: "Excel", exe: "EXCEL.EXE", hwnd: 5 }; const raised = [], logs = [];
  const s = new Stage({ front: async () => now, raise: async (app) => { raised.push(app); now = { name: "Word", exe: "WINWORD.EXE", hwnd: 22 }; },
    highRisk: async () => null, bound: async (app) => (/word/i.test(app) ? 22 : null), log: (l) => logs.push(l), settle: async () => {} });
  await s.before("type_text", { app: "Excel" }); // Excel is in front: shown, nothing raised
  now = { name: "Word", exe: "WINWORD.EXE", hwnd: 11 }; // Word's other document came up
  await s.before("type_text", { app: "WINWORD.EXE" });
  assert.deepEqual(raised, ["WINWORD.EXE"]);
  assert.equal(s.yielded, false);
  assert.deepEqual(logs, []);
});
