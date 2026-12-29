// What counts as the user switching away (src/agent/stage.js): an unknown front proves nothing, and a Windows Store
// app's window (owned by ApplicationFrameHost, not by Calculator or Settings) is still the window the run raised.
// The Windows watcher (src/executor/front-win.js) passes its script with -EncodedCommand, which PowerShell runs whole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Stage } from "../src/agent/stage.js";
import { ForegroundWatch, encoded } from "../src/executor/front-win.js";

function desk(front) {
  const d = { now: front, raised: [], logs: [] };
  d.deps = { front: async () => d.now, raise: async (app) => { d.raised.push(app); d.now = d.onRaise?.(app) ?? d.now; }, highRisk: async () => null, log: (s) => d.logs.push(s), settle: async () => {} };
  return d;
}

test("an unknown front (the watcher has not answered) is not the user switching away", async () => {
  const d = desk(null);
  const s = new Stage(d.deps);
  await s.before("press_key", { app: "Calculator" });
  await s.before("click", { app: "Calculator" });
  await s.before("click", { app: "Calculator" });
  assert.equal(s.yielded, false);
  assert.deepEqual(d.raised, ["Calculator", "Calculator", "Calculator"], "each step brings it up, since nothing says it is in front");
  assert.equal(d.logs.some((l) => /switched/.test(l)), false);
});

test("a Store app's window, named ApplicationFrameHost, stays the run's own; another one is the user's", async () => {
  const d = desk({ name: "WindowsTerminal", hwnd: 1, pid: 10 });
  d.onRaise = () => ({ name: "ApplicationFrameHost", hwnd: 7, pid: 20 });
  const s = new Stage(d.deps);
  await s.before("press_key", { app: "Calculator" });
  await s.before("click", { app: "Calculator" });
  await s.before("click", { app: "Calculator" });
  assert.deepEqual(d.raised, ["Calculator"], "raised once, then seen in front");
  assert.equal(s.yielded, false);
  d.now = { name: "ApplicationFrameHost", hwnd: 9, pid: 20 }; // the user opened Settings: same host process, another window
  await s.before("click", { app: "Calculator" });
  assert.equal(s.yielded, true);
  assert.deepEqual(d.raised, ["Calculator"], "never taken back");
});

test("the Windows watcher runs its script whole (-EncodedCommand) and reports the front window", async () => {
  let args = null;
  const { EventEmitter } = await import("node:events");
  const spawn = (cmd, a) => { args = a; const c = new EventEmitter(); c.stdout = new EventEmitter(); c.kill = () => {}; setTimeout(() => c.stdout.emit("data", "42|7|ApplicationFrameHost\n"), 5); return c; };
  const w = new ForegroundWatch({ spawn });
  assert.deepEqual(await w.front(), { hwnd: 42, pid: 7, name: "ApplicationFrameHost", exe: "ApplicationFrameHost.exe" });
  w.stop();
  const i = args.indexOf("-EncodedCommand");
  assert.ok(i > 0 && !args.includes("-Command"));
  const script = Buffer.from(args[i + 1], "base64").toString("utf16le");
  assert.match(script, /GetForegroundWindow/);
  assert.match(script, /while \(\$true\)/);
  assert.equal(encoded("a"), Buffer.from("a", "utf16le").toString("base64"));
});

// Windows voice runs, 2026-12-29: the run closed the Word document it showed (Alt+F4, then "Don't Save"), and Windows put the
// window behind it in front. Neither is the user switching away; each run had stopped showing its steps there.
test("closing the window the run showed leaves its app's other window, or an app it showed before, in front: still the run's", async () => {
  const WORD_A = { name: "WINWORD", hwnd: 1, pid: 10 }, WORD_B = { name: "WINWORD", hwnd: 2, pid: 10 }, EXCEL = { name: "EXCEL", hwnd: 3, pid: 30 };
  const d = desk({ name: "explorer", hwnd: 9, pid: 90 });
  d.onRaise = (app) => (/excel/i.test(app) ? EXCEL : /word/i.test(app) && d.now !== WORD_B ? WORD_A : WORD_B);
  const s = new Stage(d.deps);
  await s.before("click", { app: "Excel" });
  await s.before("click", { app: "Word" });
  d.now = WORD_B; // the run closed document A: Word's other document comes up, named WINWORD, not "Word"
  await s.before("press_key", { app: "Word" });
  assert.equal(s.yielded, false, "another window of the process the run raised");
  d.now = EXCEL; // the run closed Word's last window: Excel, shown by an earlier step, is in front
  await s.before("press_key", { app: "WINWORD.EXE" });
  assert.equal(s.yielded, false, "an app the run showed before");
  assert.deepEqual(d.raised, ["Excel", "Word", "Word", "WINWORD.EXE"], "each time the step's app is brought up again");
  assert.equal(d.logs.some((l) => /switched/.test(l)), false);
});

test("an app the run never showed is still the user switching away", async () => {
  const d = desk({ name: "explorer", hwnd: 9, pid: 90 });
  d.onRaise = () => ({ name: "WINWORD", hwnd: 1, pid: 10 });
  const s = new Stage(d.deps);
  await s.before("click", { app: "Word" });
  d.now = { name: "msedge", hwnd: 5, pid: 50 };
  await s.before("click", { app: "Word" });
  assert.equal(s.yielded, true);
  assert.deepEqual(d.raised, ["Word"]);
});
